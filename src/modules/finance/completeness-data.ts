// Database side of the data completeness check (rules in ./completeness.ts). Read only.
import "server-only";
import { db } from "@/lib/db";
import { checkCompleteness, type Completeness } from "./completeness";
import { accountTotals, type ReportScope } from "./report-data";
import { profitAndLoss } from "./reports";
import { refDays } from "./toast-summary";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const text = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
const monthEnd = (s: string) => text(new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 0)));

/** What looks missing from the books between `from` and `to` (inclusive) for the scope's shops. */
export async function loadCompleteness(scope: ReportScope, from: string, to: string, today: Date = new Date()): Promise<Completeness> {
  const ids = scope.entityIds;
  const several = ids.length > 1;
  const [locations, closedDays, firstSales, saleDays, summaries, payroll, expenses, bank, totals] = await Promise.all([
    db.location.findMany({
      where: { entityId: { in: ids }, archivedAt: null },
      orderBy: [{ code: "asc" }, { name: "asc" }],
      select: { id: true, name: true, closedWeekdays: true, entity: { select: { name: true } } },
    }),
    // Days a shop was closed (Settings → Closed days): no sales expected.
    db.shopClosedDay.findMany({
      where: { location: { entityId: { in: ids } }, date: { gte: day(from), lte: day(to) } },
      select: { locationId: true, date: true },
    }),
    // Each shop's first sale ever: days before a shop opened aren't missing.
    db.$queryRaw<{ location_id: string; first: Date }[]>`
      SELECT jl.location_id, MIN(je.date) AS first
      FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id
      JOIN ledger_accounts la ON la.id = jl.account_id
      WHERE je.entity_id = ANY(${ids}::uuid[]) AND je.kind <> 'YEAR_END_CLOSE'
        AND la."group" IN ('REVENUE', 'CONTRA_REVENUE') AND jl.location_id IS NOT NULL
      GROUP BY jl.location_id`,
    db.$queryRaw<{ location_id: string; date: Date }[]>`
      SELECT DISTINCT jl.location_id, je.date
      FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id
      JOIN ledger_accounts la ON la.id = jl.account_id
      WHERE je.entity_id = ANY(${ids}::uuid[]) AND je.kind <> 'YEAR_END_CLOSE'
        AND la."group" IN ('REVENUE', 'CONTRA_REVENUE') AND jl.location_id IS NOT NULL
        AND je.date BETWEEN ${day(from)} AND ${day(to)}`,
    // Monthly and weekly POS summaries are dated on their last day but cover a range.
    db.journalEntry.findMany({
      where: {
        entityId: { in: ids },
        reversedBy: null,
        date: { gte: day(from) },
        OR: [{ externalRef: { startsWith: "toast-month:" } }, { externalRef: { startsWith: "toast-sum:" } }],
      },
      select: { externalRef: true },
    }),
    monthlyShopLines(ids, from, to, "labor"),
    monthlyShopLines(ids, from, to, "costs"),
    db.$queryRaw<{ month: string }[]>`
      SELECT DISTINCT to_char(date, 'YYYY-MM') AS month
      FROM journal_entries
      WHERE entity_id = ANY(${ids}::uuid[]) AND source = 'BANK_IMPORT'
        AND date BETWEEN ${day(monthStart(from))} AND ${day(monthEnd(to))}`,
    accountTotals({ scope, from, to, columns: several ? "entity" : "location", incomeAndExpenseOnly: true }),
  ]);

  const salesDays = new Map<string, Set<string>>();
  const add = (shop: string, d: string) => {
    const set = salesDays.get(shop) ?? new Set<string>();
    set.add(d);
    salesDays.set(shop, set);
  };
  for (const r of saleDays) add(r.location_id, text(r.date));
  for (const s of summaries) {
    const range = refDays(s.externalRef!);
    if (!range) continue;
    for (let d = range.from > from ? range.from : from; d <= range.to && d <= to; d = text(new Date(day(d).getTime() + 86_400_000))) add(range.shop, d);
  }

  const first = new Map(firstSales.map((r) => [r.location_id, text(r.first)]));
  const name = (l: (typeof locations)[number]) => (several ? `${l.entity.name} ${l.name}` : l.name);
  const pl = profitAndLoss(totals);
  const columnName = new Map<string, string>(several ? scope.entities.map((e) => [e.id, e.name]) : locations.map((l) => [l.id, l.name]));

  return checkCompleteness({
    from,
    to,
    today: text(today),
    shops: locations.map((l) => ({
      id: l.id,
      name: name(l),
      firstSale: first.get(l.id) ?? null,
      closedWeekdays: l.closedWeekdays,
      closedDays: new Set(closedDays.filter((c) => c.locationId === l.id).map((c) => text(c.date))),
    })),
    salesDays,
    payroll: new Set(payroll.map((r) => `${r.location_id}|${r.month}`)),
    expenses: new Set(expenses.map((r) => `${r.location_id}|${r.month}`)),
    bankMonths: new Set(bank.map((r) => r.month)),
    checkBank: true,
    margins: [
      { name: null, netSales: pl.netSales.total, netProfit: pl.netProfit.total },
      ...[...columnName].map(([id, n]) => ({ name: n, netSales: pl.netSales.amounts.get(id) ?? 0n, netProfit: pl.netProfit.amounts.get(id) ?? 0n })),
    ],
  });
}

/**
 * Shop-months with payroll lines (labor accounts 6000–6099) or with other costs (cost of
 * sales and expenses, not labor), over the whole months the period touches.
 */
function monthlyShopLines(ids: string[], from: string, to: string, what: "labor" | "costs") {
  const labor = what === "labor";
  return db.$queryRaw<{ location_id: string; month: string }[]>`
    SELECT DISTINCT jl.location_id, to_char(je.date, 'YYYY-MM') AS month
    FROM journal_lines jl
    JOIN journal_entries je ON je.id = jl.entry_id
    JOIN ledger_accounts la ON la.id = jl.account_id
    WHERE je.entity_id = ANY(${ids}::uuid[]) AND je.kind <> 'YEAR_END_CLOSE' AND jl.location_id IS NOT NULL
      AND je.date BETWEEN ${day(monthStart(from))} AND ${day(monthEnd(to))}
      AND la."group" IN ('COST_OF_SALES', 'OPERATING_EXPENSE', 'OTHER_EXPENSE')
      AND ((la.code >= '6000' AND la.code < '6100') = ${labor})`;
}
