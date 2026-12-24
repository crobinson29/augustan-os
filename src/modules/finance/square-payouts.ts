/**
 * Square's deposits ("payouts") to the bank, pure: reading Square's answers, the breakdown of what a
 * deposit is made of, and matching deposits to bank lines. No network, no database (square-payout-data.ts).
 *
 * POS sales put card money in 1100 Card deposits in transit; a payout is that money arriving in the
 * bank, so a bank line matching a payout is a transfer from 1100 to the bank, at the payout's shop.
 */
import { squareCents, type SquareMoney } from "./square-api";

export type SquarePayout = {
  id: string;
  /** SENT, PAID or FAILED. */
  status: string;
  /** Square's location ID (Location.toastGuid holds it). */
  locationId: string | null;
  /** Cents; above zero = paid into the bank, below zero = taken from it. Never zero. */
  amount: bigint;
  /** The day the bank should have it (YYYY-MM-DD), or null when Square hasn't said. */
  arrivalDate: string | null;
  createdAt: Date;
  /** The bank's reference for the transfer, when Square has one. */
  endToEndId: string | null;
};

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const text = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * Square's payout list, keeping only deposits in the books' currency with an ID, a date and a non-zero
 * amount. Anything else is left out (counted in `skipped`), never guessed.
 */
export function readSquarePayouts(list: readonly unknown[], currency: string): { payouts: SquarePayout[]; skipped: number } {
  const payouts: SquarePayout[] = [];
  let skipped = 0;
  for (const raw of list) {
    const p = (raw ?? {}) as Record<string, unknown>;
    const money = p.amount_money as SquareMoney;
    const id = text(p.id, 100);
    const created = typeof p.created_at === "string" ? new Date(p.created_at) : null;
    const amount = squareCents(money);
    const sameCurrency = !money?.currency || money.currency === currency;
    if (!id || !created || Number.isNaN(created.getTime()) || amount === 0n || !sameCurrency) {
      skipped++;
      continue;
    }
    const arrival = typeof p.arrival_date === "string" && dateOnly.test(p.arrival_date) ? p.arrival_date : null;
    payouts.push({
      id,
      status: text(p.status, 20)?.toUpperCase() ?? "SENT",
      locationId: text(p.location_id, 100),
      amount,
      arrivalDate: arrival,
      createdAt: created,
      endToEndId: text(p.end_to_end_id, 100),
    });
  }
  return { payouts, skipped };
}

/** What one deposit is made of, in cents (signed as they change the deposit). They add up to `net`. */
export type PayoutBreakdown = {
  /** Card sales before Square's fees. */
  sales: bigint;
  /** Refunds given back (below zero). */
  refunds: bigint;
  /** Square's fees (below zero; fees given back count above zero). */
  fees: bigint;
  /** Chargebacks and money held for disputes (and released). */
  disputes: bigint;
  /** Everything else: adjustments, loan repayments, transfers… */
  other: bigint;
  /** The sum of every entry, which should equal the deposit. */
  net: bigint;
  entries: number;
};

/**
 * Adds up a payout's entries. Each entry has a gross amount and a fee; the fee part always counts as
 * fees, the gross part by the entry's type. Entries without a gross amount count by their net amount.
 */
export function payoutBreakdown(list: readonly unknown[]): PayoutBreakdown {
  const out: PayoutBreakdown = { sales: 0n, refunds: 0n, fees: 0n, disputes: 0n, other: 0n, net: 0n, entries: 0 };
  for (const raw of list) {
    const e = (raw ?? {}) as Record<string, unknown>;
    const type = (text(e.type, 60) ?? "OTHER").toUpperCase();
    const net = squareCents(e.net_amount_money as SquareMoney);
    const hasGross = e.gross_amount_money != null;
    const gross = hasGross ? squareCents(e.gross_amount_money as SquareMoney) : net;
    const feePart = net - gross;
    out.entries++;
    out.net += net;
    out.fees += feePart;
    if (type === "CHARGE") out.sales += gross;
    else if (type === "REFUND") out.refunds += gross;
    else if (type.includes("FEE")) out.fees += gross;
    else if (type.includes("DISPUTE") || type.includes("RESERVE") || type === "HOLD_ADJUSTMENT") out.disputes += gross;
    else out.other += gross;
  }
  return out;
}

// ─── Matching deposits to bank lines ────────────────────────────────────────

/** A bank line can be dated this many days before Square's arrival date… */
export const EARLY_DAYS = 1;
/** …and this many days after it (weekends, holidays, slow banks). */
export const LATE_DAYS = 4;

const dayNo = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;

/** The day a payout should show up: its arrival date, else the day after Square made it. */
export function expectedDay(p: Pick<SquarePayout, "arrivalDate" | "createdAt">): string {
  if (p.arrivalDate) return p.arrivalDate;
  return new Date(Date.UTC(p.createdAt.getUTCFullYear(), p.createdAt.getUTCMonth(), p.createdAt.getUTCDate() + 1)).toISOString().slice(0, 10);
}

export type PayoutLike = Pick<SquarePayout, "id" | "amount" | "arrivalDate" | "createdAt" | "status">;
export type LineLike = { id: string; date: string; amount: bigint };

/** Whether a line could be this payout: same signed amount, dated within the window around the expected day. */
export function couldBe(line: LineLike, p: PayoutLike): boolean {
  if (p.status === "FAILED" || line.amount !== p.amount) return false;
  const diff = dayNo(line.date) - dayNo(expectedDay(p));
  return diff >= -EARLY_DAYS && diff <= LATE_DAYS;
}

/**
 * Pairs lines with payouts, each used once: closest date first (ties: the earlier line, then the
 * earlier payout), so two deposits of the same amount on different days go to the right lines.
 */
export function matchPayouts<L extends LineLike, P extends PayoutLike>(lines: readonly L[], payouts: readonly P[]): Map<string, P> {
  const pairs: { line: L; payout: P; gap: number }[] = [];
  for (const line of lines) {
    for (const p of payouts) {
      if (couldBe(line, p)) pairs.push({ line, payout: p, gap: Math.abs(dayNo(line.date) - dayNo(expectedDay(p))) });
    }
  }
  pairs.sort(
    (a, b) =>
      a.gap - b.gap ||
      a.line.date.localeCompare(b.line.date) ||
      a.line.id.localeCompare(b.line.id) ||
      expectedDay(a.payout).localeCompare(expectedDay(b.payout)) ||
      a.payout.id.localeCompare(b.payout.id),
  );
  const out = new Map<string, P>();
  const used = new Set<string>();
  for (const { line, payout } of pairs) {
    if (out.has(line.id) || used.has(payout.id)) continue;
    out.set(line.id, payout);
    used.add(payout.id);
  }
  return out;
}

export type DepositStatus =
  | { kind: "in_books"; entryId: string; number: number; date: string }
  | { kind: "in_queue"; lineId: string; date: string }
  | { kind: "on_the_way" }
  | { kind: "failed" }
  | { kind: "not_found" };

/**
 * Where each payout stands: recorded on a bank account, waiting in the Review queue, not due yet,
 * failed, or past its window with nothing matching (check the bank).
 */
export function depositStatuses<P extends PayoutLike>(
  payouts: readonly P[],
  booked: readonly (LineLike & { entryId: string; number: number })[],
  queued: readonly LineLike[],
  today: string,
): Map<string, DepositStatus> {
  const out = new Map<string, DepositStatus>();
  const live = payouts.filter((p) => p.status !== "FAILED");
  const byBooks = matchPayouts(booked, live);
  for (const line of booked) {
    const p = byBooks.get(line.id);
    if (p) out.set(p.id, { kind: "in_books", entryId: line.entryId, number: line.number, date: line.date });
  }
  const left = live.filter((p) => !out.has(p.id));
  const byQueue = matchPayouts(queued, left);
  for (const line of queued) {
    const p = byQueue.get(line.id);
    if (p) out.set(p.id, { kind: "in_queue", lineId: line.id, date: line.date });
  }
  for (const p of payouts) {
    if (out.has(p.id)) continue;
    if (p.status === "FAILED") out.set(p.id, { kind: "failed" });
    else out.set(p.id, dayNo(today) - dayNo(expectedDay(p)) > LATE_DAYS ? { kind: "not_found" } : { kind: "on_the_way" });
  }
  return out;
}

// ─── Fetch windows ──────────────────────────────────────────────────────────

/** The first fetch looks back this far; later ones go back from the newest payout saved. */
export const FIRST_FETCH_DAYS = 60;
/** Later fetches start this many days before the newest saved payout (statuses change: SENT → PAID). */
export const REFETCH_DAYS = 10;

/** The created-at range to ask Square for: [begin, end) as ISO times. */
export function payoutFetchRange(now: Date, newestSaved: Date | null): { begin: string; end: string } {
  const back = (days: number, from: Date) => new Date(from.getTime() - days * 86_400_000);
  const earliest = back(FIRST_FETCH_DAYS, now);
  const begin = newestSaved ? back(REFETCH_DAYS, newestSaved) : earliest;
  return { begin: (begin < earliest ? earliest : begin).toISOString(), end: now.toISOString() };
}
