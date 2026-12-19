/**
 * Loading and saving budgets. The calculations live in ./budgets.ts (pure, tested);
 * this file only reads and writes the database. Callers check access first.
 */
import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { BudgetAmount } from "./budgets";

export type BudgetAccount = { id: string; code: string; name: string; type: AccountType; group: AccountGroup };

/** Twelve amounts, January to December, in cents. */
export type Months = bigint[];

const emptyMonths = (): Months => Array.from({ length: 12 }, () => 0n);

/** The income and cost accounts a budget can have, in chart order. */
export async function budgetAccounts(entityId: string): Promise<BudgetAccount[]> {
  return db.ledgerAccount.findMany({
    where: { entityId, type: { in: ["INCOME", "EXPENSE"] }, archivedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true, group: true },
  });
}

/** One shop's budget for a year (locationId null = the whole company, not tied to a shop). */
export async function budgetMonths(entityId: string, year: number, locationId: string | null) {
  const budget = await db.budget.findUnique({
    where: { entityId_year: { entityId, year } },
    select: { id: true, updatedAt: true, lines: { where: { locationId }, select: { accountId: true, month: true, amount: true } } },
  });
  const months = new Map<string, Months>();
  for (const line of budget?.lines ?? []) {
    const row = months.get(line.accountId) ?? emptyMonths();
    row[line.month - 1] += line.amount;
    months.set(line.accountId, row);
  }
  return { exists: budget !== null, updatedAt: budget?.updatedAt ?? null, months };
}

/**
 * What actually happened in a year, per account and month, for one shop (or for lines
 * with no shop). Amounts in profit & loss direction; year-end closes are left out.
 */
export async function actualMonths(entityId: string, year: number, locationId: string | null): Promise<Map<string, Months>> {
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  const shop = locationId === null ? Prisma.sql`l.location_id IS NULL` : Prisma.sql`l.location_id = ${locationId}::uuid`;
  const rows = await db.$queryRaw<{ account_id: string; type: string; month: number; debit: bigint; credit: bigint }[]>`
    SELECT l.account_id, a.type::text AS type, EXTRACT(MONTH FROM e.date)::int AS month,
           COALESCE(SUM(l.debit), 0)::bigint AS debit, COALESCE(SUM(l.credit), 0)::bigint AS credit
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id
    JOIN ledger_accounts a ON a.id = l.account_id
    LEFT JOIN journal_entries r ON r.id = e.reverses_id
    WHERE e.kind <> 'YEAR_END_CLOSE' AND (r.kind IS NULL OR r.kind <> 'YEAR_END_CLOSE')
      AND e.entity_id = ${entityId}::uuid
      AND a.type IN ('INCOME', 'EXPENSE')
      AND e.date >= ${start} AND e.date < ${end}
      AND ${shop}
    GROUP BY 1, 2, 3`;
  const months = new Map<string, Months>();
  for (const r of rows) {
    const row = months.get(r.account_id) ?? emptyMonths();
    row[r.month - 1] += r.type === "EXPENSE" ? r.debit - r.credit : r.credit - r.debit;
    months.set(r.account_id, row);
  }
  return months;
}

/**
 * Saves one shop's budget for a year: replaces that shop's amounts for the given
 * accounts (others, such as archived accounts, are kept) and records the change in the
 * audit log with each changed account's months before and after. Run inside a
 * transaction so the replace and its audit entry are saved together.
 */
export async function saveBudget(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    entityId: string;
    year: number;
    locationId: string | null;
    shopName: string;
    actorId: string;
    accounts: readonly BudgetAccount[];
    amounts: ReadonlyMap<string, Months>;
  },
): Promise<{ changed: number }> {
  const budget = await tx.budget.upsert({
    where: { entityId_year: { entityId: input.entityId, year: input.year } },
    create: { entityId: input.entityId, year: input.year },
    update: { updatedAt: new Date() },
    select: { id: true },
  });
  const accountIds = input.accounts.map((a) => a.id);
  const existing = await tx.budgetLine.findMany({
    where: { budgetId: budget.id, locationId: input.locationId, accountId: { in: accountIds } },
    select: { accountId: true, month: true, amount: true },
  });
  const before = new Map<string, Months>();
  for (const line of existing) {
    const row = before.get(line.accountId) ?? emptyMonths();
    row[line.month - 1] += line.amount;
    before.set(line.accountId, row);
  }

  const changedBefore: Record<string, string[]> = {};
  const changedAfter: Record<string, string[]> = {};
  for (const account of input.accounts) {
    const old = before.get(account.id) ?? emptyMonths();
    const now = input.amounts.get(account.id) ?? emptyMonths();
    if (old.some((v, i) => v !== now[i])) {
      const label = `${account.code} ${account.name}`;
      changedBefore[label] = old.map(String);
      changedAfter[label] = now.map(String);
    }
  }
  const changed = Object.keys(changedAfter).length;
  if (changed === 0) return { changed };

  await tx.budgetLine.deleteMany({
    where: { budgetId: budget.id, locationId: input.locationId, accountId: { in: accountIds } },
  });
  await tx.budgetLine.createMany({
    data: input.accounts.flatMap((account) =>
      (input.amounts.get(account.id) ?? []).flatMap((amount, i) =>
        amount === 0n ? [] : [{ budgetId: budget.id, accountId: account.id, locationId: input.locationId, month: i + 1, amount }],
      ),
    ),
  });
  await recordAudit(tx, {
    organizationId: input.organizationId,
    actorId: input.actorId,
    action: existing.length === 0 ? "create" : "update",
    objectType: "budget",
    objectId: budget.id,
    before: { year: input.year, shop: input.shopName, months: changedBefore },
    after: { year: input.year, shop: input.shopName, months: changedAfter },
  });
  return { changed };
}

/**
 * Budget amounts for the months a period touches, for budgetForPeriod. shop: a shop id,
 * null (amounts not tied to a shop) or undefined (everything: all shops and the whole
 * company). Several companies are matched by account code, like the other reports.
 */
export async function budgetAmountsFor(input: {
  entityIds: string[];
  from: string;
  to: string;
  shop?: string | null;
}): Promise<(BudgetAmount & { locationId: string | null })[]> {
  const first = Number(input.from.slice(0, 4)) * 12 + Number(input.from.slice(5, 7)) - 1;
  const last = Number(input.to.slice(0, 4)) * 12 + Number(input.to.slice(5, 7)) - 1;
  const lines = await db.budgetLine.findMany({
    where: {
      budget: { entityId: { in: input.entityIds }, year: { gte: Math.floor(first / 12), lte: Math.floor(last / 12) } },
      ...(input.shop !== undefined ? { locationId: input.shop } : {}),
    },
    select: {
      month: true,
      amount: true,
      locationId: true,
      budget: { select: { year: true } },
      account: { select: { code: true, name: true, type: true, group: true } },
    },
  });
  return lines.flatMap((l) => {
    const index = l.budget.year * 12 + l.month - 1;
    if (index < first || index > last) return [];
    return [{ ...l.account, month: `${l.budget.year}-${String(l.month).padStart(2, "0")}`, amount: l.amount, locationId: l.locationId }];
  });
}
