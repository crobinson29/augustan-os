/**
 * Reading what a person types into exact inputs for the financial tools:
 * periods ("last month", "July 2026", "Q3"), shops ("Lakeside", "S4") and percentage
 * changes ("+5%"). Used by the calculators page now and the chat command center later.
 *
 * Pure functions (no database), tested in tests/tool-inputs.test.ts. Every function
 * either returns a clear answer or a plain-English error; it never guesses silently.
 */
import { isWholeMonth } from "./calculators";

export type Period = { from: string; to: string; label: string };
export type InputError = { error: string };

export const isInputError = (v: unknown): v is InputError =>
  typeof v === "object" && v !== null && "error" in v;

const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => Date.UTC(y, m, d);
const monthNames = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "July 2026" for a whole month. */
function monthLabel(y: number, m: number): string {
  return new Date(utc(y, m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function wholeMonth(y: number, m: number): Period {
  return { from: day(utc(y, m, 1)), to: day(utc(y, m + 1, 0)), label: monthLabel(y, m) };
}

/** A real calendar date "2026-07-31", or null. */
function validDay(text: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(utc(y, m, d));
  return date.getUTCMonth() === m && date.getUTCDate() === d ? text : null;
}

/** Which month a name like "jul" or "September" means (0–11), or null. */
function monthIndex(word: string): number | null {
  if (word.length < 3) return null;
  const i = monthNames.findIndex((name) => name.startsWith(word));
  return i < 0 ? null : i;
}

const PERIOD_HELP =
  'Try "last month", "July 2026", "2026-07", "Q3 2026", "last 3 months", "this year" or "2026-07-01 to 2026-07-31".';

/**
 * Reads a period. `today` decides what "last month" or a month without a year means:
 * a month name with no year is its most recent occurrence ("July" in December 2026 is
 * July 2026; "December" in March 2026 is December 2025).
 * Returns null for empty text, so callers can use their own default.
 */
export function parsePeriod(input: string, today: Date): Period | InputError | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ").replace(/^(in|for|during|over) /, "");
  if (text === "") return null;
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const todayText = day(today.getTime());

  // Ranges: "2026-07-01 to 2026-07-31", "from 2026-07-01 to 2026-07-31", "… - …"
  const range = /^(?:from )?(\d{4}-\d{2}-\d{2})\s*(?:to|until|through|–|-)\s*(\d{4}-\d{2}-\d{2})$/.exec(text);
  if (range) {
    const [from, to] = [validDay(range[1]), validDay(range[2])];
    if (!from || !to) return { error: "One of those dates isn't a real date." };
    if (to < from) return { error: "The end date is before the start date." };
    return { from, to, label: isWholeMonth(from, to) ? monthLabel(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1) : `${from} to ${to}` };
  }
  const single = validDay(text);
  if (single) return { from: single, to: single, label: single };
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { error: `${input.trim()} isn't a real date.` };

  // "2026-07"
  const ym = /^(\d{4})-(\d{2})$/.exec(text);
  if (ym) {
    const mm = Number(ym[2]) - 1;
    if (mm < 0 || mm > 11) return { error: `${input.trim()} isn't a real month.` };
    return wholeMonth(Number(ym[1]), mm);
  }

  // A whole year: "2026"
  if (/^\d{4}$/.test(text)) {
    const yy = Number(text);
    return { from: `${yy}-01-01`, to: `${yy}-12-31`, label: String(yy) };
  }

  // Words relative to today.
  if (text === "today") return { from: todayText, to: todayText, label: "Today" };
  if (text === "yesterday") {
    const d = day(today.getTime() - 86_400_000);
    return { from: d, to: d, label: "Yesterday" };
  }
  if (text === "this month" || text === "month to date") {
    return { from: day(utc(y, m, 1)), to: todayText, label: `${monthLabel(y, m).split(" ")[0]} so far` };
  }
  if (text === "last month" || text === "previous month") return wholeMonth(y, m - 1);
  if (text === "this year" || text === "ytd" || text === "year to date") {
    return { from: `${y}-01-01`, to: todayText, label: `${y} so far` };
  }
  if (text === "last year" || text === "previous year") return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: String(y - 1) };

  // "last 3 months": the three whole months before this one.
  const lastN = /^(?:last|past|previous) (\d{1,2}) months$/.exec(text);
  if (lastN) {
    const n = Number(lastN[1]);
    if (n < 1 || n > 36) return { error: "Choose between 1 and 36 months." };
    return { from: day(utc(y, m - n, 1)), to: day(utc(y, m, 0)), label: `Last ${n} months` };
  }

  // Quarters: "Q3 2026", "q3" (most recent Q3 that has started).
  const quarter = /^q([1-4])(?: (\d{4}))?$/.exec(text);
  if (quarter) {
    const q = Number(quarter[1]) - 1;
    const qy = quarter[2] ? Number(quarter[2]) : q * 3 > m ? y - 1 : y;
    return { from: day(utc(qy, q * 3, 1)), to: day(utc(qy, q * 3 + 3, 0)), label: `Q${q + 1} ${qy}` };
  }

  // Month names: "july", "jul 2026", "july of 2026"
  const named = /^([a-z]+)(?: (?:of )?(\d{4}))?$/.exec(text);
  if (named) {
    const mm = monthIndex(named[1]);
    if (mm !== null) {
      const my = named[2] ? Number(named[2]) : mm > m ? y - 1 : y;
      return wholeMonth(my, mm);
    }
  }

  return { error: `I couldn't read "${input.trim()}" as a period. ${PERIOD_HELP}` };
}

export type ShopOption = { id: string; name: string; code: string | null };

/**
 * Finds a shop by code ("S4"), name ("Lakeside") or the start of a name ("lake").
 * Returns null for empty text (meaning: all shops). Refuses to guess between two shops.
 */
export function parseShop<T extends ShopOption>(input: string, shops: readonly T[]): T | InputError | null {
  const text = input.trim().toLowerCase().replace(/^the /, "").replace(/ (shop|store|location)$/, "");
  if (text === "" || text === "all" || text === "all shops") return null;
  const exact = shops.find((s) => s.code?.toLowerCase() === text || s.name.toLowerCase() === text);
  if (exact) return exact;
  const partial = shops.filter((s) => s.name.toLowerCase().startsWith(text) || s.name.toLowerCase().includes(` ${text}`));
  if (partial.length === 1) return partial[0];
  const names = shops.map((s) => (s.code ? `${s.name} (${s.code})` : s.name)).join(", ");
  if (partial.length > 1) {
    return { error: `"${input.trim()}" could mean ${partial.map((s) => s.name).join(" or ")}. Which one?` };
  }
  return { error: `There's no shop called "${input.trim()}". The shops are: ${names}.` };
}

/**
 * Reads a list of shops: "Lakeside, Mall", "S1 and S4", "Downtown vs Riverside". Empty,
 * "all" or "all shops" means every shop. Each name is read like parseShop; the same shop
 * twice counts once. At least two shops are needed to compare.
 */
export function parseShops<T extends ShopOption>(input: string, shops: readonly T[]): T[] | InputError {
  const text = input.trim();
  if (text === "" || /^(?:all|all shops|every shop|each shop)$/i.test(text)) return [...shops];
  const parts = text.split(/\s*(?:,|;|&|\band\b|\bvs\.?|\bversus\b|\bwith\b)\s*/i).filter((p) => p.trim() !== "");
  const found: T[] = [];
  for (const part of parts) {
    const shop = parseShop(part, shops);
    if (shop === null) return [...shops];
    if (isInputError(shop)) return shop;
    if (!found.includes(shop)) found.push(shop);
  }
  if (found.length < 2) return { error: "Name at least two shops to compare, e.g. \"Lakeside, Mall\", or leave it empty for all shops." };
  return found;
}

/**
 * Reads a percentage change into basis points: "+5%" → 500, "-10" → -1000, "2.5%" → 250.
 * Empty means no change (0). Changes below -100% or above +1000% are refused.
 */
export function parsePercentChange(input: string): number | InputError {
  const text = input.trim().replace(/\s+/g, "");
  if (text === "") return 0;
  const match = /^([+-]?)(\d{1,4})(?:\.(\d{1,2}))?%?$/.exec(text);
  if (!match) return { error: `"${input.trim()}" isn't a percentage. Write it like 5%, -10% or 2.5%.` };
  const bps = (Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"))) * (match[1] === "-" ? -1 : 1);
  if (bps < -10_000) return { error: "A change can't go below -100%." };
  if (bps > 100_000) return { error: "That's more than a 1,000% change. Is that right? Try a smaller number." };
  return bps;
}
