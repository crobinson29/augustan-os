import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { PostingError, postEntry, reverseEntry } from "./post-entry";
import {
  dueDate,
  filingLines,
  filingMatches,
  nextToFile,
  periodContaining,
  periodsBetween,
  periodStatus,
  returnShare,
  shopPeriod,
  type DayTax,
  type Frequency,
  type Period,
  type RateChange,
  type ShopPeriod,
  type TaxBooked,
  type TaxSettingsInput,
} from "./sales-tax";

// The database side of sales tax (rules in sales-tax.ts). Every function checks the company,
// shops, accounts and entries belong to the signed-in organization.

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** Accounts and shops the Sales tax pages can choose from. */
export async function taxChoices(entityId: string) {
  const accounts = await db.ledgerAccount.findMany({
    where: { entityId, archivedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true },
  });
  const liabilities = accounts.filter((a) => a.type === "LIABILITY");
  return {
    liabilities,
    bank: accounts.filter((a) => a.type === "ASSET" && a.code >= "1000" && a.code <= "1099"),
    difference: accounts.filter((a) => a.type === "INCOME" || a.type === "EXPENSE"),
    defaultTax: (liabilities.find((a) => a.code === "2200") ?? liabilities.find((a) => /sales tax/i.test(a.name)))?.id ?? "",
  };
}

/** Net sales and tax collected per shop per day, from entries with a sales line (year-end closes left out). */
async function taxDays(entityId: string, taxAccountId: string, from: string, to: string): Promise<Map<string, Map<string, DayTax>>> {
  const rows = await db.$queryRaw<{ location_id: string | null; date: Date; net_sales: bigint; collected: bigint }[]>`
    SELECT jl.location_id, je.date,
      COALESCE(SUM(CASE WHEN la."group" IN ('REVENUE', 'CONTRA_REVENUE') THEN jl.credit - jl.debit ELSE 0 END), 0)::bigint AS net_sales,
      COALESCE(SUM(CASE WHEN jl.account_id = ${taxAccountId}::uuid THEN jl.credit - jl.debit ELSE 0 END), 0)::bigint AS collected
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    JOIN ledger_accounts la ON la.id = jl.account_id
    LEFT JOIN journal_entries r ON r.id = je.reverses_id
    WHERE je.entity_id = ${entityId}::uuid
      AND je.kind <> 'YEAR_END_CLOSE' AND (r.kind IS NULL OR r.kind <> 'YEAR_END_CLOSE')
      AND je.date >= ${day(from)} AND je.date <= ${day(to)}
      AND EXISTS (
        SELECT 1 FROM journal_lines s JOIN ledger_accounts sa ON sa.id = s.account_id
        WHERE s.entry_id = je.id AND sa."group" IN ('REVENUE', 'CONTRA_REVENUE')
      )
    GROUP BY jl.location_id, je.date`;
  const out = new Map<string, Map<string, DayTax>>();
  for (const r of rows) {
    if (r.net_sales === 0n && r.collected === 0n) continue;
    const key = r.location_id ?? "none";
    const days = out.get(key) ?? new Map<string, DayTax>();
    days.set(dayText(r.date), { netSales: r.net_sales, collected: r.collected });
    out.set(key, days);
  }
  return out;
}

type ReturnRow = { id: string; name: string; taxAccountId: string; rates: { locationId: string; fromDate: Date; rateMilli: number }[] };

/** The company's returns in page order (the first is its main return), with their shop rates. */
async function returnsOf(client: Prisma.TransactionClient | typeof db, entityId: string): Promise<ReturnRow[]> {
  return client.salesTaxSettings.findMany({
    where: { entityId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true, name: true, taxAccountId: true, rates: { select: { locationId: true, fromDate: true, rateMilli: true }, orderBy: { fromDate: "asc" } } },
  });
}

const rateMap = (r: ReturnRow) => {
  const m = new Map<string, RateChange[]>();
  for (const x of r.rates) m.set(x.locationId, [...(m.get(x.locationId) ?? []), { fromDate: dayText(x.fromDate), rateMilli: x.rateMilli }]);
  return m;
};

/** The returns using the same tax account as `mine`, in page order. */
const sharing = (all: readonly ReturnRow[], mine: ReturnRow) => all.filter((r) => r.taxAccountId === mine.taxAccountId);

/** One return's days: the tax account's days, its tax shared out when other returns use the same account. */
async function returnDays(entityId: string, all: readonly ReturnRow[], mine: ReturnRow, from: string, to: string) {
  const days = await taxDays(entityId, mine.taxAccountId, from, to);
  const group = sharing(all, mine);
  if (group.length <= 1) return days;
  return returnShare(
    days,
    group.map((r) => ({ id: r.id, rates: rateMap(r) })),
    group.findIndex((r) => r.id === mine.id),
  );
}

/** A return's tax collected in a period per shop ("none" = lines without a shop). */
async function collectedShares(entityId: string, all: readonly ReturnRow[], mine: ReturnRow, period: Period) {
  const days = await returnDays(entityId, all, mine, period.start, period.end);
  return [...days].map(([key, d]) => ({
    locationId: key === "none" ? null : key,
    amount: [...d.values()].reduce((t, x) => t + x.collected, 0n),
  }));
}

/** Entries that pay tax off the account (no sales line), not reversed and not already a return. */
async function taxPayments(entityId: string, taxAccountId: string, from: string, to: string): Promise<(TaxBooked & { number: number; memo: string })[]> {
  const entries = await db.journalEntry.findMany({
    where: {
      entityId,
      date: { gte: day(from), lte: day(to) },
      reversedBy: null,
      reversesId: null,
      kind: { not: "YEAR_END_CLOSE" },
      salesTaxFiling: null,
      salesTaxMatched: null,
      lines: { some: { accountId: taxAccountId, debit: { gt: 0n } }, none: { account: { group: { in: ["REVENUE", "CONTRA_REVENUE"] } } } },
    },
    select: { id: true, number: true, date: true, memo: true, lines: { where: { accountId: taxAccountId }, select: { debit: true, credit: true } } },
    orderBy: { date: "asc" },
  });
  return entries.map((e) => ({
    id: e.id,
    number: e.number,
    memo: e.memo,
    date: dayText(e.date),
    taxDebit: e.lines.reduce((t, l) => t + l.debit - l.credit, 0n),
  }));
}

/** The tax account's balance in the books on a day (credit = owed). */
async function owedInBooks(entityId: string, accountId: string, date: string): Promise<bigint> {
  const sum = await db.journalLine.aggregate({
    where: { accountId, entry: { entityId, date: { lte: day(date) } } },
    _sum: { debit: true, credit: true },
  });
  return (sum._sum.credit ?? 0n) - (sum._sum.debit ?? 0n);
}

export type PeriodRow = {
  period: Period;
  shops: { id: string; name: string; figures: ShopPeriod }[];
  /** Tax on lines without a shop (e.g. an invoice with tax). */
  unassigned: bigint;
  netSales: bigint;
  collected: bigint;
  expected: bigint | null;
  status: ReturnType<typeof periodStatus>;
  filing: { id: string; paid: bigint; paidOn: string; entryId: string | null; entryNumber: number | null; matchedEntryId: string | null; matchedNumber: number | null; collected: bigint } | null;
};

/** Everything the Sales tax page shows for one return of a company (the first one when none is chosen). */
export async function loadSalesTax(organizationId: string, entityId: string, today: string, returnId?: string | null) {
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId },
    select: {
      id: true,
      name: true,
      currency: true,
      salesTaxSettings: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: { taxAccount: { select: { id: true, code: true, name: true } }, rates: { orderBy: { fromDate: "asc" } } },
      },
      locations: { orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, code: true, archivedAt: true } },
    },
  });
  if (!entity) return null;
  const returns = entity.salesTaxSettings.map((r) => ({ id: r.id, name: r.name, taxAccountId: r.taxAccountId, rates: r.rates }));
  const settings = entity.salesTaxSettings.find((r) => r.id === returnId) ?? entity.salesTaxSettings[0] ?? null;
  const returnList = returns.map((r) => ({ id: r.id, name: r.name }));
  if (!settings) {
    return { entity, settings: null, returns: returnList, sharedWith: [] as string[], rates: new Map<string, RateChange[]>(), rateRows: [], periods: [] as PeriodRow[], next: null, matches: [], owed: 0n, unfiled: 0n, filedCount: 0 };
  }
  const mine = returns.find((r) => r.id === settings.id)!;
  const rates = rateMap(mine);
  const shopName = new Map(entity.locations.map((l) => [l.id, l.name]));
  const rateRows = settings.rates.map((r) => ({ ...r, shop: shopName.get(r.locationId) ?? "" }));
  const sharedWith = sharing(returns, mine).filter((r) => r.id !== mine.id).map((r) => r.name);

  const frequency = settings.frequency as Frequency;
  const start = dayText(settings.startDate);
  const periods = start <= today ? periodsBetween(frequency, start, today, 24) : [];
  const filings = await db.salesTaxFiling.findMany({
    where: { entityId, settingsId: settings.id },
    include: { entry: { select: { id: true, number: true } }, matchedEntry: { select: { id: true, number: true } } },
  });
  const filed = new Map(filings.map((f) => [dayText(f.periodStart), f]));
  const days = periods.length ? await returnDays(entityId, returns, mine, periods.at(-1)!.start, periods[0].end) : new Map<string, Map<string, DayTax>>();
  const rows: PeriodRow[] = periods.map((period) => {
    const shops = entity.locations
      .map((l) => ({ id: l.id, name: l.name, archived: Boolean(l.archivedAt), figures: shopPeriod(days.get(l.id) ?? new Map(), rates.get(l.id) ?? [], period) }))
      .filter((s) => !s.archived || s.figures.check !== "no-sales")
      .map(({ id, name, figures }) => ({ id, name, figures }));
    const unassigned = [...(days.get("none")?.entries() ?? [])].filter(([d]) => d >= period.start && d <= period.end).reduce((t, [, x]) => t + x.collected, 0n);
    const expectedParts = shops.map((s) => s.figures.expected);
    const f = filed.get(period.start);
    return {
      period,
      shops,
      unassigned,
      netSales: shops.reduce((t, s) => t + s.figures.netSales, 0n),
      collected: shops.reduce((t, s) => t + s.figures.collected, 0n) + unassigned,
      expected: expectedParts.some((e) => e === null) ? null : expectedParts.reduce<bigint>((t, e) => t + e!, 0n),
      status: periodStatus(period, Boolean(f), today, settings.dueDay),
      filing: f
        ? {
            id: f.id,
            paid: f.paid,
            paidOn: dayText(f.paidOn),
            collected: f.collected,
            entryId: f.entry?.id ?? null,
            entryNumber: f.entry?.number ?? null,
            matchedEntryId: f.matchedEntry?.id ?? null,
            matchedNumber: f.matchedEntry?.number ?? null,
          }
        : null,
    };
  });
  const next = nextToFile(periods, new Set(filed.keys()), today);
  const nextRow = next ? rows.find((r) => r.period.start === next.start)! : null;
  const due = next ? dueDate(next.end, settings.dueDay) : null;
  const candidates = next && due ? await taxPayments(entityId, settings.taxAccountId, next.end, today) : [];
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const matches = next && due && nextRow ? filingMatches(next, due, nextRow.collected, candidates).map((m) => ({ ...m, number: byId.get(m.id)!.number, memo: byId.get(m.id)!.memo })) : [];
  return {
    entity,
    settings: { ...settings, frequency, start },
    returns: returnList,
    sharedWith,
    rates,
    rateRows,
    periods: rows,
    next: nextRow,
    matches,
    owed: await owedInBooks(entityId, settings.taxAccountId, today),
    unfiled: rows.filter((r) => !r.filing).reduce((t, r) => t + r.collected, 0n),
    filedCount: filings.length,
  };
}

export type SalesTaxPage = NonNullable<Awaited<ReturnType<typeof loadSalesTax>>>;

// ─── Settings and rates ──────────────────────────────────────────────────────

/** A return of a company in the organization, with how many returns are filed on it. */
async function returnFor(organizationId: string, entityId: string, returnId: string) {
  return db.salesTaxSettings.findFirst({
    where: { id: returnId, entityId, entity: { organizationId } },
    include: { _count: { select: { filings: true } } },
  });
}

/**
 * Saves how a return is filed (`returnId` null adds a new return to the company). Once a return is
 * filed, its frequency, start and account stay as they are.
 */
export async function saveTaxSettings(
  ctx: MemberContext,
  entityId: string,
  returnId: string | null,
  input: TaxSettingsInput & { name: string },
): Promise<{ error: string } | { done: true; id: string }> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { id: true } });
  if (!entity) return { error: "That company wasn't found." };
  const before = returnId ? await returnFor(ctx.organization.id, entityId, returnId) : null;
  if (returnId && !before) return { error: "That return wasn't found." };
  const account = await db.ledgerAccount.findFirst({ where: { id: input.taxAccountId, entityId, type: "LIABILITY", archivedAt: null }, select: { id: true } });
  if (!account) return { error: "Choose a liability account of this company for sales tax." };
  const sameName = await db.salesTaxSettings.findFirst({ where: { entityId, name: { equals: input.name, mode: "insensitive" }, ...(before ? { id: { not: before.id } } : {}) }, select: { id: true } });
  if (sameName) return { error: `This company already has a return called "${input.name}".` };
  if (before && before._count.filings > 0) {
    const changed = before.frequency !== input.frequency || before.taxAccountId !== input.taxAccountId || dayText(before.startDate) !== input.startDate;
    if (changed) return { error: "Returns are already filed: only the name and due day can change. Undo the filings first to change the rest." };
  }
  const data = { name: input.name, frequency: input.frequency, dueDay: input.dueDay, startDate: day(input.startDate), taxAccountId: input.taxAccountId };
  const saved = await db.$transaction(async (tx) => {
    const last = before ? null : await tx.salesTaxSettings.findFirst({ where: { entityId }, orderBy: { position: "desc" }, select: { position: true } });
    const row = before
      ? await tx.salesTaxSettings.update({ where: { id: before.id }, data })
      : await tx.salesTaxSettings.create({ data: { entityId, position: last ? last.position + 1 : 0, ...data } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: before ? "update" : "create",
      objectType: "SalesTaxSettings",
      objectId: row.id,
      before: before ? { name: before.name, frequency: before.frequency, dueDay: before.dueDay, startDate: dayText(before.startDate), taxAccountId: before.taxAccountId } : undefined,
      after: { ...input },
    });
    return row;
  });
  return { done: true, id: saved.id };
}

/** Deletes a return nothing was filed on (its rates go with it). */
export async function deleteReturn(ctx: MemberContext, entityId: string, returnId: string): Promise<{ error: string } | { done: true; name: string }> {
  const found = await returnFor(ctx.organization.id, entityId, returnId);
  if (!found) return { error: "That return wasn't found." };
  if (found._count.filings > 0) return { error: "Returns are filed on it: undo them first, or keep it." };
  await db.$transaction(async (tx) => {
    await tx.salesTaxSettings.delete({ where: { id: found.id } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "delete",
      objectType: "SalesTaxSettings",
      objectId: found.id,
      before: { name: found.name, frequency: found.frequency, dueDay: found.dueDay, startDate: dayText(found.startDate), taxAccountId: found.taxAccountId },
    });
  });
  return { done: true, name: found.name };
}

/** Adds a shop's rate for a return from a date on. */
export async function addShopRate(ctx: MemberContext, returnId: string, locationId: string, change: RateChange): Promise<{ error: string } | { done: true }> {
  const ret = await db.salesTaxSettings.findFirst({ where: { id: returnId, entity: { organizationId: ctx.organization.id } }, select: { id: true, entityId: true, name: true } });
  if (!ret) return { error: "That return wasn't found." };
  const shop = await db.location.findFirst({ where: { id: locationId, entityId: ret.entityId }, select: { id: true, name: true } });
  if (!shop) return { error: "That shop wasn't found." };
  const taken = await db.shopTaxRate.findFirst({ where: { locationId, settingsId: ret.id, fromDate: day(change.fromDate) }, select: { id: true } });
  if (taken) return { error: `${shop.name} already has a ${ret.name} rate starting ${change.fromDate}: remove it first.` };
  await db.$transaction(async (tx) => {
    const rate = await tx.shopTaxRate.create({ data: { locationId, settingsId: ret.id, fromDate: day(change.fromDate), rateMilli: change.rateMilli, createdById: ctx.user.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "ShopTaxRate", objectId: rate.id, after: { shop: shop.id, return: ret.id, ...change } });
  });
  return { done: true };
}

export async function removeShopRate(ctx: MemberContext, rateId: string): Promise<{ error: string } | { done: true }> {
  const rate = await db.shopTaxRate.findFirst({ where: { id: rateId, location: { entity: { organizationId: ctx.organization.id } }, settings: { entity: { organizationId: ctx.organization.id } } } });
  if (!rate) return { error: "That rate wasn't found." };
  await db.$transaction(async (tx) => {
    await tx.shopTaxRate.delete({ where: { id: rate.id } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "delete",
      objectType: "ShopTaxRate",
      objectId: rate.id,
      before: { shop: rate.locationId, return: rate.settingsId, fromDate: dayText(rate.fromDate), rateMilli: rate.rateMilli },
    });
  });
  return { done: true };
}

// ─── Filing ──────────────────────────────────────────────────────────────────

/** Locks one return and checks `periodStart` is its next period to file. */
async function nextFor(tx: Prisma.TransactionClient, organizationId: string, entityId: string, returnId: string, periodStart: string, today: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sales-tax:${returnId}`}))`;
  const settings = await tx.salesTaxSettings.findFirst({ where: { id: returnId, entityId, entity: { organizationId } } });
  if (!settings) throw new PostingError("Set up this sales tax return first.");
  const all = await returnsOf(tx, entityId);
  const mine = all.find((r) => r.id === settings.id)!;
  const frequency = settings.frequency as Frequency;
  const filings = await tx.salesTaxFiling.findMany({ where: { settingsId: settings.id }, select: { periodStart: true } });
  const periods = periodsBetween(frequency, dayText(settings.startDate), today, 1000);
  const next = nextToFile(periods, new Set(filings.map((f) => dayText(f.periodStart))), today);
  if (!next) throw new PostingError("Every finished period is already filed.");
  if (next.start !== periodStart) throw new PostingError(`Returns are filed in order: the next one is ${next.label}. Reload the page.`);
  return { settings, all, mine, period: periodContaining(frequency, periodStart) };
}

/** Files the next return and records its payment here (none when nothing was collected or paid). */
export async function recordFiling(
  ctx: MemberContext,
  entityId: string,
  returnId: string,
  periodStart: string,
  input: { paid: bigint; paidOn: string; bankAccountId: string; differenceAccountId: string | null },
  today: string,
) {
  return db.$transaction(async (tx) => {
    const { settings, all, mine, period } = await nextFor(tx, ctx.organization.id, entityId, returnId, periodStart, today);
    if (input.paidOn <= period.end) throw new PostingError(`The payment date must be after the period ends (${period.end}).`);
    const shares = await collectedShares(entityId, all, mine, period);
    const collected = shares.reduce((t, s) => t + s.amount, 0n);
    const checkAccount = async (id: string | null, where: Prisma.LedgerAccountWhereInput) =>
      id ? tx.ledgerAccount.findFirst({ where: { id, entityId, archivedAt: null, ...where }, select: { id: true } }) : null;
    const bank = input.paid > 0n ? await checkAccount(input.bankAccountId, { type: "ASSET" }) : null;
    if (input.paid > 0n && !bank) throw new PostingError("Choose the bank account the payment came from.");
    const difference = input.differenceAccountId ? await checkAccount(input.differenceAccountId, { type: { in: ["INCOME", "EXPENSE"] } }) : null;
    if (input.differenceAccountId && !difference) throw new PostingError("Choose an income or expense account for the difference.");
    const lines = filingLines({ tax: settings.taxAccountId, bank: bank?.id ?? "", difference: difference?.id ?? null }, shares, input.paid);
    if ("error" in lines) throw new PostingError(lines.error);
    const entry = lines.length
      ? await postEntry(tx, {
          organizationId: ctx.organization.id,
          entityId,
          date: day(input.paidOn),
          memo: all.length > 1 ? `${settings.name}, ${period.label}` : `Sales tax, ${period.label}`,
          kind: "SALES_TAX_PAYMENT",
          lines,
          actorId: ctx.user.id,
          externalRef: `sales-tax:${entityId}:${settings.id}:${period.start}`,
        })
      : null;
    const filing = await tx.salesTaxFiling.create({
      data: { entityId, settingsId: settings.id, periodStart: day(period.start), periodEnd: day(period.end), collected, paid: input.paid, paidOn: day(input.paidOn), entryId: entry?.id ?? null, createdById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "SalesTaxFiling",
      objectId: filing.id,
      after: { return: settings.id, period: period.start, collected: collected.toString(), paid: input.paid.toString(), entry: entry?.id ?? null },
    });
    return { label: period.label, entryNumber: entry?.number ?? null };
  });
}

/** Files the next return as paid by an entry already in the books (e.g. from the bank import). */
export async function matchFiling(ctx: MemberContext, entityId: string, returnId: string, periodStart: string, entryId: string, today: string) {
  return db.$transaction(async (tx) => {
    const { settings, all, mine, period } = await nextFor(tx, ctx.organization.id, entityId, returnId, periodStart, today);
    const entry = await tx.journalEntry.findFirst({
      where: {
        id: entryId,
        entityId,
        date: { gt: day(period.end) },
        reversedBy: null,
        reversesId: null,
        salesTaxFiling: null,
        salesTaxMatched: null,
        lines: { some: { accountId: settings.taxAccountId, debit: { gt: 0n } }, none: { account: { group: { in: ["REVENUE", "CONTRA_REVENUE"] } } } },
      },
      select: { id: true, number: true, date: true, lines: { where: { accountId: settings.taxAccountId }, select: { debit: true, credit: true } } },
    });
    if (!entry) throw new PostingError("That transaction can't be this return's payment (it doesn't pay off the sales tax account after the period, was reversed, or is already a return).");
    const collected = (await collectedShares(entityId, all, mine, period)).reduce((t, s) => t + s.amount, 0n);
    const paid = entry.lines.reduce((t, l) => t + l.debit - l.credit, 0n);
    const filing = await tx.salesTaxFiling.create({
      data: { entityId, settingsId: settings.id, periodStart: day(period.start), periodEnd: day(period.end), collected, paid, paidOn: entry.date, matchedEntryId: entry.id, createdById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "SalesTaxFiling",
      objectId: filing.id,
      after: { return: settings.id, period: period.start, collected: collected.toString(), paid: paid.toString(), matched: entry.id },
    });
    return { label: period.label, entryNumber: entry.number };
  });
}

/** Undoes a return's newest filing: reverses its own entry (dated today, or the entry's date if later), unlinks a matched one. */
export async function undoFiling(ctx: MemberContext, entityId: string, returnId: string, today: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sales-tax:${returnId}`}))`;
    const last = await tx.salesTaxFiling.findFirst({
      where: { entityId, settingsId: returnId, entity: { organizationId: ctx.organization.id } },
      orderBy: { periodStart: "desc" },
      include: { entry: { select: { date: true } } },
    });
    if (!last) throw new PostingError("No return is filed yet.");
    await tx.salesTaxFiling.delete({ where: { id: last.id } });
    let reversed: string | null = null;
    if (last.entryId && last.entry) {
      const date = dayText(last.entry.date) > today ? last.entry.date : day(today);
      reversed = (await reverseEntry(tx, { organizationId: ctx.organization.id, entryId: last.entryId, date, actorId: ctx.user.id, allowDocument: true })).id;
    }
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "reopen",
      objectType: "SalesTaxFiling",
      objectId: last.id,
      before: { return: last.settingsId, period: dayText(last.periodStart), paid: last.paid.toString() },
      after: { reversed, unlinked: last.matchedEntryId },
    });
    return { period: dayText(last.periodStart) };
  });
}

/** Rows for the CSV of one period: each shop's net sales, rate, expected and collected tax. */
export async function salesTaxCsvRows(organizationId: string, entityId: string, returnId: string | null, periodStart: string, today: string) {
  const page = await loadSalesTax(organizationId, entityId, today, returnId);
  const row = page?.periods.find((r) => r.period.start === periodStart);
  if (!page || !row || (returnId && page.settings?.id !== returnId)) return null;
  return { page, row };
}

/** Every return of a company, each loaded like the page (empty when sales tax isn't set up). */
export async function loadSalesTaxReturns(organizationId: string, entityId: string, today: string) {
  const first = await loadSalesTax(organizationId, entityId, today);
  if (!first?.settings) return [];
  const rest = await Promise.all(first.returns.slice(1).map((r) => loadSalesTax(organizationId, entityId, today, r.id)));
  return [first, ...rest].filter((p): p is SalesTaxPage & { settings: NonNullable<SalesTaxPage["settings"]> } => Boolean(p?.settings));
}
