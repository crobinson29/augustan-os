/**
 * The Bank page: bank accounts and credit cards, and a feed of what went in and out.
 * Pure functions (no database), tested in tests/bank.test.ts.
 *
 * Which accounts count: assets coded 1000–1099 (cash and bank, the same rule as
 * "Cash today" on the dashboard) and liabilities coded 2100–2199 (credit cards).
 */
import type { AccountType } from "@/generated/prisma/enums";

export type BankAccountKind = "bank" | "card";

export function bankAccountKind(account: { type: AccountType; code: string }): BankAccountKind | null {
  if (account.type === "ASSET" && account.code >= "1000" && account.code <= "1099") return "bank";
  if (account.type === "LIABILITY" && account.code >= "2100" && account.code <= "2199") return "card";
  return null;
}

/**
 * A balance as people read it: money in a bank account, or what is owed on a card.
 * debitMinusCredit is the account's debits minus credits.
 */
export function naturalBalance(kind: BankAccountKind, debitMinusCredit: bigint): bigint {
  return kind === "bank" ? debitMinusCredit : -debitMinusCredit;
}

/** One line on a bank or card account, with the rest of its entry (the other side). */
export type FeedLine = {
  id: string;
  entryId: string;
  number: number;
  date: string;
  memo: string;
  source: string;
  accountId: string;
  debit: bigint;
  credit: bigint;
  location: string | null;
  /** The entry's other lines. */
  others: { accountId: string; code: string; name: string; debit: bigint; credit: bigint }[];
};

export type FeedPart = { code: string; name: string; amount: bigint };

export type FeedRow = FeedLine & {
  /** Cents; above zero = money in, below zero = money out (for a card: a payment vs a charge). */
  amount: bigint;
  /** "6200 Rent", "Split: …" or the other bank account's name. */
  category: string;
  /** The amount shared out over the other side's accounts (adds up to |amount|). */
  parts: FeedPart[];
  /** Money moved between two of the business's own bank or card accounts. */
  transfer: boolean;
  /** Running balance after this line; only when the feed is for one account. */
  balance: bigint | null;
};

/** Shares total over the weights; whole cents, any remainder to the biggest weight. */
export function shareOut(total: bigint, weights: bigint[]): bigint[] {
  const sum = weights.reduce((t, w) => t + w, 0n);
  if (weights.length === 0) return [];
  if (sum <= 0n) return weights.map((_, i) => (i === 0 ? total : 0n));
  const shares = weights.map((w) => (total * w) / sum);
  const left = total - shares.reduce((t, s) => t + s, 0n);
  let biggest = 0;
  weights.forEach((w, i) => {
    if (w > weights[biggest]) biggest = i;
  });
  shares[biggest] += left;
  return shares;
}

/**
 * Turns lines (oldest first) into feed rows. With one account (kind and opening given),
 * each row carries the running balance, in the account's natural direction.
 */
export function bankFeed(
  lines: FeedLine[],
  options: { bankAccountIds: Set<string>; single?: { kind: BankAccountKind; opening: bigint } },
): FeedRow[] {
  let balance = options.single?.opening ?? 0n;
  return lines.map((line) => {
    const amount = line.debit - line.credit;
    const others = line.others.filter((o) => o.accountId !== line.accountId);
    // The other side: what was bought (debits) for money out, where it came from (credits) for money in.
    const opposite = others.filter((o) => (amount < 0n ? o.debit > o.credit : o.credit > o.debit));
    const side = opposite.length > 0 ? opposite : others;
    const byCode = new Map<string, { code: string; name: string; weight: bigint }>();
    for (const o of side) {
      const weight = amount < 0n ? o.debit - o.credit : o.credit - o.debit;
      const found = byCode.get(o.code);
      if (found) found.weight += weight;
      else byCode.set(o.code, { code: o.code, name: o.name, weight });
    }
    const accounts = [...byCode.values()].sort((a, b) => (b.weight > a.weight ? 1 : b.weight < a.weight ? -1 : 0));
    const size = amount < 0n ? -amount : amount;
    const shares = shareOut(size, accounts.map((a) => (a.weight > 0n ? a.weight : 0n)));
    const parts = accounts.map((a, i) => ({ code: a.code, name: a.name, amount: shares[i] }));
    const transfer = side.length > 0 && side.every((o) => options.bankAccountIds.has(o.accountId));
    const category =
      accounts.length === 0
        ? "No other side"
        : accounts.length === 1
          ? `${accounts[0].code} ${accounts[0].name}`
          : `Split: ${accounts.map((a) => a.name).join(", ")}`;
    if (options.single) balance += naturalBalance(options.single.kind, amount);
    return { ...line, amount, category, parts, transfer, balance: options.single ? balance : null };
  });
}

/** Search (description, category, shop or amount), money in / out only, and one category's code. */
export function filterFeed(
  rows: FeedRow[],
  filter: { search?: string; direction?: "in" | "out" | ""; code?: string },
): FeedRow[] {
  const words = (filter.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (filter.code && (r.transfer || !r.parts.some((p) => p.code === filter.code))) return false;
    if (filter.direction === "in" && r.amount <= 0n) return false;
    if (filter.direction === "out" && r.amount >= 0n) return false;
    if (words.length === 0) return true;
    const size = r.amount < 0n ? -r.amount : r.amount;
    const dollars = `${size / 100n}.${String(size % 100n).padStart(2, "0")}`;
    const text = `${r.memo} ${r.category} ${r.location ?? ""} ${dollars}`.toLowerCase();
    return words.every((w) => text.includes(w.replace(/[$,]/g, "")));
  });
}

export type FeedSummary = {
  moneyIn: bigint;
  moneyOut: bigint;
  transfersIn: bigint;
  transfersOut: bigint;
  /** Everything together, transfers included: how much the balance moved. */
  net: bigint;
};

/** Money in and out, with transfers between the business's own accounts kept apart. */
export function feedSummary(rows: FeedRow[]): FeedSummary {
  const total = { moneyIn: 0n, moneyOut: 0n, transfersIn: 0n, transfersOut: 0n };
  for (const r of rows) {
    if (r.amount > 0n) total[r.transfer ? "transfersIn" : "moneyIn"] += r.amount;
    else total[r.transfer ? "transfersOut" : "moneyOut"] -= r.amount;
  }
  return { ...total, net: total.moneyIn - total.moneyOut + total.transfersIn - total.transfersOut };
}

/**
 * Where the money went (direction "out") or came from ("in"), by account, biggest
 * first. Past `top` accounts the rest is one "Everything else" row (code "").
 */
export function byCategory(rows: FeedRow[], direction: "in" | "out", top = 8): FeedPart[] {
  const totals = new Map<string, FeedPart>();
  for (const r of rows) {
    if (r.transfer || (direction === "out" ? r.amount >= 0n : r.amount <= 0n)) continue;
    for (const p of r.parts) {
      const found = totals.get(p.code);
      if (found) found.amount += p.amount;
      else totals.set(p.code, { ...p });
    }
  }
  const sorted = [...totals.values()]
    .filter((p) => p.amount > 0n)
    .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : a.code.localeCompare(b.code)));
  if (sorted.length <= top) return sorted;
  const rest = sorted.slice(top - 1).reduce((t, p) => t + p.amount, 0n);
  return [...sorted.slice(0, top - 1), { code: "", name: "Everything else", amount: rest }];
}
