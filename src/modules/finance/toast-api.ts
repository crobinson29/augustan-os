/**
 * Toast's API ("standard API access", read-only): turning one shop's orders for one business
 * day into the same day totals the POS Daily Summary import records (see pos-import.ts).
 *
 * Field names follow Toast's Orders API (orders/v2). Toast sends amounts as JSON numbers in
 * dollars; they become whole cents here, at the edge, and nothing after this uses decimals.
 *
 * Pure functions (no database, no network), tested in tests/toast-api.test.ts. The network
 * part is toast-client.ts; recording is toast-sync.ts.
 */
import { MAX_OVER_SHORT_CENTS, owed, paid, type AmountField } from "./pos-import";
import { isSquareLocationId, SQUARE_HOST } from "./square-api";
import { mergeItemSales, posItemKey, quantityMilli, type PosItemSale } from "@/modules/inventory/theoretical";

// The parts of Toast's objects these totals use. Everything else Toast sends is ignored.
export type ToastPayment = {
  guid?: string;
  /** CASH, CREDIT, GIFTCARD, HOUSE_ACCOUNT, REWARDCARD, LEVELUP, TOAST_SV, OTHER, UNDETERMINED. */
  type?: string | null;
  /** Excludes the tip. */
  amount?: number | null;
  tipAmount?: number | null;
  /** For card payments: CAPTURED, AUTHORIZED, VOIDED, DENIED, … */
  paymentStatus?: string | null;
  voidInfo?: unknown;
  refundStatus?: string | null;
  refund?: { refundAmount?: number | null; tipRefundAmount?: number | null; refundBusinessDate?: number | null } | null;
};
export type ToastSelection = {
  /** The menu item (its GUID ties sales of the same item together). */
  item?: { guid?: string | null } | null;
  displayName?: string | null;
  /** How many were sold on this line (Toast allows fractions, e.g. by weight). */
  quantity?: number | null;
  price?: number | null;
  tax?: number | null;
  voided?: boolean | null;
  /** True for deferred revenue, such as a gift card sale. */
  deferred?: boolean | null;
};
export type ToastServiceCharge = {
  chargeAmount?: number | null;
  gratuity?: boolean | null;
  /** SERVICE_CHARGE, CREDIT_CARD_SURCHARGE, FUNDRAISING_CAMPAIGN, CASH_ROUNDING. */
  serviceChargeCategory?: string | null;
};
export type ToastCheck = {
  voided?: boolean | null;
  deleted?: boolean | null;
  taxAmount?: number | null;
  selections?: ToastSelection[] | null;
  appliedServiceCharges?: ToastServiceCharge[] | null;
  payments?: ToastPayment[] | null;
};
export type ToastOrder = {
  guid?: string;
  voided?: boolean | null;
  deleted?: boolean | null;
  /** yyyyMMdd as a number, e.g. 20261214. */
  businessDate?: number | null;
  checks?: ToastCheck[] | null;
};

/** Dollars from Toast (e.g. 8.5) → cents (850n). Missing or unreadable is zero. */
export function toCents(n: number | null | undefined): bigint {
  if (typeof n !== "number" || !Number.isFinite(n)) return 0n;
  return BigInt(Math.round(n * 100));
}

/** Card payments that never went through don't count; neither does anything voided. */
const DEAD_STATUSES = new Set([
  "VOIDED",
  "DENIED",
  "CANCELLED",
  "ERROR",
  "ERROR_NETWORK",
  "PROCESSING_VOID",
  "VOIDED_AT_RISK",
  "OPEN",
]);
export function paymentCounts(p: ToastPayment): boolean {
  if (p.voidInfo) return false;
  return !DEAD_STATUSES.has(String(p.paymentStatus ?? "").toUpperCase());
}

/** Which day total a payment type goes to. Gift and Toast stored-value cards use up gift cards. */
function paymentField(type: string | null | undefined): "card" | "cash" | "giftRedeemed" | "otherPayments" {
  switch (String(type ?? "").toUpperCase()) {
    case "CREDIT":
      return "card";
    case "CASH":
      return "cash";
    case "GIFTCARD":
    case "TOAST_SV":
      return "giftRedeemed";
    default:
      return "otherPayments"; // OTHER (e.g. Scan to Pay), house accounts, rewards, …
  }
}

export type ToastDay = Record<AmountField, bigint> & {
  /** How many orders were added up. */
  orders: number;
  /** Menu item sales, when the POS gives them (for theoretical usage). */
  items?: PosItemSale[];
  /** Payments minus what was owed. */
  difference: bigint;
};

const zero = (): Record<AmountField, bigint> => ({
  netSales: 0n,
  serviceCharges: 0n,
  refunds: 0n,
  tax: 0n,
  tips: 0n,
  giftCardSales: 0n,
  card: 0n,
  cash: 0n,
  giftRedeemed: 0n,
  otherPayments: 0n,
  fees: 0n,
});

/**
 * Adds up one business day: the day's orders, plus the payments refunded that day (from
 * Toast's payments list, which can belong to orders of earlier days).
 *
 * - Voided or deleted orders and checks, and voided items, are left out.
 * - Items: gift card sales (deferred) apart; everything else is net sales (after discounts).
 * - Service charges: gratuities are tips owed to staff; cash rounding is left to over/short.
 * - Payments by type, tip included (Toast's amount excludes it); card payments that failed or
 *   were voided are left out.
 * - Refunds made that day: sales and the payment's type go down, and so do tips.
 */
export function toastDayTotals(orders: readonly ToastOrder[], refundedPayments: readonly ToastPayment[] = []): ToastDay {
  const t = zero();
  let count = 0;
  for (const order of orders) {
    if (order.voided || order.deleted) continue;
    count++;
    for (const check of order.checks ?? []) {
      if (check.voided || check.deleted) continue;
      t.tax += toCents(check.taxAmount);
      for (const s of check.selections ?? []) {
        if (s.voided) continue;
        if (s.deferred) t.giftCardSales += toCents(s.price);
        else t.netSales += toCents(s.price);
      }
      for (const c of check.appliedServiceCharges ?? []) {
        if (String(c.serviceChargeCategory ?? "").toUpperCase() === "CASH_ROUNDING") continue;
        if (c.gratuity) t.tips += toCents(c.chargeAmount);
        else t.serviceCharges += toCents(c.chargeAmount);
      }
      for (const p of check.payments ?? []) {
        if (!paymentCounts(p)) continue;
        // Toast's amount excludes the tip, but the guest paid both.
        const tip = toCents(p.tipAmount);
        t[paymentField(p.type)] += toCents(p.amount) + tip;
        t.tips += tip;
      }
    }
  }
  for (const p of refundedPayments) {
    const amount = toCents(p.refund?.refundAmount);
    const tip = toCents(p.refund?.tipRefundAmount);
    t.refunds += amount;
    t.tips -= tip;
    t[paymentField(p.type)] -= amount + tip;
  }
  return { ...t, orders: count, difference: paid(t) - owed(t) };
}

/**
 * The day's menu item sales: quantity and net sales (after discounts) per item, from the same orders as the totals.
 * Voided items, orders and checks and gift card sales (deferred) are left out. Refunds aren't split back to items.
 */
export function toastItemSales(orders: readonly ToastOrder[]): PosItemSale[] {
  const sales: PosItemSale[] = [];
  for (const order of orders) {
    if (order.voided || order.deleted) continue;
    for (const check of order.checks ?? []) {
      if (check.voided || check.deleted) continue;
      for (const s of check.selections ?? []) {
        if (s.voided || s.deferred) continue;
        const name = (s.displayName ?? "").trim() || "Unnamed item";
        sales.push({ posItemId: posItemKey(s.item?.guid, name), name, quantityMilli: quantityMilli(s.quantity) ?? 0n, netCents: toCents(s.price) });
      }
    }
  }
  return mergeItemSales(sales);
}

/** Why a day can't be recorded as it is, or null. A few cents off go to cash over/short. */
export function toastDayProblem(d: ToastDay): string | null {
  const abs = d.difference < 0n ? -d.difference : d.difference;
  if (abs <= MAX_OVER_SHORT_CENTS) return null;
  const dollars = (n: bigint) => `$${(Number(n) / 100).toFixed(2)}`;
  return (
    `payments and sales differ by ${dollars(abs)}, more than the ${dollars(MAX_OVER_SHORT_CENTS)} allowed. ` +
    "Check for open (unpaid) checks in the POS, then fetch the day again."
  );
}

/** "2026-12-14" → "20261214", Toast's business date. */
export function businessDateParam(date: string): string {
  return date.replaceAll("-", "");
}

/** Today's date ("YYYY-MM-DD") where the shops are. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The day before a "YYYY-MM-DD" date, or after it with +1. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Every date from `from` to `to`, both included (empty if to is before from). */
export function datesFrom(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * A POS location ID: a restaurant GUID like 3f2504e0-4f89-11d3-9a0c-0305e82c3301 (kept in lower
 * case), or a Square location ID like L8GBZ6QJ8B7A1 (kept as typed).
 */
export function readToastGuid(text: string): string | null | "invalid" {
  const raw = text.trim();
  if (raw === "") return null;
  const s = raw.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)) return s;
  return isSquareLocationId(raw) ? raw : "invalid";
}

/** One organization's Toast connection, as saved on its Toast tab (see toast-sync.ts). */
export type ToastSettings = {
  provider?: "TOAST";
  host: string;
  clientId: string;
  clientSecret: string;
  /** Where the shops are, for "yesterday". */
  timeZone: string;
};


/**
 * Toast's API address as typed ("ws-api.toasttab.com" or "https://…/"), or null. Only Toast's
 * own servers (https, a name ending in toasttab.com), so the credentials can't be sent anywhere
 * else. `allowLocal` (development only) also accepts a test server on this computer.
 */
export function readToastHost(raw: string, opts: { allowLocal?: boolean } = {}): string | null {
  let host = raw.trim().replace(/\/+$/, "").toLowerCase();
  if (!host) return null;
  if (!/^https?:\/\//.test(host)) host = `https://${host}`;
  if (opts.allowLocal && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return host;
  const m = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)$/.exec(host);
  if (!m || !(m[1] === "toasttab.com" || m[1].endsWith(".toasttab.com"))) return null;
  return host;
}

/** Whether `zone` is a real time zone name, e.g. America/Chicago. */
export function isTimeZone(zone: string): boolean {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** US time zones offered on the Toast tab. */
export const US_TIME_ZONES: { value: string; label: string }[] = [
  { value: "America/New_York", label: "Eastern" },
  { value: "America/Chicago", label: "Central" },
  { value: "America/Denver", label: "Mountain" },
  { value: "America/Phoenix", label: "Arizona (no daylight saving)" },
  { value: "America/Los_Angeles", label: "Pacific" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
];

/** A Square connection: one access token, always sent to Square's own API address. */
export type SquareSettings = { provider: "SQUARE"; host: string; accessToken: string; timeZone: string };

/** Either kind of POS connection, as saved on Settings → POS Connection. */
export type PosSettings = ToastSettings | SquareSettings;

export type PosProviderName = "TOAST" | "SQUARE";

export type ToastConnectionText = {
  /** "SQUARE", or anything else for the POS signed in to with a client ID and secret. */
  provider?: string;
  apiHost: string;
  clientId: string;
  clientSecret: string;
  accessToken?: string;
  timeZone: string;
};
export type ToastConnectionValues =
  | {
      provider: "TOAST";
      apiHost: string;
      /** null = keep the one already saved. */
      clientId: string | null;
      clientSecret: string | null;
      timeZone: string;
    }
  | {
      provider: "SQUARE";
      apiHost: string;
      /** null = keep the one already saved. */
      accessToken: string | null;
      timeZone: string;
    };

/** The shops' time zone as chosen, or why it can't be used. No time zone is assumed. */
function readTimeZone(raw: string): { timeZone: string } | { error: string } {
  const timeZone = raw.trim();
  if (!timeZone) return { error: "Choose the shops' time zone." };
  if (!isTimeZone(timeZone)) return { error: `"${timeZone}" isn't a time zone, e.g. America/Chicago.` };
  return { timeZone };
}

/**
 * Checks the POS connection typed in on Settings → POS Connection. An empty client ID, secret or
 * access token keeps the one already saved (they are never shown again), so they're only required
 * the first time. `saved.hasCredentials` must be false when the saved ones are for the other kind of POS.
 */
export function readToastConnection(
  text: ToastConnectionText,
  saved: { hasCredentials: boolean },
  opts: { allowLocal?: boolean } = {},
): { values: ToastConnectionValues } | { error: string } {
  if (text.provider === "SQUARE") {
    const accessToken = (text.accessToken ?? "").trim();
    if (!saved.hasCredentials && !accessToken) return { error: "Paste the production access token from Square's Developer Console." };
    if (/\s/.test(accessToken)) return { error: "The access token has no spaces: copy it again from Square." };
    if (accessToken && (accessToken.length < 20 || accessToken.length > 500)) {
      return { error: "That doesn't look like a whole access token: copy it again from Square." };
    }
    const zone = readTimeZone(text.timeZone);
    if ("error" in zone) return zone;
    return { values: { provider: "SQUARE", apiHost: SQUARE_HOST, accessToken: accessToken || null, timeZone: zone.timeZone } };
  }
  const apiHost = readToastHost(text.apiHost, opts);
  if (!apiHost) return { error: "Type the API hostname exactly as your POS shows it (only the POS's own addresses are allowed)." };
  const clientId = text.clientId.trim();
  const clientSecret = text.clientSecret.trim();
  if (!saved.hasCredentials) {
    if (!clientId) return { error: "Type the client ID from your POS." };
    if (!clientSecret) return { error: "Type the client secret from your POS." };
  }
  if (/\s/.test(clientId) || /\s/.test(clientSecret)) {
    return { error: "The client ID and secret have no spaces: copy them again from your POS." };
  }
  if (clientId.length > 200 || clientSecret.length > 500) {
    return { error: "That client ID or secret is too long: copy it again from your POS." };
  }
  // No time zone is assumed: each company chooses where its shops are.
  const zone = readTimeZone(text.timeZone);
  if ("error" in zone) return zone;
  return {
    values: { provider: "TOAST", apiHost, clientId: clientId || null, clientSecret: clientSecret || null, timeZone: zone.timeZone },
  };
}

// ─── Backfill: the last two years, a chunk at a time ───────────────────────

/** One request's worth of days (at most MAX_SYNC_DAYS in toast-sync.ts). */
export const BACKFILL_CHUNK_DAYS = 31;

/** How far back "Backfill last 2 years" reaches. Days the POS has nothing for count as no sales. */
export const BACKFILL_YEARS = 2;

/**
 * The chunks for "Backfill last 2 years": from the same date `years` years ago up to yesterday
 * (today isn't over), newest first, each at most `size` days. Feb 29 counts back to Feb 28.
 */
export function backfillChunks(
  today: string,
  years = BACKFILL_YEARS,
  size = BACKFILL_CHUNK_DAYS,
): { from: string; to: string }[] {
  const [y, m, d] = today.split("-").map(Number);
  const lastOf = (year: number) => new Date(Date.UTC(year, m, 0)).getUTCDate();
  const start = `${y - years}-${String(m).padStart(2, "0")}-${String(Math.min(d, lastOf(y - years))).padStart(2, "0")}`;
  const end = addDays(today, -1);
  const chunks: { from: string; to: string }[] = [];
  for (let to = end; to >= start; ) {
    const from = addDays(to, -(size - 1)) < start ? start : addDays(to, -(size - 1));
    chunks.push({ from, to });
    to = addDays(from, -1);
  }
  return chunks;
}

/**
 * The shop-days to work through, shop by shop, from where an earlier request ran out of
 * time (`resume` = "<locationId>:<date>", that pair included). Unknown resume: from the start.
 */
export function pairsToDo<S extends { id: string }>(shops: S[], dates: string[], resume?: string): { shop: S; date: string }[] {
  const all = shops.flatMap((shop) => dates.map((date) => ({ shop, date })));
  if (!resume) return all;
  const at = all.findIndex((p) => `${p.shop.id}:${p.date}` === resume);
  return at < 0 ? all : all.slice(at);
}

export type ChunkAnswer = {
  recorded: number;
  already: number;
  closed: number;
  skipped: number;
  /** Shop-days left out, with the reason. */
  leftOut?: { shop: string; date: string; detail: string }[];
  resume?: string;
  error?: string;
};

export type BackfillTotals = {
  recorded: number;
  already: number;
  closed: number;
  skipped: number;
  leftOut: { shop: string; date: string; detail: string }[];
};

export type BackfillOutcome = BackfillTotals & {
  /** Chunks finished. */
  done: number;
  /** Set when it stopped: the chunk (1-based) and why. */
  failed?: { chunk: number; from: string; to: string; error: string };
};

/**
 * Runs the chunks one after another. A chunk that runs out of time carries on from where it
 * stopped (`resume`); a chunk that fails is tried once more from the shop-day that failed, and
 * a second failure stops the backfill (pressing the button again carries on: days in are skipped). `onProgress` gets (chunk, of).
 */
export async function runBackfill(
  chunks: { from: string; to: string }[],
  fetchChunk: (chunk: { from: string; to: string; resume?: string }) => Promise<ChunkAnswer>,
  onProgress: (chunk: number, of: number, totals: BackfillTotals) => void = () => {},
): Promise<BackfillOutcome> {
  const totals: BackfillTotals = { recorded: 0, already: 0, closed: 0, skipped: 0, leftOut: [] };
  const add = (a: ChunkAnswer) => {
    totals.recorded += a.recorded;
    totals.already += a.already;
    totals.closed += a.closed;
    totals.skipped += a.skipped;
    totals.leftOut.push(...(a.leftOut ?? []));
  };
  for (const [i, chunk] of chunks.entries()) {
    onProgress(i + 1, chunks.length, totals);
    let resume: string | undefined;
    let failures = 0;
    for (;;) {
      let answer: ChunkAnswer;
      try {
        answer = await fetchChunk({ ...chunk, ...(resume ? { resume } : {}) });
      } catch {
        answer = { recorded: 0, already: 0, closed: 0, skipped: 0, error: "The request didn't finish (connection lost or timed out)." };
      }
      add(answer);
      const stuck = answer.resume !== undefined && answer.resume === resume && answer.recorded + answer.already + answer.closed + answer.skipped === 0;
      if (answer.error || stuck) {
        failures += 1;
        if (failures > 1) {
          return { ...totals, done: i, failed: { chunk: i + 1, ...chunk, error: answer.error ?? "The POS answered too slowly to make progress." } };
        }
        // Try again from the shop-day that failed (days before it are in).
        if (answer.resume) resume = answer.resume;
        continue;
      }
      if (answer.resume) {
        resume = answer.resume;
        continue;
      }
      break;
    }
  }
  return { ...totals, done: chunks.length };
}
