/**
 * Loading what the reports need from the database. Everything is scoped to one
 * organization; a report covers one company, or all of them combined ("all").
 */
import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { parseEntryDate } from "./journal";
import { notClosingEntry } from "./year-end";
import type { AccountTotal, CashLine } from "./reports";
import type { AccountGroup } from "@/generated/prisma/enums";

export type ReportScope = {
  /** "all" or one company's id, as used in links. */
  key: string;
  label: string;
  entityIds: string[];
  currency: string;
  /** Present when one company is chosen: its shops, for per-shop columns. */
  locations: { id: string; name: string; code: string | null }[] | null;
  entities: { id: string; name: string; currency: string }[];
  /** Set when "all" was asked for but the companies use different currencies. */
  problem?: string;
};

export async function loadScope(organizationId: string, requested: string): Promise<ReportScope | null> {
  const entities = await db.entity.findMany({
    where: { organizationId, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      locations: {
        where: { archivedAt: null },
        orderBy: [{ code: "asc" }, { name: "asc" }],
        select: { id: true, name: true, code: true },
      },
    },
  });
  if (entities.length === 0) return null;
  const list = entities.map((e) => ({ id: e.id, name: e.legalName ?? e.name, currency: e.currency }));

  if (requested === "all" && entities.length > 1) {
    const currencies = new Set(entities.map((e) => e.currency));
    if (currencies.size > 1) {
      const first = entities[0];
      return {
        key: first.id,
        label: first.legalName ?? first.name,
        entityIds: [first.id],
        currency: first.currency,
        locations: first.locations,
        entities: list,
        problem: "Combining companies with different currencies isn't supported yet. Showing one company.",
      };
    }
    return {
      key: "all",
      label: "All companies combined",
      entityIds: entities.map((e) => e.id),
      currency: entities[0].currency,
      locations: null,
      entities: list,
    };
  }
  const entity = entities.find((e) => e.id === requested) ?? entities[0];
  return {
    key: entity.id,
    label: entity.legalName ?? entity.name,
    entityIds: [entity.id],
    currency: entity.currency,
    locations: entity.locations,
    entities: list,
  };
}

/** Reads ?from=&to= (or falls back), making sure from ≤ to. */
export function readPeriod(from: string, to: string, fallback: { from: string; to: string }) {
  const f = parseEntryDate(from) ? from : fallback.from;
  const t = parseEntryDate(to) ? to : fallback.to;
  return f <= t ? { from: f, to: t } : { from: t, to: f };
}

const nextDay = (date: string) => new Date(parseEntryDate(date)!.getTime() + 86_400_000);

/**
 * Debit and credit totals per account (by code) and per column.
 * columns: "location" = one column per shop; "entity" = one per company; "none" = one total.
 */
export async function accountTotals(input: {
  scope: ReportScope;
  from: string | null;
  to: string;
  columns: "location" | "entity" | "none";
  incomeAndExpenseOnly?: boolean;
  locationId?: string | null;
}): Promise<AccountTotal[]> {
  const where: Prisma.JournalLineWhereInput = {
    entry: {
      entityId: { in: input.scope.entityIds },
      date: { ...(input.from ? { gte: parseEntryDate(input.from)! } : {}), lt: nextDay(input.to) },
      // Profit & loss figures leave year-end closes out; the balance sheet keeps them.
      ...(input.incomeAndExpenseOnly ? notClosingEntry : {}),
    },
    ...(input.incomeAndExpenseOnly ? { account: { type: { in: ["INCOME", "EXPENSE"] } } } : {}),
    ...(input.locationId !== undefined ? { locationId: input.locationId } : {}),
  };
  const [sums, accounts] = await Promise.all([
    db.journalLine.groupBy({
      by: ["accountId", "locationId"],
      where,
      _sum: { debit: true, credit: true },
    }),
    db.ledgerAccount.findMany({
      where: { entityId: { in: input.scope.entityIds } },
      select: { id: true, entityId: true, code: true, name: true, type: true, group: true },
    }),
  ]);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return sums.flatMap((s) => {
    const account = byId.get(s.accountId);
    if (!account) return [];
    const column =
      input.columns === "location" ? s.locationId : input.columns === "entity" ? account.entityId : null;
    return [
      {
        code: account.code,
        name: account.name,
        type: account.type,
        group: account.group,
        column,
        debit: s._sum.debit ?? 0n,
        credit: s._sum.credit ?? 0n,
      },
    ];
  });
}

/** Every entry in the period that touches a cash account, with all its lines. */
export async function cashEntries(scope: ReportScope, from: string, to: string) {
  const entries = await db.journalEntry.findMany({
    where: {
      entityId: { in: scope.entityIds },
      date: { gte: parseEntryDate(from)!, lt: nextDay(to) },
      lines: { some: { account: { type: "ASSET", code: { startsWith: "10" } } } },
    },
    select: {
      lines: {
        select: {
          debit: true,
          credit: true,
          locationId: true,
          account: { select: { code: true, name: true, type: true, group: true } },
        },
      },
    },
  });
  return entries.map((e) =>
    e.lines.map(
      (l): CashLine & { group: AccountGroup } => ({
        code: l.account.code,
        name: l.account.name,
        type: l.account.type,
        group: l.account.group,
        debit: l.debit,
        credit: l.credit,
        locationId: l.locationId,
      }),
    ),
  );
}

/**
 * Income and expense totals per account for each of the last `months` months up to `to`
 * (oldest first), in one query: one total per account, or per account and shop with
 * `columns: "location"`. Give a month's
 * totals to costBreakdown() or profitAndLoss() to get any figure month by month.
 * Year-end closes are left out, as in every profit & loss figure.
 */
export async function monthlyAccountTotals(
  scope: ReportScope,
  to: string,
  months: number,
  columns: "location" | "none" = "none",
): Promise<{ month: string; totals: AccountTotal[] }[]> {
  const end = parseEntryDate(to)!;
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (months - 1), 1));
  const rows = await db.$queryRaw<
    { month: Date; loc: string | null; code: string; name: string; type: AccountTotal["type"]; grp: AccountGroup; debit: bigint; credit: bigint }[]
  >`
    SELECT date_trunc('month', e.date)::date AS month, l.location_id::text AS loc, a.code, MIN(a.name) AS name, a.type::text AS type,
           a."group"::text AS grp,
           COALESCE(SUM(l.debit), 0)::bigint AS debit, COALESCE(SUM(l.credit), 0)::bigint AS credit
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id
    JOIN ledger_accounts a ON a.id = l.account_id
    LEFT JOIN journal_entries r ON r.id = e.reverses_id
    WHERE e.kind <> 'YEAR_END_CLOSE' AND (r.kind IS NULL OR r.kind <> 'YEAR_END_CLOSE')
      AND e.entity_id = ANY(${scope.entityIds}::uuid[])
      AND a.type IN ('INCOME', 'EXPENSE')
      AND e.date >= ${start} AND e.date < ${nextDay(to)}
    GROUP BY 1, l.location_id, a.code, a.type, a."group"`;
  return Array.from({ length: months }, (_, i) => {
    const month = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7);
    // One row per account (and shop, when asked for).
    const merged = new Map<string, AccountTotal>();
    for (const r of rows) {
      if (r.month.toISOString().slice(0, 7) !== month) continue;
      const column = columns === "location" ? r.loc : null;
      const key = `${r.code}|${column}`;
      const had = merged.get(key);
      if (had) merged.set(key, { ...had, debit: had.debit + r.debit, credit: had.credit + r.credit });
      else merged.set(key, { code: r.code, name: r.name, type: r.type, group: r.grp, column, debit: r.debit, credit: r.credit });
    }
    return { month, totals: [...merged.values()] };
  });
}

export type MonthTotals = { month: string; netSales: bigint; expenses: bigint; profit: bigint };

/** Net sales, all costs and net profit per month, for the last `months` months up to `to`. */
export async function monthlyTotals(scope: ReportScope, to: string, months: number): Promise<MonthTotals[]> {
  const end = parseEntryDate(to)!;
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - (months - 1), 1));
  const rows = await db.$queryRaw<{ month: Date; type: string; grp: string; debit: bigint; credit: bigint }[]>`
    SELECT date_trunc('month', e.date)::date AS month, a.type::text AS type, a."group"::text AS grp,
           COALESCE(SUM(l.debit), 0)::bigint AS debit, COALESCE(SUM(l.credit), 0)::bigint AS credit
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id
    JOIN ledger_accounts a ON a.id = l.account_id
    LEFT JOIN journal_entries r ON r.id = e.reverses_id
    WHERE e.kind <> 'YEAR_END_CLOSE' AND (r.kind IS NULL OR r.kind <> 'YEAR_END_CLOSE')
      AND e.entity_id = ANY(${scope.entityIds}::uuid[])
      AND a.type IN ('INCOME', 'EXPENSE')
      AND e.date >= ${start} AND e.date < ${nextDay(to)}
    GROUP BY 1, 2, 3`;
  const result: MonthTotals[] = [];
  for (let i = 0; i < months; i++) {
    const m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7);
    let netSales = 0n;
    let income = 0n;
    let expenses = 0n;
    for (const r of rows) {
      if (r.month.toISOString().slice(0, 7) !== m) continue;
      if (r.type === "INCOME") income += r.credit - r.debit;
      if (r.type === "EXPENSE") expenses += r.debit - r.credit;
      if (r.grp === "REVENUE" || r.grp === "CONTRA_REVENUE") netSales += r.credit - r.debit;
    }
    result.push({ month: m, netSales, expenses, profit: income - expenses });
  }
  return result;
}

/** Total balance of the cash accounts (1000–1099) at the end of a day. */
/**
 * The day the books start for the scope (YYYY-MM-DD): the first entry date, or for several
 * companies the latest of their first dates, so every company is covered from then on.
 * Null when a company has no entries yet.
 */
export async function booksStartDate(scope: ReportScope): Promise<string | null> {
  const firsts = await db.journalEntry.groupBy({
    by: ["entityId"],
    where: { entityId: { in: scope.entityIds } },
    _min: { date: true },
  });
  const dates = firsts.map((f) => f._min.date).filter((d): d is Date => d !== null);
  if (dates.length < scope.entityIds.length) return null;
  return new Date(Math.max(...dates.map((d) => d.getTime()))).toISOString().slice(0, 10);
}

export async function cashOnDate(scope: ReportScope, to: string): Promise<bigint> {
  const sum = await db.journalLine.aggregate({
    where: {
      entry: { entityId: { in: scope.entityIds }, date: { lt: nextDay(to) } },
      account: { type: "ASSET", code: { gte: "1000", lte: "1099" } },
    },
    _sum: { debit: true, credit: true },
  });
  return (sum._sum.debit ?? 0n) - (sum._sum.credit ?? 0n);
}
