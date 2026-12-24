import "server-only";
import type { TaxClass, TaxConvention } from "./macrs";
import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import type { MemberContext } from "@/lib/session";
import {
  addMonths,
  disposalLines,
  dueForRun,
  monthEnd,
  monthLabel,
  monthsBetween,
  nextRunMonth,
  runLines,
  runMatches,
  scheduledThrough,
  splitAsset,
  transferLines,
  type AssetTerms,
} from "./assets";
import { PostingError, postEntry, reverseEntry } from "./post-entry";

// The database side of fixed assets (rules in assets.ts). Every function checks the company,
// assets, accounts and entries belong to the signed-in organization.

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const monthOf = (d: Date) => d.toISOString().slice(0, 7);

type AssetRow = Prisma.FixedAssetGetPayload<object>;

export function termsOf(a: AssetRow): AssetTerms {
  return {
    cost: a.cost,
    salvage: a.salvage,
    lifeMonths: a.lifeMonths,
    inServiceMonth: monthOf(a.inServiceMonth),
    startMonth: monthOf(a.startMonth),
    before: a.before,
    disposedMonth: a.disposedOn ? monthOf(a.disposedOn) : null,
    method: a.method,
    factorBp: a.factorBp,
  };
}

/** The last month that has ended before today. */
export const lastFinishedMonth = (today: string) => addMonths(today.slice(0, 7), -1);

/** Accounts and shops the asset forms can choose from. */
export async function assetChoices(entityId: string) {
  const [accounts, shops] = await Promise.all([
    db.ledgerAccount.findMany({ where: { entityId, archivedAt: null }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true, group: true } }),
    db.location.findMany({ where: { entityId, archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
  ]);
  const fixed = accounts.filter((a) => a.group === "FIXED_ASSET" || a.group === "OTHER_ASSET");
  const expenses = accounts.filter((a) => a.type === "EXPENSE");
  const pick = (list: typeof accounts, test: (a: (typeof accounts)[number]) => boolean) => list.find(test)?.id ?? "";
  return {
    shops,
    fixed,
    expenses,
    bank: accounts.filter((a) => a.type === "ASSET" && a.code >= "1000" && a.code <= "1099"),
    gainLoss: accounts.filter((a) => a.type === "INCOME" || a.type === "EXPENSE"),
    defaults: {
      asset: pick(fixed, (a) => a.code === "1500") || pick(fixed, (a) => !/accumulated/i.test(a.name)),
      accum: pick(fixed, (a) => a.code === "1590") || pick(fixed, (a) => /accumulated depreciation/i.test(a.name)),
      expense: pick(expenses, (a) => a.code === "6900") || pick(expenses, (a) => /depreciation/i.test(a.name)),
    },
  };
}

export type AssetInput = {
  name: string;
  note: string;
  locationId: string | null;
  terms: Omit<AssetTerms, "disposedMonth">;
  assetAccountId: string;
  accumAccountId: string;
  expenseAccountId: string;
};

async function checkInput(entityId: string, input: AssetInput): Promise<string | null> {
  const ids = [input.assetAccountId, input.accumAccountId, input.expenseAccountId];
  const accounts = await db.ledgerAccount.findMany({ where: { id: { in: ids }, entityId, archivedAt: null }, select: { id: true, type: true } });
  const typeOf = (id: string) => accounts.find((a) => a.id === id)?.type;
  if (typeOf(input.assetAccountId) !== "ASSET" || typeOf(input.accumAccountId) !== "ASSET") return "Choose this company's asset and accumulated depreciation accounts.";
  if (input.assetAccountId === input.accumAccountId) return "The asset and its accumulated depreciation need different accounts.";
  if (typeOf(input.expenseAccountId) !== "EXPENSE") return "Choose an expense account for depreciation.";
  if (input.locationId && !(await db.location.findFirst({ where: { id: input.locationId, entityId }, select: { id: true } }))) return "That shop wasn't found.";
  return null;
}

const dataOf = (input: AssetInput) => ({
  name: input.name,
  note: input.note.slice(0, 500),
  locationId: input.locationId,
  cost: input.terms.cost,
  salvage: input.terms.salvage,
  lifeMonths: input.terms.lifeMonths,
  inServiceMonth: day(`${input.terms.inServiceMonth}-01`),
  startMonth: day(`${input.terms.startMonth}-01`),
  before: input.terms.before,
  assetAccountId: input.assetAccountId,
  accumAccountId: input.accumAccountId,
  expenseAccountId: input.expenseAccountId,
  method: input.terms.method ?? "STRAIGHT_LINE",
  factorBp: input.terms.factorBp ?? 20000,
});

const auditOf = (input: AssetInput) => ({ ...dataOf(input), cost: input.terms.cost.toString(), salvage: input.terms.salvage.toString(), before: input.terms.before.toString(), inServiceMonth: input.terms.inServiceMonth, startMonth: input.terms.startMonth });

export async function createAsset(ctx: MemberContext, entityId: string, input: AssetInput): Promise<{ error: string } | { id: string }> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { id: true } });
  if (!entity) return { error: "That company wasn't found." };
  const problem = await checkInput(entityId, input);
  if (problem) return { error: problem };
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.create({ data: { entityId, ...dataOf(input) } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "FixedAsset", objectId: a.id, after: auditOf(input) });
    return { id: a.id };
  });
}

/** Saves changes. Once depreciation is recorded for an asset, only its name, shop and note can change. */
export async function updateAsset(ctx: MemberContext, assetId: string, input: AssetInput): Promise<{ error: string } | { id: string }> {
  const before = await db.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } }, include: { _count: { select: { runLines: true } } } });
  if (!before) return { error: "That asset wasn't found." };
  const problem = await checkInput(before.entityId, input);
  if (problem) return { error: problem };
  const locked = before._count.runLines > 0 || before.disposedOn !== null;
  if (locked) {
    const t = termsOf(before);
    const same =
      t.cost === input.terms.cost && t.salvage === input.terms.salvage && t.lifeMonths === input.terms.lifeMonths && t.inServiceMonth === input.terms.inServiceMonth &&
      t.startMonth === input.terms.startMonth && t.before === input.terms.before && before.assetAccountId === input.assetAccountId &&
      before.accumAccountId === input.accumAccountId && before.expenseAccountId === input.expenseAccountId &&
      before.method === (input.terms.method ?? "STRAIGHT_LINE") && (before.method === "STRAIGHT_LINE" || before.factorBp === (input.terms.factorBp ?? 20000));
    if (!same) return { error: "Depreciation is recorded for this asset: only its name, shop and note can change." };
    if (before.locationId !== input.locationId) return { error: "Depreciation is recorded for this asset at its shop: use Move to another shop instead." };
  }
  return db.$transaction(async (tx) => {
    await tx.fixedAsset.update({ where: { id: before.id }, data: dataOf(input) });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "FixedAsset", objectId: before.id, after: auditOf(input) });
    return { id: before.id };
  });
}

/** Deletes an asset that has no depreciation recorded and isn't sold (a mistake). */
export async function deleteAsset(ctx: MemberContext, assetId: string): Promise<{ error: string } | { entityId: string }> {
  const a = await db.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } }, include: { _count: { select: { runLines: true, parts: true, transfers: true } } } });
  if (!a) return { error: "That asset wasn't found." };
  if (a._count.runLines > 0 || a._count.parts > 0 || a._count.transfers > 0 || a.disposedOn) return { error: "Depreciation is recorded for this asset, so it stays. Sell or scrap it instead." };
  await db.$transaction(async (tx) => {
    await tx.fixedAsset.delete({ where: { id: a.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "FixedAsset", objectId: a.id, before: { name: a.name, cost: a.cost.toString() } });
  });
  return { entityId: a.entityId };
}

/** Recorded depreciation per asset (sum of its run lines). */
async function recordedByAsset(entityId: string): Promise<Map<string, bigint>> {
  const rows = await db.depreciationRunLine.groupBy({ by: ["assetId"], where: { run: { entityId } }, _sum: { amount: true } });
  return new Map(rows.map((r) => [r.assetId, r._sum.amount ?? 0n]));
}

/** What the next run would record per asset. */
function runItems(assets: AssetRow[], month: string, recorded: Map<string, bigint>) {
  return assets
    .map((a) => ({
      assetId: a.id,
      name: a.name,
      amount: dueForRun(termsOf(a), month, (recorded.get(a.id) ?? 0n) + a.carriedAccum),
      expenseAccountId: a.expenseAccountId,
      accumAccountId: a.accumAccountId,
      locationId: a.locationId,
    }))
    .filter((i) => i.amount > 0n);
}

/** Entries that debit the company's depreciation expense accounts and aren't a run yet. */
async function bookedDepreciation(entityId: string, expenseIds: string[], from: string, to: string) {
  if (expenseIds.length === 0) return [];
  const entries = await db.journalEntry.findMany({
    where: {
      entityId,
      date: { gte: day(from), lte: day(to) },
      reversedBy: null,
      reversesId: null,
      kind: { notIn: ["YEAR_END_CLOSE", "DEPRECIATION"] },
      depreciationMatched: null,
      lines: { some: { accountId: { in: expenseIds }, debit: { gt: 0n } } },
    },
    select: { id: true, number: true, date: true, memo: true, lines: { where: { accountId: { in: expenseIds } }, select: { debit: true, credit: true } } },
    orderBy: { date: "asc" },
  });
  return entries.map((e) => ({ id: e.id, number: e.number, memo: e.memo, date: dayText(e.date), amount: e.lines.reduce((t, l) => t + l.debit - l.credit, 0n) }));
}

/** Everything the Fixed assets page shows for one company. */
export async function loadAssets(organizationId: string, entityId: string, today: string) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, name: true, currency: true } });
  if (!entity) return null;
  const assets = await db.fixedAsset.findMany({
    where: { entityId },
    orderBy: [{ disposedOn: { sort: "asc", nulls: "first" } }, { inServiceMonth: "asc" }, { name: "asc" }],
    include: { location: { select: { name: true } }, assetAccount: { select: { code: true, name: true } } },
  });
  const recorded = await recordedByAsset(entityId);
  const runs = await db.depreciationRun.findMany({
    where: { entityId },
    orderBy: { month: "desc" },
    include: { entry: { select: { id: true, number: true } }, matchedEntry: { select: { id: true, number: true } }, lines: { select: { amount: true } } },
  });
  const newest = runs[0] ? monthOf(runs[0].month) : null;
  const active = assets.filter((a) => !a.disposedOn || monthsBetween(monthOf(a.startMonth), monthOf(a.disposedOn)) > 0);
  const first = active.length ? active.map((a) => monthOf(a.startMonth)).sort()[0] : null;
  const lastDone = lastFinishedMonth(today);
  const next = nextRunMonth(first, newest, lastDone);
  const items = next ? runItems(assets, next, recorded) : [];
  const total = items.reduce((t, i) => t + i.amount, 0n);
  const expenseIds = [...new Set(assets.map((a) => a.expenseAccountId))];
  const matches = next ? runMatches(next, total, await bookedDepreciation(entityId, expenseIds, `${next}-01`, dayText(new Date(day(monthEnd(next)).getTime() + 10 * 86_400_000)))) : [];
  // How many finished months are behind (runs not recorded up to last month).
  const behind = next ? monthsBetween(next, lastDone) + 1 : 0;
  const rows = assets.map((a) => {
    const t = termsOf(a);
    const rec = (recorded.get(a.id) ?? 0n) + a.carriedAccum;
    const accumulated = a.before + rec;
    return { asset: a, terms: t, recorded: rec, accumulated, bookValue: a.disposedOn ? 0n : a.cost - accumulated, scheduledToDate: scheduledThrough(t, lastDone) };
  });
  return {
    entity,
    rows,
    runs: runs.map((r) => ({
      id: r.id,
      month: monthOf(r.month),
      amount: r.lines.reduce((t, l) => t + l.amount, 0n),
      entry: r.entry,
      matched: r.matchedEntry,
    })),
    next,
    items,
    total,
    matches,
    behind,
  };
}

export type AssetsPage = NonNullable<Awaited<ReturnType<typeof loadAssets>>>;

/** One asset with its month-by-month schedule. */
export async function loadAsset(organizationId: string, assetId: string, today: string) {
  const asset = await db.fixedAsset.findFirst({
    where: { id: assetId, entity: { organizationId } },
    include: {
      entity: { select: { id: true, name: true, currency: true } },
      location: { select: { name: true } },
      assetAccount: { select: { code: true, name: true } },
      accumAccount: { select: { code: true, name: true } },
      expenseAccount: { select: { code: true, name: true } },
      disposalEntry: { select: { id: true, number: true } },
      runLines: { include: { run: { select: { month: true, entryId: true, matchedEntryId: true } } }, orderBy: { run: { month: "asc" } } },
      transfers: { orderBy: { date: "asc" }, include: { fromLocation: { select: { name: true } }, toLocation: { select: { name: true } }, entry: { select: { id: true, number: true } } } },
      parts: { orderBy: { createdAt: "asc" }, select: { id: true, name: true, cost: true, disposedOn: true, disposalProceeds: true } },
      splitFrom: { select: { id: true, name: true } },
    },
  });
  if (!asset) return null;
  const t = termsOf(asset);
  const recorded = asset.runLines.reduce((s, l) => s + l.amount, 0n) + asset.carriedAccum;
  const byMonth = new Map(asset.runLines.map((l) => [monthOf(l.run.month), l]));
  // The schedule from startMonth to the end of the life (or the disposal), at most 600 rows.
  const rows: { month: string; amount: bigint; accumulated: bigint; recorded: bigint | null; entryId: string | null }[] = [];
  let acc = asset.before;
  let prev = 0n;
  const end = t.disposedMonth ? addMonths(t.disposedMonth, -1) : addMonths(t.inServiceMonth, t.lifeMonths - 1);
  for (let m = t.startMonth; monthsBetween(m, end) >= 0 && rows.length < 600; m = addMonths(m, 1)) {
    const through = scheduledThrough(t, m);
    const amount = through - prev;
    prev = through;
    if (amount === 0n && through > 0n && through === scheduledThrough(t, end)) break;
    acc = asset.before + through;
    const line = byMonth.get(m);
    rows.push({ month: m, amount, accumulated: acc, recorded: line ? line.amount : null, entryId: line ? (line.run.entryId ?? line.run.matchedEntryId) : null });
  }
  return { asset, terms: t, recorded, accumulated: asset.before + recorded, rows, lastDone: lastFinishedMonth(today), locked: asset.runLines.length > 0 || asset.disposedOn !== null };
}

// ─── Runs ────────────────────────────────────────────────────────────────────

async function lockRuns(tx: Prisma.TransactionClient, organizationId: string, entityId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`depreciation:${entityId}`}))`;
  const entity = await tx.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true } });
  if (!entity) throw new PostingError("That company wasn't found.");
}

async function checkNextMonth(tx: Prisma.TransactionClient, entityId: string, month: string, today: string) {
  const assets = await tx.fixedAsset.findMany({ where: { entityId } });
  const newest = await tx.depreciationRun.findFirst({ where: { entityId }, orderBy: { month: "desc" }, select: { month: true } });
  const active = assets.filter((a) => !a.disposedOn || monthsBetween(monthOf(a.startMonth), monthOf(a.disposedOn)) > 0);
  const first = active.length ? active.map((a) => monthOf(a.startMonth)).sort()[0] : null;
  const next = nextRunMonth(first, newest ? monthOf(newest.month) : null, lastFinishedMonth(today));
  if (!next) throw new PostingError("Depreciation is recorded through last month.");
  if (next !== month) throw new PostingError(`Months are recorded in order: the next one is ${monthLabel(next)}. Reload the page.`);
  const lines = await tx.depreciationRunLine.groupBy({ by: ["assetId"], where: { run: { entityId } }, _sum: { amount: true } });
  const recorded = new Map(lines.map((r) => [r.assetId, r._sum.amount ?? 0n]));
  return runItems(assets, month, recorded);
}

/** Records the next month's depreciation (one entry, dated the month's last day). */
export async function recordRun(ctx: MemberContext, entityId: string, month: string, today: string) {
  return db.$transaction(async (tx) => {
    await lockRuns(tx, ctx.organization.id, entityId);
    const items = await checkNextMonth(tx, entityId, month, today);
    const lines = runLines(items);
    const entry = lines.length
      ? await postEntry(tx, {
          organizationId: ctx.organization.id,
          entityId,
          date: day(monthEnd(month)),
          memo: `Depreciation, ${monthLabel(month)}`,
          kind: "DEPRECIATION",
          lines,
          actorId: ctx.user.id,
          externalRef: `depreciation:${entityId}:${month}`,
        })
      : null;
    const run = await tx.depreciationRun.create({
      data: { entityId, month: day(`${month}-01`), entryId: entry?.id ?? null, createdById: ctx.user.id, lines: { create: items.map((i) => ({ assetId: i.assetId, amount: i.amount })) } },
    });
    const total = items.reduce((t, i) => t + i.amount, 0n);
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "DepreciationRun", objectId: run.id, after: { month, total: total.toString(), entry: entry?.id ?? null } });
    return { label: monthLabel(month), entryNumber: entry?.number ?? null };
  });
}

/** Marks the next month as recorded by an entry already in the books (e.g. typed in by an accountant). */
export async function matchRun(ctx: MemberContext, entityId: string, month: string, entryId: string, today: string) {
  return db.$transaction(async (tx) => {
    await lockRuns(tx, ctx.organization.id, entityId);
    const items = await checkNextMonth(tx, entityId, month, today);
    const expenseIds = [...new Set(items.map((i) => i.expenseAccountId))];
    const entry = await tx.journalEntry.findFirst({
      where: { id: entryId, entityId, reversedBy: null, reversesId: null, kind: { notIn: ["YEAR_END_CLOSE", "DEPRECIATION"] }, depreciationMatched: null, lines: { some: { accountId: { in: expenseIds }, debit: { gt: 0n } } } },
      select: { id: true, number: true, lines: { where: { accountId: { in: expenseIds } }, select: { debit: true, credit: true } } },
    });
    if (!entry) throw new PostingError("That transaction can't be this month's depreciation (it doesn't charge the depreciation account, was reversed, or is already matched).");
    // The assets' depreciation must be exactly what the entry charges, or the asset pages would show amounts the books don't have.
    const charged = entry.lines.reduce((t, l) => t + l.debit - l.credit, 0n);
    const total = items.reduce((t, i) => t + i.amount, 0n);
    if (charged !== total) {
      const { currency } = await tx.entity.findUniqueOrThrow({ where: { id: entityId }, select: { currency: true } });
      const show = (n: bigint) => formatMoney(money(n, currency));
      throw new PostingError(`That transaction charges ${show(charged)} of depreciation; ${monthLabel(month)} comes to ${show(total)}. Record the month instead, or change the assets so they match.`);
    }
    const run = await tx.depreciationRun.create({
      data: { entityId, month: day(`${month}-01`), matchedEntryId: entry.id, createdById: ctx.user.id, lines: { create: items.map((i) => ({ assetId: i.assetId, amount: i.amount })) } },
    });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "DepreciationRun", objectId: run.id, after: { month, matched: entry.id } });
    return { label: monthLabel(month), entryNumber: entry.number };
  });
}

/** Undoes the newest month: reverses its entry (dated today, or later) or unlinks a matched one. */
export async function undoRun(ctx: MemberContext, entityId: string, today: string) {
  return db.$transaction(async (tx) => {
    await lockRuns(tx, ctx.organization.id, entityId);
    const last = await tx.depreciationRun.findFirst({ where: { entityId }, orderBy: { month: "desc" }, include: { entry: { select: { date: true } } } });
    if (!last) throw new PostingError("No depreciation is recorded yet.");
    const month = monthOf(last.month);
    const disposedAfter = await tx.fixedAsset.count({ where: { entityId, disposedOn: { gt: last.month }, runLines: { some: { runId: last.id } } } });
    if (disposedAfter > 0) throw new PostingError("An asset in this month was sold or scrapped later: undo that first.");
    const afterMonth = day(`${addMonths(month, 1)}-01`);
    const movedAfter = await tx.assetTransfer.count({ where: { date: { gte: afterMonth }, asset: { runLines: { some: { runId: last.id } } } } });
    const partAfter = await tx.fixedAsset.count({ where: { disposedOn: { gte: afterMonth }, splitFrom: { runLines: { some: { runId: last.id } } } } });
    if (movedAfter > 0 || partAfter > 0) throw new PostingError("An asset in this month was moved or partly sold later: undo that first.");
    await tx.depreciationRun.delete({ where: { id: last.id } });
    let reversed: string | null = null;
    if (last.entryId && last.entry) {
      const date = dayText(last.entry.date) > today ? last.entry.date : day(today);
      reversed = (await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: last.entryId, date, actorId: ctx.user.id, allowDocument: true })).id;
    }
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "reopen", objectType: "DepreciationRun", objectId: last.id, after: { month, reversed, unlinked: last.matchedEntryId } });
    return { label: monthLabel(month) };
  });
}

// ─── Selling or scrapping ────────────────────────────────────────────────────

/**
 * Before an asset is sold, split or moved on `date`: depreciation recorded through the month before
 * (that month itself is charged after the change), no month on or after it recorded with the asset,
 * and no change dated after it. Returns the depreciation recorded here (with any carried by a split).
 */
async function readyToTakeOff(tx: Prisma.TransactionClient, a: AssetRow, date: string): Promise<bigint> {
  const month = date.slice(0, 7);
  if (monthsBetween(monthOf(a.inServiceMonth), month) < 0) throw new PostingError("That's before it was placed in service.");
  const recordedRows = await tx.depreciationRunLine.findMany({ where: { assetId: a.id }, select: { amount: true } });
  const recorded = recordedRows.reduce((t, r) => t + r.amount, 0n) + a.carriedAccum;
  const t = { ...termsOf(a), disposedMonth: month };
  const due = scheduledThrough(t, addMonths(month, -1)) - recorded;
  if (due > 0n) throw new PostingError(`Record depreciation through ${monthLabel(addMonths(month, -1))} first (${due} cents still to record for this asset).`);
  const laterRun = await tx.depreciationRunLine.findFirst({ where: { assetId: a.id, run: { month: { gte: day(`${month}-01`) } } }, select: { id: true } });
  if (laterRun) throw new PostingError(`Depreciation for ${monthLabel(month)} or later already includes this asset: undo those months first, or use a later date.`);
  const laterChange = await tx.assetTransfer.findFirst({ where: { assetId: a.id, date: { gt: day(date) } }, select: { id: true } });
  const laterPart = await tx.fixedAsset.findFirst({ where: { splitFromId: a.id, disposedOn: { gt: day(date) } }, select: { id: true } });
  if (laterChange || laterPart) throw new PostingError("This asset was moved or partly sold after that date: use a later date.");
  return recorded;
}

async function checkAccount(tx: Prisma.TransactionClient, entityId: string, id: string | null, where: Prisma.LedgerAccountWhereInput) {
  return id ? tx.ledgerAccount.findFirst({ where: { id, entityId, archivedAt: null, ...where }, select: { id: true } }) : null;
}

/** Moves an asset to another shop: its cost and accumulated depreciation follow (entry kind ASSET_TRANSFER). */
export async function transferAsset(ctx: MemberContext, assetId: string, input: { date: string; toLocationId: string | null }, today: string) {
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } } });
    if (!a) throw new PostingError("That asset wasn't found.");
    await lockRuns(tx, ctx.organization.id, a.entityId);
    if (a.disposedOn) throw new PostingError("This asset is sold or scrapped.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || input.date > today) throw new PostingError("Give the date it moved (not in the future).");
    const to = input.toLocationId ? await tx.location.findFirst({ where: { id: input.toLocationId, entityId: a.entityId, archivedAt: null }, select: { id: true, name: true } }) : null;
    if (input.toLocationId && !to) throw new PostingError("That shop wasn't found.");
    const recorded = await readyToTakeOff(tx, a, input.date);
    const lines = transferLines({ cost: a.cost, accumulated: a.before + recorded, from: a.locationId, to: to?.id ?? null }, { asset: a.assetAccountId, accum: a.accumAccountId });
    if ("error" in lines) throw new PostingError(lines.error);
    const entry = await postEntry(tx, {
      organizationId: ctx.organization.id,
      entityId: a.entityId,
      date: day(input.date),
      memo: `Moved: ${a.name}${to ? ` to ${to.name}` : " to the whole company"}`,
      kind: "ASSET_TRANSFER",
      lines,
      actorId: ctx.user.id,
      externalRef: `asset-transfer:${a.id}:${input.date}:${Date.now().toString(36)}`,
    });
    const moved = await tx.assetTransfer.create({ data: { assetId: a.id, date: day(input.date), fromLocationId: a.locationId, toLocationId: to?.id ?? null, entryId: entry.id, createdById: ctx.user.id } });
    await tx.fixedAsset.update({ where: { id: a.id }, data: { locationId: to?.id ?? null } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "AssetTransfer", objectId: moved.id, after: { asset: a.id, date: input.date, from: a.locationId, to: to?.id ?? null, entry: entry.id } });
    return { entryNumber: entry.number };
  });
}

/** Undoes the newest move of an asset (no depreciation recorded with it since, not sold since). */
export async function undoTransfer(ctx: MemberContext, assetId: string, today: string) {
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } } });
    if (!a) throw new PostingError("That asset wasn't found.");
    await lockRuns(tx, ctx.organization.id, a.entityId);
    const last = await tx.assetTransfer.findFirst({ where: { assetId: a.id }, orderBy: [{ date: "desc" }, { createdAt: "desc" }], include: { entry: { select: { date: true } } } });
    if (!last) throw new PostingError("This asset hasn't been moved.");
    if (a.disposedOn) throw new PostingError("This asset was sold or scrapped after the move: undo that first.");
    const later = await tx.depreciationRunLine.findFirst({ where: { assetId: a.id, run: { month: { gte: day(`${monthOf(last.date)}-01`) } } }, select: { id: true } });
    if (later) throw new PostingError("Depreciation since the move is recorded at the new shop: undo those months first.");
    const part = await tx.fixedAsset.findFirst({ where: { splitFromId: a.id, disposedOn: { gte: last.date } }, select: { id: true } });
    if (part) throw new PostingError("Part of it was sold after the move: undo that sale first.");
    const date = dayText(last.entry.date) > today ? last.entry.date : day(today);
    const r = await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: last.entryId, date, actorId: ctx.user.id, allowDocument: true });
    await tx.assetTransfer.delete({ where: { id: last.id } });
    await tx.fixedAsset.update({ where: { id: a.id }, data: { locationId: last.fromLocationId } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "void", objectType: "AssetTransfer", objectId: last.id, after: { reversal: r.id } });
  });
}

/**
 * Sells part of an asset (a share of it, e.g. 2 of 8 freezers): the part becomes its own asset with
 * its share of cost, salvage and depreciation, and is sold; the rest carries on with the original.
 */
export async function disposePart(
  ctx: MemberContext,
  assetId: string,
  input: { date: string; shareBp: number; proceeds: bigint; bankAccountId: string | null; gainLossAccountId: string },
) {
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } } });
    if (!a) throw new PostingError("That asset wasn't found.");
    await lockRuns(tx, ctx.organization.id, a.entityId);
    if (a.disposedOn) throw new PostingError("This asset is already sold or scrapped.");
    if (!Number.isInteger(input.shareBp) || input.shareBp < 1 || input.shareBp > 9999) throw new PostingError("Give the share sold, more than 0% and less than 100%.");
    const recorded = await readyToTakeOff(tx, a, input.date);
    const { part, rest } = splitAsset(termsOf(a), recorded, input.shareBp);
    if (part.cost <= 0n || rest.cost <= 0n) throw new PostingError("That share is too small or too big for this asset's cost.");
    const bank = await checkAccount(tx, a.entityId, input.bankAccountId, { type: "ASSET" });
    const gainLoss = await checkAccount(tx, a.entityId, input.gainLossAccountId, { type: { in: ["INCOME", "EXPENSE"] } });
    if (!gainLoss) throw new PostingError("Choose the account for the gain or loss.");
    const pct = `${input.shareBp / 100}%`;
    const child = await tx.fixedAsset.create({
      data: {
        entityId: a.entityId,
        locationId: a.locationId,
        name: `${a.name} (${pct} sold)`.slice(0, 80),
        note: `Split from ${a.name} when ${pct} of it was ${input.proceeds > 0n ? "sold" : "scrapped"}.`,
        cost: part.cost,
        salvage: part.salvage,
        lifeMonths: a.lifeMonths,
        inServiceMonth: a.inServiceMonth,
        startMonth: a.startMonth,
        before: part.before,
        assetAccountId: a.assetAccountId,
        accumAccountId: a.accumAccountId,
        expenseAccountId: a.expenseAccountId,
        method: a.method,
        factorBp: a.factorBp,
        splitFromId: a.id,
        carriedAccum: part.carried,
      },
    });
    await tx.fixedAsset.update({ where: { id: a.id }, data: { cost: rest.cost, salvage: rest.salvage, before: rest.before, carriedAccum: a.carriedAccum + rest.carried } });
    const lines = disposalLines({ cost: part.cost, accumulated: part.before + part.carried, proceeds: input.proceeds, locationId: a.locationId }, { asset: a.assetAccountId, accum: a.accumAccountId, bank: bank?.id ?? null, gainLoss: gainLoss.id });
    if ("error" in lines) throw new PostingError(lines.error);
    const entry = await postEntry(tx, {
      organizationId: ctx.organization.id,
      entityId: a.entityId,
      date: day(input.date),
      memo: `${input.proceeds > 0n ? "Sold" : "Scrapped"} ${pct} of ${a.name}`,
      kind: "ASSET_DISPOSAL",
      lines,
      actorId: ctx.user.id,
      externalRef: `asset-disposal:${child.id}`,
    });
    await tx.fixedAsset.update({ where: { id: child.id }, data: { disposedOn: day(input.date), disposalProceeds: input.proceeds, disposalEntryId: entry.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "FixedAsset", objectId: a.id, after: { partSold: child.id, shareBp: input.shareBp, date: input.date, proceeds: input.proceeds.toString(), cost: rest.cost.toString(), entry: entry.id } });
    return { entryNumber: entry.number, partId: child.id };
  });
}

/**
 * Takes an asset off the books. Depreciation must be recorded through the month before (the
 * month itself gets none), so the accumulated depreciation is right.
 */
export async function disposeAsset(
  ctx: MemberContext,
  assetId: string,
  input: { date: string; proceeds: bigint; bankAccountId: string | null; gainLossAccountId: string },
) {
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } } });
    if (!a) throw new PostingError("That asset wasn't found.");
    await lockRuns(tx, ctx.organization.id, a.entityId);
    if (a.disposedOn) throw new PostingError("This asset is already sold or scrapped.");
    const month = input.date.slice(0, 7);
    if (monthsBetween(monthOf(a.inServiceMonth), month) < 0) throw new PostingError("It can't be sold before it was placed in service.");
    const recorded = await readyToTakeOff(tx, a, input.date);
    const check = async (id: string | null, where: Prisma.LedgerAccountWhereInput) => (id ? tx.ledgerAccount.findFirst({ where: { id, entityId: a.entityId, archivedAt: null, ...where }, select: { id: true } }) : null);
    const bank = await check(input.bankAccountId, { type: "ASSET" });
    const gainLoss = await check(input.gainLossAccountId, { type: { in: ["INCOME", "EXPENSE"] } });
    if (!gainLoss) throw new PostingError("Choose the account for the gain or loss.");
    const lines = disposalLines({ cost: a.cost, accumulated: a.before + recorded, proceeds: input.proceeds, locationId: a.locationId }, { asset: a.assetAccountId, accum: a.accumAccountId, bank: bank?.id ?? null, gainLoss: gainLoss.id });
    if ("error" in lines) throw new PostingError(lines.error);
    const entry = await postEntry(tx, {
      organizationId: ctx.organization.id,
      entityId: a.entityId,
      date: day(input.date),
      memo: `${input.proceeds > 0n ? "Sold" : "Scrapped"}: ${a.name}`,
      kind: "ASSET_DISPOSAL",
      lines,
      actorId: ctx.user.id,
      externalRef: `asset-disposal:${a.id}`,
    });
    await tx.fixedAsset.update({ where: { id: a.id }, data: { disposedOn: day(input.date), disposalProceeds: input.proceeds, disposalEntryId: entry.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "FixedAsset", objectId: a.id, after: { disposedOn: input.date, proceeds: input.proceeds.toString(), entry: entry.id } });
    return { entryNumber: entry.number };
  });
}

/** Puts a sold or scrapped asset back: reverses the disposal entry (dated today, or later). */
export async function undoDisposal(ctx: MemberContext, assetId: string, today: string) {
  return db.$transaction(async (tx) => {
    const a = await tx.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } }, include: { disposalEntry: { select: { date: true } } } });
    if (!a) throw new PostingError("That asset wasn't found.");
    await lockRuns(tx, ctx.organization.id, a.entityId);
    if (!a.disposedOn || !a.disposalEntryId || !a.disposalEntry) throw new PostingError("This asset isn't sold or scrapped.");
    const date = dayText(a.disposalEntry.date) > today ? a.disposalEntry.date : day(today);
    if (a.splitFromId) {
      // Part of an asset: the sale is undone and the part goes back into the asset it came from.
      const parent = await tx.fixedAsset.findFirst({ where: { id: a.splitFromId, entityId: a.entityId } });
      if (!parent) throw new PostingError("The asset this part came from wasn't found.");
      if (parent.disposedOn) throw new PostingError(`${parent.name} was sold or scrapped since: undo that first.`);
      const later = await tx.depreciationRunLine.findFirst({ where: { assetId: parent.id, run: { month: { gte: day(`${monthOf(a.disposedOn)}-01`) } } }, select: { id: true } });
      if (later) throw new PostingError(`Depreciation since the sale is recorded for ${parent.name}: undo those months first.`);
      const newer = await tx.fixedAsset.findFirst({ where: { splitFromId: parent.id, createdAt: { gt: a.createdAt } }, select: { id: true } });
      const moved = await tx.assetTransfer.findFirst({ where: { assetId: parent.id, date: { gte: a.disposedOn } }, select: { id: true } });
      if (newer || moved) throw new PostingError(`${parent.name} was moved or partly sold again since: undo that first.`);
      const r = await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: a.disposalEntryId, date, actorId: ctx.user.id, allowDocument: true });
      await tx.fixedAsset.update({ where: { id: parent.id }, data: { cost: parent.cost + a.cost, salvage: parent.salvage + a.salvage, before: parent.before + a.before, carriedAccum: parent.carriedAccum + a.carriedAccum } });
      await tx.fixedAsset.delete({ where: { id: a.id } });
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "reopen", objectType: "FixedAsset", objectId: parent.id, after: { partSaleUndone: a.id, reversed: r.id, cost: (parent.cost + a.cost).toString() } });
      return { done: true, assetId: parent.id };
    }
    const r = await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: a.disposalEntryId, date, actorId: ctx.user.id, allowDocument: true });
    await tx.fixedAsset.update({ where: { id: a.id }, data: { disposedOn: null, disposalProceeds: null, disposalEntryId: null } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "reopen", objectType: "FixedAsset", objectId: a.id, after: { reversed: r.id } });
    return { done: true, assetId: a.id };
  });
}

// ─── Tax depreciation (MACRS; never posted) ──────────────────────────────────

/** Saves an asset's tax depreciation settings (null stops tracking it). Allowed any time: nothing is in the books. */
export async function saveAssetTax(
  ctx: MemberContext,
  assetId: string,
  value: { cls: string; convention: string; section179: bigint; bonusBp: number } | null,
): Promise<{ error: string } | { id: string }> {
  const asset = await db.fixedAsset.findFirst({ where: { id: assetId, entity: { organizationId: ctx.organization.id } } });
  if (!asset) return { error: "That asset wasn't found." };
  const data = value
    ? { taxClass: value.cls, taxConvention: value.convention, taxSection179: value.section179, taxBonusBp: value.bonusBp }
    : { taxClass: null, taxConvention: "HALF_YEAR", taxSection179: 0n, taxBonusBp: 0 };
  await db.$transaction(async (tx) => {
    await tx.fixedAsset.update({ where: { id: asset.id }, data });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "FixedAssetTax",
      objectId: asset.id,
      before: { taxClass: asset.taxClass, taxConvention: asset.taxConvention, taxSection179: asset.taxSection179.toString(), taxBonusBp: asset.taxBonusBp },
      after: { ...data, taxSection179: data.taxSection179.toString() },
    });
  });
  return { id: asset.id };
}

/** Every tracked asset of a company with its MACRS inputs, for the yearly tax depreciation summary. */
export async function taxAssets(organizationId: string, entityId: string) {
  const rows = await db.fixedAsset.findMany({
    where: { entityId, entity: { organizationId }, taxClass: { not: null } },
    orderBy: [{ inServiceMonth: "asc" }, { name: "asc" }],
    select: { id: true, name: true, cost: true, inServiceMonth: true, disposedOn: true, taxClass: true, taxConvention: true, taxSection179: true, taxBonusBp: true },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    input: {
      cls: r.taxClass as TaxClass,
      convention: (r.taxConvention === "MID_QUARTER" ? "MID_QUARTER" : "HALF_YEAR") as TaxConvention,
      cost: r.cost,
      section179: r.taxSection179,
      bonusBp: r.taxBonusBp,
      inService: r.inServiceMonth.toISOString().slice(0, 7),
      disposedOn: r.disposedOn ? r.disposedOn.toISOString().slice(0, 10) : null,
    },
  }));
}
