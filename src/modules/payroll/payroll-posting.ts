/**
 * Approving and voiding pay runs in the books. Used by the pay run actions and the demo
 * seed, so it takes the transaction to write with. Approval records the run's journal entry
 * (kind PAYROLL) through postEntry; voiding reverses it. Those entries can't be edited or
 * reversed anywhere else.
 */
import type { EntrySource, Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { typeOfGroup } from "@/modules/finance/accounts";
import { postEntry, reverseEntry } from "@/modules/finance/post-entry";
import { isEmptyLine, whyNotApprovable } from "./pay-runs";
import { accountsNeeded, payrollAccounts, payrollEntryLines, payrollMemo, type PayrollAccountKey } from "./payroll-entry";

type Client = Prisma.TransactionClient;
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/**
 * The ids of the accounts payroll needs, adding any the company doesn't have yet (audited).
 * 6010 managers' wages is never added: without it, managers' wages go to 6000.
 */
export async function ensurePayrollAccounts(
  tx: Client,
  args: { organizationId: string; entityId: string; actorId: string | null; needed: readonly PayrollAccountKey[] },
): Promise<(key: PayrollAccountKey) => string | null> {
  const codes = Object.values(payrollAccounts).map((a) => a.code);
  const existing = await tx.ledgerAccount.findMany({
    where: { entityId: args.entityId, code: { in: codes }, archivedAt: null },
    select: { id: true, code: true },
  });
  const byCode = new Map(existing.map((a) => [a.code, a.id]));
  for (const key of args.needed) {
    const def = payrollAccounts[key];
    if (byCode.has(def.code)) continue;
    const created = await tx.ledgerAccount.create({
      data: {
        entityId: args.entityId,
        code: def.code,
        name: def.name,
        group: def.group,
        type: typeOfGroup(def.group),
        description: "description" in def ? def.description : null,
      },
    });
    await recordAudit(tx, {
      organizationId: args.organizationId,
      actorId: args.actorId,
      action: "create",
      objectType: "LedgerAccount",
      objectId: created.id,
      after: { code: def.code, name: def.name, reason: "needed by payroll" },
    });
    byCode.set(def.code, created.id);
  }
  return (key) => byCode.get(payrollAccounts[key].code) ?? null;
}

/**
 * Approves a draft run (its paychecks must already be calculated) and records it in the
 * books, dated the last day of the pay period, so wages land in the month they were earned.
 */
export async function approvePayRunInBooks(
  tx: Client,
  args: { organizationId: string; runId: string; actorId: string | null; source?: EntrySource },
): Promise<{ error: string } | { entryId: string }> {
  const run = await tx.payRun.findFirst({
    where: { id: args.runId, entity: { organizationId: args.organizationId } },
    include: { lines: { include: { employee: { select: { jobTitle: true } } } } },
  });
  if (!run) return { error: "Pay run not found." };
  const why = whyNotApprovable(run, run.lines);
  if (why) return { error: why };
  // Only a draft becomes approved, even if two people press Approve at once.
  const changed = await tx.payRun.updateMany({
    where: { id: run.id, status: "DRAFT" },
    data: { status: "APPROVED", approvedById: args.actorId, approvedAt: new Date() },
  });
  if (changed.count !== 1) return { error: "Someone else changed this pay run. Reload the page." };

  const paid = run.lines.filter((l) => !isEmptyLine(l)).map((l) => ({ ...l, jobTitle: l.employee.jobTitle }));
  const account = await ensurePayrollAccounts(tx, {
    organizationId: args.organizationId,
    entityId: run.entityId,
    actorId: args.actorId,
    needed: accountsNeeded(paid),
  });
  const entry = await postEntry(tx, {
    organizationId: args.organizationId,
    entityId: run.entityId,
    date: run.periodEnd,
    memo: payrollMemo(dayText(run.periodStart), dayText(run.periodEnd), paid.length),
    kind: "PAYROLL",
    source: args.source ?? "MANUAL",
    lines: payrollEntryLines(paid, account),
    actorId: args.actorId,
    externalRef: `payrun:${run.id}`,
  });
  await tx.payRun.update({ where: { id: run.id }, data: { journalEntryId: entry.id } });
  await recordAudit(tx, {
    organizationId: args.organizationId,
    actorId: args.actorId,
    action: "close",
    objectType: "PayRun",
    objectId: run.id,
    after: { status: "APPROVED", entry: entry.id, gross: paid.reduce((s, l) => s + l.grossPay, 0n).toString() },
  });
  return { entryId: entry.id };
}

/** Voids an approved run and reverses its entry (dated today, or the entry's date if later). */
export async function voidPayRunInBooks(
  tx: Client,
  args: { organizationId: string; runId: string; actorId: string | null; reason: string },
): Promise<{ error: string } | { ok: true }> {
  const run = await tx.payRun.findFirst({ where: { id: args.runId, entity: { organizationId: args.organizationId } } });
  if (!run) return { error: "Pay run not found." };
  if (run.status !== "APPROVED") return { error: "Only an approved pay run can be voided. A draft can be deleted." };
  const changed = await tx.payRun.updateMany({
    where: { id: run.id, status: "APPROVED" },
    data: { status: "VOID", voidedById: args.actorId, voidedAt: new Date(), voidReason: args.reason },
  });
  if (changed.count !== 1) return { error: "Someone else changed this pay run. Reload the page." };
  let voidEntryId: string | null = null;
  if (run.journalEntryId) {
    const reversal = await reverseEntry(tx, {
      organizationId: args.organizationId,
      entryId: run.journalEntryId,
      date: new Date(`${dayText(new Date())}T00:00:00Z`),
      actorId: args.actorId,
      allowDocument: true,
    });
    voidEntryId = reversal.id;
    await tx.payRun.update({ where: { id: run.id }, data: { voidEntryId } });
  }
  await recordAudit(tx, {
    organizationId: args.organizationId,
    actorId: args.actorId,
    action: "void",
    objectType: "PayRun",
    objectId: run.id,
    after: { status: "VOID", reason: args.reason, reversal: voidEntryId },
  });
  return { ok: true };
}
