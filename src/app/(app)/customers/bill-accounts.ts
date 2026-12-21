import { db } from "@/lib/db";

/** Expense and cost accounts (by code, across the organization's companies) a vendor's bills can default to. */
export async function billAccounts(organizationId: string): Promise<{ code: string; name: string }[]> {
  const rows = await db.ledgerAccount.findMany({
    where: { archivedAt: null, type: { in: ["EXPENSE", "ASSET"] }, entity: { organizationId, archivedAt: null } },
    orderBy: { code: "asc" },
    select: { code: true, name: true },
  });
  const seen = new Map<string, string>();
  for (const r of rows) if (!seen.has(r.code)) seen.set(r.code, r.name);
  return [...seen].map(([code, name]) => ({ code, name }));
}
