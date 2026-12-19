"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { budgetAccounts, saveBudget, type Months } from "@/modules/finance/budget-data";
import { parseBudgetInput } from "@/modules/finance/budgets";

export type BudgetSaveState = { error?: string; saved?: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** One billion dollars in cents: anything bigger in one cell is surely a typing mistake. */
const MAX_CELL = 100_000_000_000n;

/** Saves one shop's budget for one year. Admins and owners only. */
export async function saveBudgetAction(_prev: BudgetSaveState, form: FormData): Promise<BudgetSaveState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id, archivedAt: null },
    select: { id: true, name: true, legalName: true },
  });
  if (!entity) return { error: "Company not found." };

  const year = Number(form.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return { error: "Choose a year between 2000 and 2100." };

  const shopId = String(form.get("locationId") ?? "");
  let shopName = "Whole company";
  if (shopId !== "") {
    const shop = await db.location.findFirst({ where: { id: shopId, entityId: entity.id }, select: { name: true } });
    if (!shop) return { error: "Shop not found." };
    shopName = shop.name;
  }

  let typed: unknown;
  try {
    typed = JSON.parse(String(form.get("values") ?? "{}"));
  } catch {
    return { error: "The budget couldn't be read. Reload the page and try again." };
  }
  if (typeof typed !== "object" || typed === null) return { error: "The budget couldn't be read." };

  const accounts = await budgetAccounts(entity.id);
  const amounts = new Map<string, Months>();
  for (const account of accounts) {
    const cells = (typed as Record<string, unknown>)[account.id];
    if (cells === undefined) continue;
    if (!Array.isArray(cells) || cells.length !== 12) return { error: "The budget couldn't be read." };
    const months: Months = [];
    for (let i = 0; i < 12; i++) {
      const value = parseBudgetInput(String(cells[i] ?? ""));
      if (typeof value !== "bigint") return { error: `${account.code} ${account.name}, ${MONTHS[i]}: ${value.error}` };
      if (value > MAX_CELL || value < -MAX_CELL) {
        return { error: `${account.code} ${account.name}, ${MONTHS[i]}: that amount is too big.` };
      }
      months.push(value);
    }
    amounts.set(account.id, months);
  }

  const { changed } = await db.$transaction((tx) =>
    saveBudget(tx, {
      organizationId: ctx.organization.id,
      entityId: entity.id,
      year,
      locationId: shopId === "" ? null : shopId,
      shopName,
      actorId: ctx.user.id,
      // Accounts not sent are left as they are.
      accounts: accounts.filter((a) => amounts.has(a.id)),
      amounts,
    }),
  );
  refresh();
  if (changed === 0) return { saved: "Nothing changed." };
  return {
    saved: `Saved the ${year} budget for ${shopName} (${changed} ${changed === 1 ? "account" : "accounts"} changed).`,
  };
}
