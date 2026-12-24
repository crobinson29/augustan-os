import "server-only";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { postEntry, PostingError, reverseEntry } from "@/modules/finance/post-entry";
import { afterPayment } from "@/modules/operations/invoices";
import { payrollReturnLines, readReturnCode, returnAdvice, returnDateProblem, vendorReturnLines } from "@/modules/payroll/ach-returns";
import { dayValue, todayText } from "@/modules/payroll/payroll-data";

/**
 * Returned ACH payments, database side. A return is recorded against one line of a REAL file (a direct deposit, or one
 * vendor's payments in a vendor file) and posts entries of kind ACH_RETURN: payroll Dr bank / Cr 2300 net pay payable
 * (the employee is owed again); vendor payments turned around and marked undone (the bills are owed again). Undo
 * (entered by mistake) reverses them. Everything runs under the company's `ach:<entity>` advisory lock.
 */

export class AchReturnError extends Error {}

export const RETURNS_LOOKBACK_DAYS = 120;
const NET_PAY_CODE = "2300";
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const lock = (tx: { $executeRaw: typeof db.$executeRaw }, entityId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ach:${entityId}`}))`;

export type ReturnTarget = { kind: "PAYROLL"; depositEntryId: string } | { kind: "VENDOR"; fileId: string; contactId: string };

/** Real files of the last RETURNS_LOOKBACK_DAYS days, their lines with any return, and every return of the company. */
export async function returnsOverview(organizationId: string, entityId: string) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, name: true, currency: true } });
  if (!entity) return null;
  const today = todayText();
  const since = new Date(dayValue(today).getTime() - RETURNS_LOOKBACK_DAYS * 86_400_000);
  const [depositFiles, vendorFiles, returns, bankAccounts] = await Promise.all([
    db.directDepositFile.findMany({
      where: { entityId, live: true, createdDate: { gte: since } },
      orderBy: [{ createdDate: "desc" }, { createdAt: "desc" }],
      select: { id: true, filename: true, createdDate: true, effectiveDate: true, payRunId: true, reissueOfId: true, entries: { select: { id: true, employeeId: true, slot: true, accountLast4: true, cents: true, payRunLineId: true } } },
    }),
    db.vendorPaymentFile.findMany({
      where: { entityId, createdDate: { gte: since } },
      orderBy: [{ createdDate: "desc" }, { createdAt: "desc" }],
      select: { id: true, filename: true, createdDate: true, effectiveDate: true, entries: { select: { contactId: true, accountLast4: true, cents: true, paymentId: true } } },
    }),
    db.achReturn.findMany({ where: { entityId }, orderBy: [{ returnedOn: "desc" }, { createdAt: "desc" }], take: 100 }),
    db.ledgerAccount.findMany({ where: { entityId, archivedAt: null, code: { gte: "1000", lte: "1099" } }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
  ]);
  const employeeIds = [...new Set(depositFiles.flatMap((f) => f.entries.map((e) => e.employeeId)))];
  const contactIds = [...new Set(vendorFiles.flatMap((f) => f.entries.map((e) => e.contactId)))];
  const [employees, contacts] = await Promise.all([
    db.employee.findMany({ where: { id: { in: employeeIds }, entityId }, select: { id: true, firstName: true, lastName: true } }),
    db.contact.findMany({ where: { id: { in: contactIds }, organizationId }, select: { id: true, name: true } }),
  ]);
  const empName = new Map(employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
  const contactName = new Map(contacts.map((c) => [c.id, c.name]));
  const active = returns.filter((r) => !r.undoneAt);
  const payroll = depositFiles.map((f) => ({
    id: f.id,
    filename: f.filename,
    created: dayText(f.createdDate),
    effective: dayText(f.effectiveDate),
    payRunId: f.payRunId,
    reissue: f.reissueOfId !== null,
    lines: f.entries.map((e) => ({
      depositEntryId: e.id,
      name: empName.get(e.employeeId) ?? "Employee",
      slot: e.slot,
      last4: e.accountLast4,
      cents: e.cents,
      returned: active.find((r) => r.depositEntryId === e.id) ?? null,
    })),
  }));
  const vendor = vendorFiles.map((f) => {
    const byContact = new Map<string, { contactId: string; name: string; last4: string; cents: bigint; payments: number }>();
    for (const e of f.entries) {
      const g = byContact.get(e.contactId) ?? { contactId: e.contactId, name: contactName.get(e.contactId) ?? "Vendor", last4: e.accountLast4, cents: 0n, payments: 0 };
      g.cents += e.cents;
      g.payments += 1;
      byContact.set(e.contactId, g);
    }
    return {
      id: f.id,
      filename: f.filename,
      created: dayText(f.createdDate),
      effective: dayText(f.effectiveDate),
      lines: [...byContact.values()].map((g) => ({ ...g, returned: active.find((r) => r.vendorFileId === f.id && r.contactId === g.contactId) ?? null })),
    };
  });
  return { entity, today, payroll, vendor, returns, bankAccounts };
}

/** Records a return (admins and owners). Returns the message to show, with what to do next. */
export async function recordReturn(
  ctx: MemberContext,
  input: { entityId: string; target: ReturnTarget; code: string; returnedOn: string; bankAccountId: string; note: string },
): Promise<string> {
  const organizationId = ctx.organization.id;
  const entity = await db.entity.findFirst({ where: { id: input.entityId, organizationId }, select: { id: true } });
  if (!entity) throw new AchReturnError("Company not found.");
  const code = readReturnCode(input.code);
  if (!code) throw new AchReturnError("Choose the return reason code from the bank's notice (R01, R02…).");
  const note = input.note.trim().replace(/\s+/g, " ").slice(0, 300);
  const today = todayText();
  try {
    return await db.$transaction(async (tx) => {
      await lock(tx, entity.id);
      if (input.target.kind === "PAYROLL") {
        const depositEntryId = input.target.depositEntryId;
        const entry = await tx.directDepositEntry.findFirst({
          where: { id: depositEntryId, file: { entityId: entity.id, live: true } },
          include: { file: { select: { filename: true, createdDate: true } } },
        });
        if (!entry) throw new AchReturnError("That deposit isn't in one of this company's real deposit files.");
        if (await tx.achReturn.count({ where: { depositEntryId: entry.id, undoneAt: null } })) throw new AchReturnError("That deposit is already recorded as returned.");
        const problem = returnDateProblem(input.returnedOn, dayText(entry.file.createdDate), today);
        if (problem) throw new AchReturnError(problem);
        const bank = await tx.ledgerAccount.findFirst({ where: { id: input.bankAccountId, entityId: entity.id, archivedAt: null, code: { gte: "1000", lte: "1099" } }, select: { id: true } });
        if (!bank) throw new AchReturnError("Choose the bank account the money came back to.");
        const netPay = await tx.ledgerAccount.findFirst({ where: { entityId: entity.id, code: NET_PAY_CODE }, select: { id: true } });
        if (!netPay) throw new AchReturnError(`This company needs account ${NET_PAY_CODE} (net pay owed) for payroll returns.`);
        const employee = await tx.employee.findFirst({ where: { id: entry.employeeId, entityId: entity.id }, select: { firstName: true, lastName: true } });
        const name = employee ? `${employee.firstName} ${employee.lastName}` : "Employee";
        const posted = await postEntry(tx, {
          organizationId,
          entityId: entity.id,
          date: dayValue(input.returnedOn),
          memo: `Returned direct deposit: ${name} (${code.code} ${code.label}), file ${entry.file.filename}`.slice(0, 200),
          kind: "ACH_RETURN",
          lines: payrollReturnLines(bank.id, netPay.id, entry.cents),
          actorId: ctx.user.id,
        });
        const row = await tx.achReturn.create({
          data: { organizationId, entityId: entity.id, kind: "PAYROLL", depositEntryId: entry.id, name, code: code.code, returnedOn: dayValue(input.returnedOn), cents: entry.cents, entryIds: [posted.id], note, createdById: ctx.user.id },
        });
        await recordAudit(tx, { organizationId, actorId: ctx.user.id, action: "create", objectType: "AchReturn", objectId: row.id, after: auditJson({ kind: "PAYROLL", name, code: code.code, returnedOn: input.returnedOn, cents: entry.cents, last4: entry.accountLast4 }) });
        return `Recorded: ${name}'s deposit came back (${code.code}). ${returnAdvice(code, "PAYROLL", name)}`;
      }

      const { fileId, contactId } = input.target;
      const file = await tx.vendorPaymentFile.findFirst({ where: { id: fileId, entityId: entity.id }, select: { id: true, filename: true, createdDate: true } });
      if (!file) throw new AchReturnError("That file isn't one of this company's vendor payment files.");
      const entries = await tx.vendorPaymentEntry.findMany({ where: { fileId: file.id, contactId }, select: { paymentId: true, cents: true, accountLast4: true } });
      if (entries.length === 0) throw new AchReturnError("That vendor isn't in this file.");
      if (await tx.achReturn.count({ where: { vendorFileId: file.id, contactId, undoneAt: null } })) throw new AchReturnError("That payment is already recorded as returned.");
      const problem = returnDateProblem(input.returnedOn, dayText(file.createdDate), today);
      if (problem) throw new AchReturnError(problem);
      const contact = await tx.contact.findFirst({ where: { id: contactId, organizationId }, select: { name: true } });
      const name = contact?.name ?? "Vendor";
      const entryIds: string[] = [];
      let total = 0n;
      for (const e of entries) {
        const payment = await tx.invoicePayment.findFirst({
          where: { id: e.paymentId, invoice: { entityId: entity.id } },
          include: { entry: { include: { lines: { orderBy: { position: "asc" } } } }, invoice: { select: { id: true, number: true } } },
        });
        if (!payment) throw new AchReturnError("A payment in this file can't be found.");
        if (payment.undoEntryId) throw new AchReturnError("A payment in this file was already undone: undo it there instead, or reload.");
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${payment.invoice.id}::uuid FOR UPDATE`;
        const posted = await postEntry(tx, {
          organizationId,
          entityId: entity.id,
          date: dayValue(input.returnedOn),
          memo: `Returned ACH payment to ${name} (${code.code} ${code.label}), file ${file.filename}`.slice(0, 200),
          kind: "ACH_RETURN",
          lines: vendorReturnLines(payment.entry.lines.map((l) => ({ accountId: l.accountId, locationId: l.locationId, debit: l.debit, credit: l.credit }))),
          actorId: ctx.user.id,
        });
        await tx.invoicePayment.update({ where: { id: payment.id }, data: { undoEntryId: posted.id } });
        const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: payment.invoice.id }, select: { total: true, amountPaid: true } });
        await tx.invoice.update({ where: { id: payment.invoice.id }, data: afterPayment(invoice, -payment.amount) });
        entryIds.push(posted.id);
        total += payment.amount;
      }
      const row = await tx.achReturn.create({
        data: { organizationId, entityId: entity.id, kind: "VENDOR", vendorFileId: file.id, contactId, name, code: code.code, returnedOn: dayValue(input.returnedOn), cents: total, entryIds, paymentIds: entries.map((e) => e.paymentId), note, createdById: ctx.user.id },
      });
      await recordAudit(tx, { organizationId, actorId: ctx.user.id, action: "create", objectType: "AchReturn", objectId: row.id, after: auditJson({ kind: "VENDOR", name, code: code.code, returnedOn: input.returnedOn, cents: total, payments: entries.length, last4: entries[0].accountLast4 }) });
      return `Recorded: the payment to ${name} came back (${code.code}); ${entries.length === 1 ? "its bill is" : `its ${entries.length} bills are`} owed again. ${returnAdvice(code, "VENDOR", name)}`;
    });
  } catch (e) {
    if (e instanceof PostingError) throw new AchReturnError(e.message);
    throw e;
  }
}

/** Undoes a return entered by mistake (admins and owners): its entries are reversed and vendor payments count again. */
export async function undoReturn(ctx: MemberContext, returnId: string, reason: string): Promise<string> {
  const organizationId = ctx.organization.id;
  const why = reason.trim().replace(/\s+/g, " ").slice(0, 300);
  if (why.length < 3) throw new AchReturnError("Say why the return is being undone.");
  const found = await db.achReturn.findFirst({ where: { id: returnId, organizationId }, select: { id: true, entityId: true } });
  if (!found) throw new AchReturnError("Return not found.");
  try {
    return await db.$transaction(async (tx) => {
      await lock(tx, found.entityId);
      const row = await tx.achReturn.findUniqueOrThrow({ where: { id: found.id } });
      if (row.undoneAt) throw new AchReturnError("This return was already undone.");
      if (row.kind === "PAYROLL" && row.depositEntryId) {
        const entry = await tx.directDepositEntry.findUnique({ where: { id: row.depositEntryId }, select: { payRunLineId: true } });
        const resent = entry
          ? await tx.directDepositEntry.count({ where: { payRunLineId: entry.payRunLineId, file: { live: true, createdAt: { gt: row.createdAt } } } })
          : 0;
        if (resent) throw new AchReturnError("This paycheck was sent again in a later file, so the return can't be undone.");
      }
      if (row.kind === "VENDOR") {
        const payments = await tx.invoicePayment.findMany({ where: { id: { in: row.paymentIds } }, select: { invoiceId: true } });
        const paidAgain = await tx.invoicePayment.count({
          where: { invoiceId: { in: payments.map((p) => p.invoiceId) }, id: { notIn: row.paymentIds }, undoEntryId: null, createdAt: { gt: row.createdAt } },
        });
        if (paidAgain) throw new AchReturnError("A bill in this return has been paid again since, so the return can't be undone.");
      }
      for (const entryId of row.entryIds) {
        await reverseEntry(tx, { organizationId, entryId, date: dayValue(todayText()), actorId: ctx.user.id, allowDocument: true });
      }
      if (row.kind === "VENDOR") {
        for (const paymentId of row.paymentIds) {
          const payment = await tx.invoicePayment.findUniqueOrThrow({ where: { id: paymentId }, select: { id: true, amount: true, invoiceId: true, undoEntryId: true } });
          if (!payment.undoEntryId || !row.entryIds.includes(payment.undoEntryId)) continue;
          await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${payment.invoiceId}::uuid FOR UPDATE`;
          await tx.invoicePayment.update({ where: { id: payment.id }, data: { undoEntryId: null } });
          const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: payment.invoiceId }, select: { total: true, amountPaid: true } });
          await tx.invoice.update({ where: { id: payment.invoiceId }, data: afterPayment(invoice, payment.amount) });
        }
      }
      await tx.achReturn.update({ where: { id: row.id }, data: { undoneAt: new Date(), undoReason: why } });
      await recordAudit(tx, { organizationId, actorId: ctx.user.id, action: "reopen", objectType: "AchReturn", objectId: row.id, after: { undone: true, reason: why } });
      return `Undone: the return for ${row.name} is cancelled${row.kind === "VENDOR" ? " and the bills count as paid again" : ""}.`;
    });
  } catch (e) {
    if (e instanceof PostingError) throw new AchReturnError(e.message);
    if (e instanceof Error && /more than what is still owed/.test(e.message)) throw new AchReturnError("A bill now has less owed than this payment, so the return can't be undone.");
    throw e;
  }
}
