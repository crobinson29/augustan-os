import "server-only";
import { createHash } from "node:crypto";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { openSensitive, sealContext, sealSensitive } from "@/lib/sensitive";
import { formatInvoiceNumber } from "@/modules/operations/invoices";
import { entryId, vendorAchPlan, whyNoVendorFile, type VendorAccount, type VendorPayment } from "@/modules/operations/vendor-ach";
import { achCompanyOf, sampleCompany } from "@/modules/payroll/direct-deposit-data";
import { buildAchFile, effectiveDateFor, fileIdModifier, last4, readBankAccount } from "@/modules/payroll/nacha";
import { dayValue, todayText } from "@/modules/payroll/payroll-data";

/**
 * Paying bills by ACH, database side: vendors' bank accounts (sealed, owners only) and vendor payment files for
 * bill payments already recorded. SAFETY: a real file needs the company's live switch (Payroll → Settings → Direct
 * deposit) and an owner, checked again inside the transaction that saves it; otherwise TEST files with zeroed
 * account numbers. Nothing here logs or audits a routing or account number: at most the last 4 digits.
 */

const keys = () => ({ DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET });
const bankContext = (organizationId: string, contactId: string) => sealContext(organizationId, "vendor-bank", contactId);
const fileContext = (organizationId: string, fileId: string) => sealContext(organizationId, "vendor-ach-file", fileId);
const hhmm = (d: Date) => d.toISOString().slice(11, 13) + d.toISOString().slice(14, 16);

export class VendorAchError extends Error {}

/** What screens show: type and last 4. Never the numbers. */
export async function vendorBankSummary(organizationId: string, contactId: string) {
  return db.vendorBankAccount.findFirst({ where: { organizationId, contactId }, select: { accountType: true, accountLast4: true, updatedAt: true } });
}

/** Saves or removes a vendor's account (owners only, checked by the caller). Audited with the last 4 only. */
export async function saveVendorBank(p: { organizationId: string; actorId: string; contactId: string; routing: string; account: string; type: string; remove: boolean }): Promise<string> {
  const contact = await db.contact.findFirst({ where: { id: p.contactId, organizationId: p.organizationId }, select: { id: true, isVendor: true } });
  if (!contact) throw new VendorAchError("Vendor not found.");
  const saved = await db.vendorBankAccount.findUnique({ where: { contactId: contact.id } });
  if (p.remove) {
    if (!saved) return "Nothing to remove.";
    await db.$transaction(async (tx) => {
      await tx.vendorBankAccount.delete({ where: { id: saved.id } });
      await recordAudit(tx, { organizationId: p.organizationId, actorId: p.actorId, action: "delete", objectType: "VendorBankAccount", objectId: contact.id, before: { type: saved.accountType, last4: saved.accountLast4 } });
    });
    return "Bank account removed: pay this vendor by check.";
  }
  if (!contact.isVendor) throw new VendorAchError("Only vendors can have a bank account for bill payments.");
  const read = readBankAccount({ routing: p.routing, account: p.account, type: p.type });
  if ("error" in read) throw new VendorAchError(read.error);
  const data = { accountType: read.type, sealed: sealSensitive(`${read.routing}:${read.account}`, bankContext(p.organizationId, contact.id), keys()), accountLast4: last4(read.account) };
  await db.$transaction(async (tx) => {
    await tx.vendorBankAccount.upsert({ where: { contactId: contact.id }, create: { organizationId: p.organizationId, contactId: contact.id, ...data }, update: data });
    await recordAudit(tx, {
      organizationId: p.organizationId,
      actorId: p.actorId,
      action: saved ? "update" : "create",
      objectType: "VendorBankAccount",
      objectId: contact.id,
      before: saved ? { type: saved.accountType, last4: saved.accountLast4 } : undefined,
      after: { type: read.type, last4: data.accountLast4 },
    });
  });
  return "Bank account saved.";
}

async function openVendorAccounts(organizationId: string, contactIds: readonly string[]): Promise<Map<string, VendorAccount>> {
  const rows = await db.vendorBankAccount.findMany({ where: { organizationId, contactId: { in: [...contactIds] } } });
  const out = new Map<string, VendorAccount>();
  for (const r of rows) {
    const plain = openSensitive(r.sealed, bankContext(organizationId, r.contactId), keys());
    if (!plain) continue; // the key changed: treated as no account
    const [routing, account] = plain.split(":");
    out.set(r.contactId, { account: { routing, account, type: r.accountType }, last4: r.accountLast4 });
  }
  return out;
}

/** The summary page: each vendor's entry (last 4 only), what's left out and why, the switch, recent files. */
export async function vendorAchPreview(organizationId: string, entityId: string, paymentIds: readonly string[]) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, name: true, currency: true } });
  if (!entity) return null;
  const rows = paymentIds.length
    ? await db.invoicePayment.findMany({
        where: { id: { in: [...paymentIds] }, invoice: { kind: "BILL", entityId: entity.id } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          amount: true,
          checkNumber: true,
          undoEntryId: true,
          achEntry: { select: { id: true } },
          account: { select: { code: true, type: true } },
          invoice: { select: { number: true, reference: true, contact: { select: { id: true, name: true } } } },
        },
      })
    : [];
  const payments: VendorPayment[] = rows.map((r) => ({
    paymentId: r.id,
    contactId: r.invoice.contact.id,
    vendorName: r.invoice.contact.name,
    cents: r.amount,
    reference: r.invoice.reference?.trim() || formatInvoiceNumber("BILL", r.invoice.number),
    checkNumber: r.checkNumber === null ? null : String(r.checkNumber),
    undone: r.undoEntryId !== null,
    inFile: r.achEntry !== null,
    fromBank: r.account.type === "ASSET" && /^10\d\d$/.test(r.account.code),
  }));
  const accounts = await openVendorAccounts(organizationId, [...new Set(payments.map((p) => p.contactId))]);
  const plan = vendorAchPlan(payments, accounts);
  const settings = await db.payrollSettings.findFirst({ where: { entityId: entity.id, entity: { organizationId } } });
  const today = todayText();
  const files = await db.vendorPaymentFile.findMany({ where: { entityId: entity.id }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, createdAt: true, effectiveDate: true, entryCount: true, totalCents: true, filename: true } });
  return {
    entity,
    plan,
    missing: paymentIds.length - rows.length,
    live: settings?.directDepositLive ?? false,
    achReady: achCompanyOf(settings) !== null,
    settings,
    today,
    effectiveDate: effectiveDateFor(today),
    files,
  };
}

const entriesOf = (plan: ReturnType<typeof vendorAchPlan>) =>
  plan.entries.map((e) => ({ name: e.vendorName, id: entryId(e.references), account: e.account, cents: e.cents, addenda: e.addenda || undefined }));

/** A TEST file (account numbers zeroed). Not saved; audited as an export. Admins and owners. */
export async function testVendorFile(p: { organizationId: string; actorId: string; entityId: string; paymentIds: readonly string[] }) {
  const preview = await vendorAchPreview(p.organizationId, p.entityId, p.paymentIds);
  if (!preview) throw new VendorAchError("Company not found.");
  if (preview.plan.entries.length === 0) throw new VendorAchError("No payments can go in a file: see what's left out and why.");
  const company = achCompanyOf(preview.settings) ?? sampleCompany(preview.entity.name);
  const file = buildAchFile({
    live: false,
    company,
    createdDate: preview.today,
    createdTime: hhmm(new Date()),
    fileIdModifier: "A",
    effectiveDate: preview.effectiveDate,
    payDate: preview.today,
    sec: "CCD",
    description: "VENDOR PAY",
    fileKind: "vendors",
    entries: entriesOf(preview.plan),
  });
  await recordAudit(db, {
    organizationId: p.organizationId,
    actorId: p.actorId,
    action: "export",
    objectType: "VendorAchTestFile",
    objectId: preview.entity.id,
    after: auditJson({ entries: file.entryCount, total: file.totalCents, live: false }),
  });
  return file;
}

/**
 * A REAL file, saved sealed for owners to download again; each payment can be in only one. Under the same advisory
 * lock as payroll files so the day's file letters can't repeat.
 */
export async function createVendorFile(p: { organizationId: string; actorId: string; isOwner: boolean; entityId: string; paymentIds: readonly string[] }): Promise<string> {
  const entity = await db.entity.findFirst({ where: { id: p.entityId, organizationId: p.organizationId }, select: { id: true } });
  if (!entity) throw new VendorAchError("Company not found.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ach:${entity.id}`}))`;
    // Worked out inside the lock, so a payment another file just took is left out.
    const preview = await vendorAchPreview(p.organizationId, entity.id, p.paymentIds);
    if (!preview) throw new VendorAchError("Company not found.");
    const settings = await tx.payrollSettings.findUnique({ where: { entityId: entity.id } });
    const company = achCompanyOf(settings);
    const why = whyNoVendorFile({ switchOn: settings?.directDepositLive === true, isOwner: p.isOwner, achReady: company !== null, entries: preview.plan.entries.length });
    if (why || !company) throw new VendorAchError(why ?? "Enter your bank's ACH details first.");
    const taken = await tx.vendorPaymentEntry.count({ where: { paymentId: { in: preview.plan.entries.flatMap((e) => e.paymentIds) } } });
    if (taken) throw new VendorAchError("Some of these payments are already in an ACH file. Reload the page.");
    const today = preview.today;
    const sameDay =
      (await tx.directDepositFile.count({ where: { entityId: entity.id, live: true, createdDate: dayValue(today) } })) +
      (await tx.prenoteFile.count({ where: { entityId: entity.id, createdDate: dayValue(today) } })) +
      (await tx.vendorPaymentFile.count({ where: { entityId: entity.id, createdDate: dayValue(today) } }));
    const modifier = fileIdModifier(sameDay);
    const file = buildAchFile({
      live: true,
      company,
      createdDate: today,
      createdTime: hhmm(new Date()),
      fileIdModifier: modifier,
      effectiveDate: preview.effectiveDate,
      payDate: today,
      sec: "CCD",
      description: "VENDOR PAY",
      fileKind: "vendors",
      entries: entriesOf(preview.plan),
    });
    const row = await tx.vendorPaymentFile.create({
      data: {
        entityId: entity.id,
        createdDate: dayValue(today),
        fileIdModifier: modifier,
        effectiveDate: dayValue(preview.effectiveDate),
        entryCount: file.entryCount,
        totalCents: file.totalCents,
        entryHash: file.entryHash,
        sha256: createHash("sha256").update(file.text).digest("hex"),
        filename: file.filename,
        createdById: p.actorId,
        entries: {
          create: preview.plan.entries.flatMap((e) => e.paymentIds.map((paymentId, i) => ({ paymentId, contactId: e.contactId, accountLast4: e.last4, cents: e.paymentCents[i] }))),
        },
      },
    });
    await tx.vendorPaymentFile.update({ where: { id: row.id }, data: { sealed: sealSensitive(file.text, fileContext(p.organizationId, row.id), keys()) } });
    await recordAudit(tx, {
      organizationId: p.organizationId,
      actorId: p.actorId,
      action: "create",
      objectType: "VendorPaymentFile",
      objectId: row.id,
      after: auditJson({ vendors: file.entryCount, payments: preview.plan.entries.reduce((n, e) => n + e.paymentIds.length, 0), total: file.totalCents, effectiveDate: preview.effectiveDate, modifier, leftOut: preview.plan.leftOut.length }),
    });
    return row.id;
  });
}

/** A saved real file's text, for an owner to download again. Audited as an export. */
export async function vendorFileText(p: { organizationId: string; actorId: string; fileId: string }) {
  const row = await db.vendorPaymentFile.findFirst({ where: { id: p.fileId, entity: { organizationId: p.organizationId } } });
  if (!row?.sealed) return null;
  const text = openSensitive(row.sealed, fileContext(p.organizationId, row.id), keys());
  if (!text) throw new VendorAchError("This file can't be opened: the encryption key has changed.");
  await recordAudit(db, { organizationId: p.organizationId, actorId: p.actorId, action: "export", objectType: "VendorPaymentFile", objectId: row.id });
  return { text, filename: row.filename };
}

