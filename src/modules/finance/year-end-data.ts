/** Loading what the Year-end close page needs. */
import "server-only";
import { db } from "@/lib/db";

export type YearSummary = { year: number; netSales: bigint; profit: bigint };

/** Net sales and net profit per calendar year, as the profit & loss shows them (closes left out). */
export async function yearlyProfit(entityId: string): Promise<YearSummary[]> {
  const rows = await db.$queryRaw<{ year: number; type: string; grp: string; debit: bigint; credit: bigint }[]>`
    SELECT EXTRACT(YEAR FROM e.date)::int AS year, a.type::text AS type, a."group"::text AS grp,
           COALESCE(SUM(l.debit), 0)::bigint AS debit, COALESCE(SUM(l.credit), 0)::bigint AS credit
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id
    JOIN ledger_accounts a ON a.id = l.account_id
    LEFT JOIN journal_entries r ON r.id = e.reverses_id
    WHERE e.entity_id = ${entityId}::uuid
      AND a.type IN ('INCOME', 'EXPENSE')
      AND e.kind <> 'YEAR_END_CLOSE' AND (r.kind IS NULL OR r.kind <> 'YEAR_END_CLOSE')
    GROUP BY 1, 2, 3
    ORDER BY 1`;
  const years = new Map<number, YearSummary>();
  for (const r of rows) {
    const y = years.get(r.year) ?? { year: r.year, netSales: 0n, profit: 0n };
    const creditMinusDebit = r.credit - r.debit;
    y.profit += creditMinusDebit; // income adds (credit), expenses subtract (debit)
    if (r.grp === "REVENUE" || r.grp === "CONTRA_REVENUE") y.netSales += creditMinusDebit;
    years.set(r.year, y);
  }
  return [...years.values()];
}
