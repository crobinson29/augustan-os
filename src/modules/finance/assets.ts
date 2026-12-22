/**
 * Fixed assets (pure, no database): straight-line depreciation by month, what each monthly run
 * records, and the entry for selling or scrapping an asset. Months are "YYYY-MM"; amounts are cents.
 * Data side in ./asset-data.ts.
 *
 * The schedule: the depreciable amount (cost less salvage) is shared over the useful life from the
 * month the asset was placed in service, to the cent (month i gets floor(base·(i+1)/life) −
 * floor(base·i/life)), so the months add up exactly. Depreciation taken before tracking here (e.g.
 * by an accountant) is entered as one amount; the schedule then runs from `startMonth`, never past
 * the depreciable amount, and stops the month an asset is sold or scrapped.
 *
 * Declining balance (150% or 200% "double declining"): each month takes the book value (cost less
 * depreciation so far) × factor / life in months, switching to straight line over the months left
 * once that is bigger, never going below salvage; the last month of the life brings it to salvage.
 */
import { MoneyError, parseMoney } from "@/lib/money";

export type AssetTerms = {
  cost: bigint;
  salvage: bigint;
  lifeMonths: number;
  /** Month placed in service: depreciation starts this month. */
  inServiceMonth: string;
  /** First month depreciated here (months before are in `before`). */
  startMonth: string;
  /** Depreciation already taken before startMonth. */
  before: bigint;
  /** Month sold or scrapped: no depreciation from this month on. */
  disposedMonth: string | null;
  /** Straight line unless set. */
  method?: DepreciationMethod;
  /** Declining balance factor in basis points: 15000 = 150%, 20000 = 200% (double declining). */
  factorBp?: number;
};

export type DepreciationMethod = "STRAIGHT_LINE" | "DECLINING_BALANCE";
export const DB_FACTORS = [15000, 20000] as const;

/** "Straight line", "Double declining balance", "150% declining balance". */
export function methodLabel(t: Pick<AssetTerms, "method" | "factorBp">): string {
  if (t.method !== "DECLINING_BALANCE") return "Straight line";
  return t.factorBp === 20000 ? "Double declining balance" : `${(t.factorBp ?? 20000) / 100}% declining balance`;
}

export const MAX_LIFE_MONTHS = 600;

const monthNo = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const monthText = (n: number) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
export const addMonths = (m: string, n: number) => monthText(monthNo(m) + n);
export const monthsBetween = (from: string, to: string) => monthNo(to) - monthNo(from);
export const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** What may be depreciated in all: cost less salvage (never below zero). */
export const depreciable = (t: Pick<AssetTerms, "cost" | "salvage">) => (t.cost > t.salvage ? t.cost - t.salvage : 0n);

/** Each month of the life's amount, from the month placed in service (adds up to cost less salvage). */
export function lifeAmounts(t: Pick<AssetTerms, "cost" | "salvage" | "lifeMonths" | "method" | "factorBp">): bigint[] {
  const base = depreciable(t);
  const life = BigInt(t.lifeMonths);
  const out: bigint[] = [];
  if (t.method !== "DECLINING_BALANCE") {
    for (let i = 0; i < t.lifeMonths; i++) out.push((base * BigInt(i + 1)) / life - (base * BigInt(i)) / life);
    return out;
  }
  const factor = BigInt(t.factorBp ?? 20000);
  let taken = 0n;
  for (let i = 0; i < t.lifeMonths; i++) {
    const left = base - taken;
    if (i === t.lifeMonths - 1) {
      out.push(left);
      break;
    }
    const book = t.cost - taken;
    const declining = (book * factor + 5000n * life) / (10000n * life);
    const months = BigInt(t.lifeMonths - i);
    const straight = (left + months - 1n) / months;
    let amount = declining > straight ? declining : straight;
    if (amount > left) amount = left;
    out.push(amount);
    taken += amount;
  }
  return out;
}

/** The amount for one month of the asset's life (0 outside it). */
export function monthAmount(t: AssetTerms, month: string): bigint {
  const i = monthsBetween(t.inServiceMonth, month);
  if (i < 0 || i >= t.lifeMonths) return 0n;
  return lifeAmounts(t)[i];
}

/** Depreciation due here from startMonth through `month`: capped so the total never passes the depreciable amount. */
export function scheduledThrough(t: AssetTerms, month: string): bigint {
  const room = depreciable(t) - t.before;
  if (room <= 0n) return 0n;
  const last = t.disposedMonth && monthsBetween(t.disposedMonth, month) >= 0 ? addMonths(t.disposedMonth, -1) : month;
  const amounts = lifeAmounts(t);
  let total = 0n;
  for (let m = t.startMonth; monthsBetween(m, last) >= 0; m = addMonths(m, 1)) {
    const i = monthsBetween(t.inServiceMonth, m);
    if (i >= t.lifeMonths) break;
    if (i >= 0) total += amounts[i];
    if (total >= room) return room;
  }
  return total;
}

/** What a run for `month` records for the asset: due through that month less what runs already recorded (catches up assets added late). */
export function dueForRun(t: AssetTerms, month: string, recorded: bigint): bigint {
  const due = scheduledThrough(t, month) - recorded;
  return due > 0n ? due : 0n;
}

/** The usual monthly amount, for showing (straight line: the monthly share; declining balance: the first month's). */
export function usualMonthly(t: Pick<AssetTerms, "cost" | "salvage" | "lifeMonths" | "method" | "factorBp">): bigint {
  if (t.lifeMonths <= 0) return 0n;
  return t.method === "DECLINING_BALANCE" ? (lifeAmounts(t)[0] ?? 0n) : depreciable(t) / BigInt(t.lifeMonths);
}

/** The month after the life ends (the asset is then fully depreciated). */
export const lifeEndMonth = (t: Pick<AssetTerms, "inServiceMonth" | "lifeMonths">) => addMonths(t.inServiceMonth, t.lifeMonths);

/** The next month a run is due for: after the newest one recorded, or the first month any asset starts; only finished months. */
export function nextRunMonth(firstMonth: string | null, newestRecorded: string | null, lastFinishedMonth: string): string | null {
  const next = newestRecorded ? addMonths(newestRecorded, 1) : firstMonth;
  if (!next || monthsBetween(next, lastFinishedMonth) < 0) return null;
  return next;
}

export type RunItem = { assetId: string; amount: bigint; expenseAccountId: string; accumAccountId: string; locationId: string | null };
export type EntryLine = { accountId: string; locationId: string | null; debit: bigint; credit: bigint; memo?: string };

/** One month's entry: expense debited and accumulated depreciation credited, grouped by account and shop. */
export function runLines(items: readonly RunItem[]): EntryLine[] {
  const debit = new Map<string, EntryLine>();
  const credit = new Map<string, EntryLine>();
  for (const it of items) {
    if (it.amount <= 0n) continue;
    const dk = `${it.expenseAccountId}|${it.locationId ?? ""}`;
    const ck = `${it.accumAccountId}|${it.locationId ?? ""}`;
    const d = debit.get(dk) ?? { accountId: it.expenseAccountId, locationId: it.locationId, debit: 0n, credit: 0n };
    const c = credit.get(ck) ?? { accountId: it.accumAccountId, locationId: it.locationId, debit: 0n, credit: 0n };
    d.debit += it.amount;
    c.credit += it.amount;
    debit.set(dk, d);
    credit.set(ck, c);
  }
  return [...debit.values(), ...credit.values()];
}

/**
 * Selling or scrapping: the asset's cost and its accumulated depreciation come off the books, the
 * money received goes to the bank, and the difference is a gain (credit) or loss (debit).
 */
export function disposalLines(
  input: { cost: bigint; accumulated: bigint; proceeds: bigint; locationId: string | null },
  accounts: { asset: string; accum: string; bank: string | null; gainLoss: string },
): EntryLine[] | { error: string } {
  if (input.proceeds < 0n) return { error: "The amount received can't be below zero." };
  if (input.proceeds > 0n && !accounts.bank) return { error: "Choose the account the money went into." };
  const at = input.locationId;
  const lines: EntryLine[] = [];
  if (input.accumulated > 0n) lines.push({ accountId: accounts.accum, locationId: at, debit: input.accumulated, credit: 0n });
  if (input.proceeds > 0n) lines.push({ accountId: accounts.bank!, locationId: at, debit: input.proceeds, credit: 0n });
  lines.push({ accountId: accounts.asset, locationId: at, debit: 0n, credit: input.cost });
  const gain = input.proceeds + input.accumulated - input.cost;
  if (gain > 0n) lines.push({ accountId: accounts.gainLoss, locationId: at, debit: 0n, credit: gain, memo: "Gain on sale" });
  if (gain < 0n) lines.push({ accountId: accounts.gainLoss, locationId: at, debit: -gain, credit: 0n, memo: "Loss on disposal" });
  return lines;
}

export type BookedRun = { id: string; date: string; amount: bigint };
export type RunMatch<T extends BookedRun = BookedRun> = T & { exact: boolean };

/** Entries that are probably this month's depreciation (already in the books): dated in the month or up to 10 days after, exact first. Only an exact one can be matched (`matchRun`). */
export function runMatches<T extends BookedRun>(month: string, total: bigint, entries: readonly T[]): RunMatch<T>[] {
  const from = `${month}-01`;
  const end = monthEnd(month);
  const to = new Date(Date.parse(`${end}T00:00:00Z`) + 10 * 86_400_000).toISOString().slice(0, 10);
  return entries
    .filter((e) => e.date >= from && e.date <= to && e.amount > 0n)
    .map((e) => ({ ...e, exact: e.amount === total }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.date.localeCompare(b.date));
}

// ─── Reading the form ─────────────────────────────────────────────────────────

const isMonthOrDate = (s: string) => /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(s);

export type AssetForm = {
  name: string;
  cost: string;
  salvage: string;
  lifeYears: string;
  lifeMonths: string;
  inService: string;
  start: string;
  before: string;
  /** "SL" (default), "DB150" or "DB200". */
  method?: string;
};

function readAmount(text: string, what: string, currency: string, required: boolean): bigint | { error: string } {
  const t = text.trim().replace(/^\$/, "");
  if (!t) return required ? { error: `Give ${what}.` } : 0n;
  try {
    const m = parseMoney(t, currency).amount;
    return m < 0n ? { error: `${what[0].toUpperCase()}${what.slice(1)} can't be below zero.` } : m;
  } catch (e) {
    return { error: e instanceof MoneyError ? `${what}: ${e.message}` : `${what} isn't an amount.` };
  }
}

/** Checks the asset form; on success the terms (without disposal). */
export function readAsset(form: AssetForm, currency: string): { name: string; terms: Omit<AssetTerms, "disposedMonth"> } | { error: string } {
  const name = form.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) return { error: "Give the asset a name (2 to 80 characters), like \"Walk-in freezer\"." };
  const cost = readAmount(form.cost, "the cost", currency, true);
  if (typeof cost === "object") return cost;
  if (cost <= 0n) return { error: "The cost must be above zero." };
  const salvage = readAmount(form.salvage, "the salvage value", currency, false);
  if (typeof salvage === "object") return salvage;
  if (salvage > cost) return { error: "The salvage value can't be more than the cost." };
  const years = form.lifeYears.trim() ? Number(form.lifeYears.trim()) : 0;
  const extra = form.lifeMonths.trim() ? Number(form.lifeMonths.trim()) : 0;
  if (!Number.isInteger(years) || !Number.isInteger(extra) || years < 0 || extra < 0) return { error: "The useful life is whole years and months." };
  const lifeMonths = years * 12 + extra;
  if (lifeMonths < 1 || lifeMonths > MAX_LIFE_MONTHS) return { error: "Give the useful life: at least 1 month, at most 50 years." };
  if (!isMonthOrDate(form.inService.trim())) return { error: "Give the month it was placed in service." };
  const inServiceMonth = form.inService.trim().slice(0, 7);
  const startText = form.start.trim();
  if (startText && !isMonthOrDate(startText)) return { error: "The month to start depreciating here isn't a month." };
  const startMonth = startText ? startText.slice(0, 7) : inServiceMonth;
  if (monthsBetween(inServiceMonth, startMonth) < 0) return { error: "Depreciation can't start here before the asset was placed in service." };
  const before = readAmount(form.before, "the depreciation already taken", currency, false);
  if (typeof before === "object") return before;
  if (before > cost - salvage) return { error: "The depreciation already taken can't be more than the cost less salvage." };
  if (startMonth === inServiceMonth && before > 0n) return { error: "Depreciation already taken needs a later month to start depreciating here." };
  const m = (form.method ?? "SL").trim() || "SL";
  if (!["SL", "DB150", "DB200"].includes(m)) return { error: "Choose how it depreciates." };
  const method: DepreciationMethod = m === "SL" ? "STRAIGHT_LINE" : "DECLINING_BALANCE";
  const factorBp = m === "DB150" ? 15000 : 20000;
  return { name, terms: { cost, salvage, lifeMonths, inServiceMonth, startMonth, before, method, factorBp } };
}

export function readDisposal(form: { date: string; proceeds: string }, currency: string, today: string): { date: string; proceeds: bigint } | { error: string } {
  const d = form.date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return { error: "Give the date it was sold or scrapped." };
  if (d > today) return { error: "The date can't be in the future." };
  const proceeds = readAmount(form.proceeds, "the amount received", currency, false);
  if (typeof proceeds === "object") return proceeds;
  return { date: d, proceeds };
}

/** The form value for a method: "SL", "DB150" or "DB200". */
export const methodValue = (t: Pick<AssetTerms, "method" | "factorBp">) => (t.method !== "DECLINING_BALANCE" ? "SL" : t.factorBp === 15000 ? "DB150" : "DB200");

/**
 * Moving an asset to another shop: its cost and accumulated depreciation leave the old shop and
 * arrive at the new one (same accounts), so each shop's balance sheet stays right. Book value moves
 * with it; nothing hits profit.
 */
export function transferLines(
  input: { cost: bigint; accumulated: bigint; from: string | null; to: string | null },
  accounts: { asset: string; accum: string },
): EntryLine[] | { error: string } {
  if ((input.from ?? "") === (input.to ?? "")) return { error: "Choose a different shop to move it to." };
  const lines: EntryLine[] = [
    { accountId: accounts.asset, locationId: input.to, debit: input.cost, credit: 0n },
    { accountId: accounts.asset, locationId: input.from, debit: 0n, credit: input.cost },
  ];
  if (input.accumulated > 0n) {
    lines.push({ accountId: accounts.accum, locationId: input.from, debit: input.accumulated, credit: 0n });
    lines.push({ accountId: accounts.accum, locationId: input.to, debit: 0n, credit: input.accumulated });
  }
  return lines;
}

/** Reads a share of an asset as a percentage ("25", "25%", "12.5"): basis points from 1 to 9999. */
export function readShare(text: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{1,2}))?\s*%?$/.exec(text.trim());
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return bp >= 1 && bp <= 9999 ? bp : null;
}

const shareOf = (n: bigint, bp: number) => (n * BigInt(bp) + 5000n) / 10000n;

/**
 * Selling part of an asset: the part becomes its own asset (cost, salvage, depreciation taken before
 * tracking and the depreciation recorded here, each × the share, rounded half up) and is then sold;
 * the rest stays with the original. `carried` is recorded depreciation that moves with the part.
 */
export function splitAsset(t: Pick<AssetTerms, "cost" | "salvage" | "before">, recorded: bigint, shareBp: number) {
  const part = { cost: shareOf(t.cost, shareBp), salvage: shareOf(t.salvage, shareBp), before: shareOf(t.before, shareBp), carried: shareOf(recorded, shareBp) };
  const rest = { cost: t.cost - part.cost, salvage: t.salvage - part.salvage, before: t.before - part.before, carried: -part.carried };
  return { part, rest };
}
