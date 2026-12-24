/**
 * The review queue's database side: bank and card lines wait here until a person approves
 * them. Rules and checks are in ./expense-agent.ts (pure, tested).
 */
import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { parseBankFile, MATCH_DAYS, type BookLine } from "@/modules/finance/imports";
import { parseEntryDate } from "@/modules/finance/journal";
import { payoutsNear } from "@/modules/finance/square-payout-data";
import { PostingError, postEntry, reverseEntry } from "@/modules/finance/post-entry";
import {
  entryFor,
  splitEntryFor,
  type SplitPart,
  isMoneyAccount,
  suggestAll,
  type Decision,
  type QueueAccount,
  type QueueLine,
  type QueueShop,
  type Rule,
  type RuleInput,
} from "./expense-agent";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** The company, its accounts and shops, and which accounts statements can come from. */
export async function queueChoices(organizationId: string, entityId: string) {
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId },
    select: {
      id: true,
      name: true,
      currency: true,
      accounts: { where: { archivedAt: null }, select: { id: true, code: true, name: true, type: true }, orderBy: { code: "asc" } },
      locations: { where: { archivedAt: null }, select: { id: true, name: true, code: true }, orderBy: [{ code: "asc" }, { name: "asc" }] },
    },
  });
  if (!entity) return null;
  const accounts: QueueAccount[] = entity.accounts.map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type }));
  const shops: QueueShop[] = entity.locations;
  return { entity, accounts, shops, statementAccounts: accounts.filter((a) => isMoneyAccount(a.code)) };
}

const ruleSelect = { id: true, contains: true, direction: true, accountId: true, locationId: true, vendor: true, memo: true } as const;

/** Entries already in the books on each statement account near the lines' dates (amount = debit − credit). */
async function bookNear(entityId: string, lines: readonly QueueLine[]) {
  const out = new Map<string, BookLine[]>();
  const byAccount = new Map<string, string[]>();
  for (const l of lines) byAccount.set(l.accountId, [...(byAccount.get(l.accountId) ?? []), l.date]);
  const pad = MATCH_DAYS * 86_400_000;
  for (const [accountId, dates] of byAccount) {
    const sorted = [...dates].sort();
    const rows = await db.journalLine.findMany({
      where: {
        accountId,
        entry: {
          entityId,
          date: { gte: new Date(day(sorted[0]).getTime() - pad), lte: new Date(day(sorted[sorted.length - 1]).getTime() + pad) },
          reversesId: null,
          reversedBy: { is: null },
        },
      },
      select: { debit: true, credit: true, entry: { select: { id: true, number: true, date: true, memo: true } } },
    });
    out.set(accountId, rows.map((r) => ({ entryId: r.entry.id, number: r.entry.number, date: dayText(r.entry.date), memo: r.entry.memo, amount: r.debit - r.credit })));
  }
  return out;
}

export type QueueFilter = { status: "PENDING" | "POSTED" | "IGNORED"; accountId?: string | null; month?: string | null };

/** Everything the review queue shows for one company. */
export async function loadQueue(organizationId: string, entityId: string, filter: QueueFilter) {
  const choices = await queueChoices(organizationId, entityId);
  if (!choices) return null;
  const pendingRows = await db.importedLine.findMany({
    where: { entityId, status: "PENDING" },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    take: 2000,
  });
  const pending: QueueLine[] = pendingRows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    date: dayText(r.date),
    description: r.description,
    amount: r.amount,
    ai: r.aiAt ? { accountId: r.aiAccountId, locationId: r.aiLocationId, vendor: r.aiVendor, memo: r.aiMemo, confidence: r.aiConfidence } : null,
  }));
  const rules: Rule[] = await db.categoryRule.findMany({ where: { entityId }, select: ruleSelect });
  const dates = pending.map((l) => l.date).sort();
  const payouts = dates.length ? await payoutsNear(entityId, dates[0], dates[dates.length - 1]) : [];
  const suggestions = suggestAll({ accounts: choices.accounts, shops: choices.shops, rules, lines: pending, book: await bookNear(entityId, pending), payouts });

  const inFilter = (l: { accountId: string; date: string }) =>
    (!filter.accountId || l.accountId === filter.accountId) && (!filter.month || l.date.startsWith(filter.month));
  const decided =
    filter.status === "PENDING"
      ? []
      : (
          await db.importedLine.findMany({
            where: { entityId, status: filter.status, ...(filter.accountId ? { accountId: filter.accountId } : {}) },
            orderBy: [{ decidedAt: "desc" }, { date: "desc" }],
            take: 300,
            include: { entry: { select: { id: true, number: true, memo: true, reversedBy: { select: { id: true } }, correctedBy: { select: { id: true } } } } },
          })
        ).filter((r) => inFilter({ accountId: r.accountId, date: dayText(r.date) }));
  const counts = await db.importedLine.groupBy({ by: ["status"], where: { entityId }, _count: true });
  return {
    ...choices,
    rules: rules.length,
    lines: pending.filter(inFilter).map((l) => ({ ...l, suggestion: suggestions.get(l.id)! })),
    decided,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) as Partial<Record<QueueFilter["status"], number>>,
    months: [...new Set(pending.map((l) => l.date.slice(0, 7)))].sort().reverse(),
  };
}

/** Reads a bank or card file into the queue. Rows already queued, or already imported into the books, are skipped. */
export async function queueFile(ctx: MemberContext, entityId: string, accountId: string, text: string, fileName: string | null): Promise<{ error: string } | { added: number; skipped: number; problems: string[] }> {
  const choices = await queueChoices(ctx.organization.id, entityId);
  if (!choices) return { error: "Company not found." };
  const account = choices.statementAccounts.find((a) => a.id === accountId);
  if (!account) return { error: "Choose the bank, cash or card account this statement is for." };
  const parsed = parseBankFile(text, choices.entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  if (parsed.rows.length === 0) return { error: "No lines were found in the file." };
  const inBooks = new Set(
    (await db.journalEntry.findMany({ where: { entityId, externalRef: { in: parsed.rows.map((r) => `${accountId}:${r.ref}`) } }, select: { externalRef: true } })).map((e) => e.externalRef!.slice(accountId.length + 1)),
  );
  const fresh = parsed.rows.filter((r) => !inBooks.has(r.ref));
  const created = await db.$transaction(async (tx) => {
    const result = await tx.importedLine.createMany({
      data: fresh.map((r) => ({ entityId, accountId, date: day(r.date), description: r.description.slice(0, 300), amount: r.amount, ref: r.ref, fileName: fileName?.slice(0, 200) ?? null, importedById: ctx.user.id })),
      skipDuplicates: true,
    });
    if (result.count > 0) {
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "ImportedLine", objectId: entityId, after: { account: account.code, fileName, lines: result.count } });
    }
    return result.count;
  });
  return { added: created, skipped: parsed.rows.length - created, problems: parsed.problems };
}

/** The externalRef for an approved line: the bank import's own fingerprint, or a new one after an undo. */
async function refFor(tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], entityId: string, base: string) {
  const used = await tx.journalEntry.count({ where: { entityId, OR: [{ externalRef: base }, { externalRef: { startsWith: `${base}:again-` } }] } });
  return used === 0 ? base : `${base}:again-${used + 1}`;
}

export type Approval = Decision & { ruleId?: string | null; parts?: SplitPart[] };

/** Records each approved line as its own entry (one failing line doesn't stop the others) and saves any rules asked for. */
export async function approveLines(ctx: MemberContext, entityId: string, approvals: readonly Approval[], newRules: readonly RuleInput[]) {
  const choices = await queueChoices(ctx.organization.id, entityId);
  if (!choices) return { posted: 0, errors: ["Company not found."], rules: 0 };
  let posted = 0;
  const errors: string[] = [];
  for (const a of approvals) {
    try {
      await db.$transaction(async (tx) => {
        const claimed = await tx.importedLine.updateMany({ where: { id: a.lineId, entityId, entity: { organizationId: ctx.organization.id }, status: "PENDING" }, data: { status: "POSTED", decidedById: ctx.user.id, decidedAt: new Date() } });
        if (claimed.count !== 1) throw new PostingError("it was already approved or ignored");
        const line = await tx.importedLine.findUniqueOrThrow({ where: { id: a.lineId } });
        const entry = a.parts ? splitEntryFor({ accountId: line.accountId, amount: line.amount }, a.parts) : entryFor({ accountId: line.accountId, amount: line.amount }, a, choices.accounts);
        const saved = await postEntry(tx, {
          organizationId: ctx.organization.id,
          entityId,
          date: line.date,
          memo: a.memo,
          kind: entry.kind,
          source: "BANK_IMPORT",
          lines: entry.lines,
          actorId: ctx.user.id,
          externalRef: await refFor(tx, entityId, `${line.accountId}:${line.ref}`),
        });
        await tx.importedLine.update({ where: { id: line.id }, data: { entryId: saved.id } });
        if (a.ruleId) await tx.categoryRule.updateMany({ where: { id: a.ruleId, entityId }, data: { timesUsed: { increment: 1 } } });
        await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "approve", objectType: "ImportedLine", objectId: line.id, after: { entry: saved.id, account: a.accountId, location: a.locationId, vendor: a.vendor, ...(a.parts ? { split: a.parts.map((p) => ({ account: p.accountId, location: p.locationId, amount: p.amount.toString() })) } : {}) } });
      });
      posted++;
    } catch (error) {
      if (!(error instanceof PostingError)) throw error;
      const line = await db.importedLine.findFirst({ where: { id: a.lineId, entityId }, select: { date: true, description: true } });
      errors.push(`${line ? `${dayText(line.date)} ${line.description}` : "A line"}: ${error.message}`);
    }
  }
  let rules = 0;
  for (const r of newRules) {
    if (await saveRule(ctx, entityId, r)) rules++;
  }
  return { posted, errors, rules };
}

export async function ignoreLines(ctx: MemberContext, entityId: string, ids: readonly string[]) {
  return db.$transaction(async (tx) => {
    const result = await tx.importedLine.updateMany({ where: { id: { in: [...ids] }, entityId, entity: { organizationId: ctx.organization.id }, status: "PENDING" }, data: { status: "IGNORED", decidedById: ctx.user.id, decidedAt: new Date() } });
    if (result.count) await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "archive", objectType: "ImportedLine", objectId: entityId, after: { ignored: ids.slice(0, 200) } });
    return result.count;
  });
}

/** An ignored line goes back to waiting. */
export async function restoreLine(ctx: MemberContext, entityId: string, id: string) {
  return db.$transaction(async (tx) => {
    const result = await tx.importedLine.updateMany({ where: { id, entityId, entity: { organizationId: ctx.organization.id }, status: "IGNORED" }, data: { status: "PENDING", decidedById: null, decidedAt: null } });
    if (result.count) await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "restore", objectType: "ImportedLine", objectId: id });
    return result.count === 1;
  });
}

/** Undoes an approved line: reverses its entry (dated today, or the entry's date if later) and puts the line back to waiting. */
export async function undoLine(ctx: MemberContext, entityId: string, id: string, today: string) {
  return db.$transaction(async (tx) => {
    const line = await tx.importedLine.findFirst({
      where: { id, entityId, entity: { organizationId: ctx.organization.id }, status: "POSTED" },
      include: { entry: { select: { id: true, date: true, reversedBy: { select: { id: true } }, correctedBy: { select: { id: true } } } } },
    });
    if (!line) throw new PostingError("That line isn't recorded.");
    if (line.entry?.correctedBy) throw new PostingError("Its entry was edited in Transactions: undo the edited version there.");
    let reversed: string | null = null;
    if (line.entry && !line.entry.reversedBy) {
      const date = dayText(line.entry.date) > today ? line.entry.date : parseEntryDate(today)!;
      reversed = (await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: line.entry.id, date, actorId: ctx.user.id })).id;
    }
    await tx.importedLine.update({ where: { id }, data: { status: "PENDING", entryId: null, decidedById: null, decidedAt: null } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "reopen", objectType: "ImportedLine", objectId: id, after: { reversed, entry: line.entryId } });
  });
}

// ─── Rules ───────────────────────────────────────────────────────────────────

/** Saves a rule (the same text and direction replaces the old one). Checks the account and shop are this company's. */
export async function saveRule(ctx: MemberContext, entityId: string, r: RuleInput, id?: string) {
  const choices = await queueChoices(ctx.organization.id, entityId);
  if (!choices || !choices.accounts.some((a) => a.id === r.accountId) || (r.locationId && !choices.shops.some((s) => s.id === r.locationId))) return null;
  return db.$transaction(async (tx) => {
    const data = { contains: r.contains, direction: r.direction, accountId: r.accountId, locationId: r.locationId, vendor: r.vendor, memo: r.memo };
    let saved;
    if (id) {
      const before = await tx.categoryRule.findFirst({ where: { id, entityId, entity: { organizationId: ctx.organization.id } }, select: ruleSelect });
      if (!before) return null;
      const clash = await tx.categoryRule.findFirst({ where: { entityId, contains: r.contains, direction: r.direction, NOT: { id } }, select: { id: true } });
      if (clash) throw new PostingError("Another rule already looks for that text.");
      saved = await tx.categoryRule.update({ where: { id }, data });
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "CategoryRule", objectId: id, before, after: data });
    } else {
      saved = await tx.categoryRule.upsert({ where: { entityId_contains_direction: { entityId, contains: r.contains, direction: r.direction } }, create: { ...data, entityId, createdById: ctx.user.id }, update: data });
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "CategoryRule", objectId: saved.id, after: data });
    }
    return saved;
  });
}

export async function deleteRule(ctx: MemberContext, entityId: string, id: string) {
  return db.$transaction(async (tx) => {
    const before = await tx.categoryRule.findFirst({ where: { id, entityId, entity: { organizationId: ctx.organization.id } }, select: ruleSelect });
    if (!before) return false;
    await tx.categoryRule.delete({ where: { id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "CategoryRule", objectId: id, before });
    return true;
  });
}

export async function loadRules(organizationId: string, entityId: string) {
  const choices = await queueChoices(organizationId, entityId);
  if (!choices) return null;
  const rules = await db.categoryRule.findMany({
    where: { entityId },
    orderBy: [{ contains: "asc" }, { direction: "asc" }],
    include: { account: { select: { code: true, name: true } }, location: { select: { name: true } } },
  });
  return { ...choices, rules };
}

// ─── For Ask Augustan ────────────────────────────────────────────────────────

/** Lines waiting for review in the companies and dates asked about, with their suggestions. */
export async function queueSummary(organizationId: string, entityIds: readonly string[], from: string, to: string) {
  const out = [];
  for (const entityId of entityIds) {
    const q = await loadQueue(organizationId, entityId, { status: "PENDING" });
    if (!q) continue;
    const lines = q.lines.filter((l) => l.date >= from && l.date <= to);
    out.push({ entityId, name: q.entity.name, currency: q.entity.currency, accounts: q.accounts, lines });
  }
  return out;
}
