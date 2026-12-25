/**
 * Finds a bill's vendor, invoice number, dates and total in the text of a PDF (free, no AI).
 * Every field is a guess for a person to check on the review screen; anything not found is null.
 * Money is bigint cents. Pure: no database.
 */

export type ReadBill = {
  vendor: string | null;
  /** The id of a vendor already in Augustan whose name appears in the text. */
  vendorId: string | null;
  reference: string | null;
  issueDate: string | null;
  dueDate: string | null;
  termsDays: number | null;
  total: bigint | null;
  /** Plain notes on how each field was found or why it wasn't. */
  notes: string[];
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const iso = (y: number, m: number, d: number): string | null => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
};

const DATE_PATTERNS: { re: RegExp; read: (m: RegExpMatchArray) => string | null }[] = [
  { re: /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, read: (m) => iso(+m[1], +m[2], +m[3]) },
  { re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/, read: (m) => iso(+m[3], +m[1], +m[2]) },
  {
    re: /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
    read: (m) => iso(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]),
  },
  {
    re: /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i,
    read: (m) => iso(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]),
  },
];

/** The first date in the text (US month/day order for slashes), as YYYY-MM-DD. */
export function findDate(text: string): string | null {
  let best: { at: number; value: string } | null = null;
  for (const p of DATE_PATTERNS) {
    const m = p.re.exec(text);
    if (!m || m.index === undefined) continue;
    const value = p.read(m);
    if (value && (!best || m.index < best.at)) best = { at: m.index, value };
  }
  return best?.value ?? null;
}

const MONEY = /\(?-?\$?\s?(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\)?(?!\d)/g;

/** Every amount on a line, in cents (parentheses or a minus make it negative). */
export function amountsIn(line: string): bigint[] {
  const out: bigint[] = [];
  for (const m of line.matchAll(MONEY)) {
    const cents = BigInt(m[1].replace(/,/g, "")) * 100n + BigInt(m[2]);
    out.push(m[0].startsWith("(") || m[0].includes("-") ? -cents : cents);
  }
  return out;
}

const TOTAL_LABELS: RegExp[] = [
  /\b(amount|balance|total)\s+(now\s+)?due\b/i,
  /\b(invoice|grand|bill)\s+total\b/i,
  /\bplease\s+pay\b/i,
  /^\s*total\b(?!\s*(tax|qty|quantity|items?|units?|weight|discount|savings))/i,
];
const NOT_TOTAL = /\b(sub-?\s*total|past\s+due|previous\s+balance|tax\s+total|total\s+tax)\b/i;

/** The bill's total: the best-labelled amount (later lines win within a label). */
export function findTotal(lines: readonly string[]): { total: bigint; label: string } | null {
  for (const label of TOTAL_LABELS) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!label.test(line)) continue;
      const after = line.slice(line.search(label));
      if (NOT_TOTAL.test(after.slice(0, 30))) continue;
      const here = amountsIn(after);
      const amounts = here.length ? here : amountsIn(lines[i + 1] ?? "");
      const positive = amounts.filter((a) => a > 0n);
      if (positive.length) return { total: positive[positive.length - 1], label: line.trim().slice(0, 60) };
    }
  }
  return null;
}

const REF_LABEL = /\b(?:invoice|inv|bill|document|doc)\.?\s*(?:no\.?|number|num\.?|#|id)\s*[:#.]?\s*/i;
const REF_VALUE = /^#?\s*([A-Z0-9][A-Z0-9\-/.]{0,29})/i;

/** The invoice number: after "Invoice No/#/Number", on the same line or the next. */
export function findReference(lines: readonly string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const m = REF_LABEL.exec(lines[i]);
    if (!m || m.index === undefined) continue;
    const rest = lines[i].slice(m.index + m[0].length);
    const v = REF_VALUE.exec(rest.trim()) ?? (rest.trim() === "" ? REF_VALUE.exec((lines[i + 1] ?? "").trim()) : null);
    const value = v?.[1].replace(/[.\-/]+$/, "");
    if (value && /\d/.test(value) && !/^(date|total|due)$/i.test(value)) return value;
  }
  // "INVOICE 10442" with no "No" or "#".
  for (const line of lines) {
    const m = /^\s*invoice\s*[:#]?\s*([A-Z]{0,4}-?\d{3,20})\s*$/i.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** A labelled date ("Invoice Date: …", "Due Date …"), same line or the next. */
function labelledDate(lines: readonly string[], label: RegExp, skip?: RegExp): string | null {
  for (let i = 0; i < lines.length; i++) {
    const m = label.exec(lines[i]);
    if (!m || m.index === undefined) continue;
    if (skip?.test(lines[i].slice(Math.max(0, m.index - 12), m.index + m[0].length))) continue;
    const rest = lines[i].slice(m.index + m[0].length).split(/\s{3,}/)[0];
    const next = lines[i + 1] ?? "";
    const cols = next.split(/\s{3,}/).map((c) => c.trim()).filter(Boolean);
    // A date that wrapped: "Invoice Date: December 3," with "2026" in the same column below.
    const wrapped = rest.trim() ? cols.map((c) => findDate(`${rest} ${c}`)).find(Boolean) : null;
    const date = findDate(rest) ?? wrapped ?? (findDate(next) && !label.test(next) && !rest.trim() ? findDate(next) : null);
    if (date) return date;
  }
  return null;
}

/** "Net 30", "Net 15 days", "Due in 10 days" → days. "Due on receipt" → 0. */
export function findTerms(lines: readonly string[]): number | null {
  for (const line of lines) {
    const m = /\bnet\s*(\d{1,3})\b/i.exec(line) ?? /\bdue\s+(?:in|within)\s+(\d{1,3})\s+days\b/i.exec(line);
    if (m && +m[1] <= 180) return +m[1];
    if (/\b(due\s+(up)?on\s+receipt|cod|cash\s+on\s+delivery)\b/i.test(line)) return 0;
  }
  return null;
}

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const normal = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|ltd|co|corp|corporation|company|the)\b/g, " ").replace(/\s+/g, " ").trim();

/**
 * A vendor already in Augustan whose name appears in the text (the longest name wins, so
 * "Fresh Dairy Supply" beats "Fresh Dairy"). Names of under 4 letters are ignored.
 */
export function matchVendor<V extends { id: string; name: string }>(text: string, vendors: readonly V[]): V | null {
  const hay = ` ${normal(text)} `;
  let best: V | null = null;
  let bestLen = 0;
  for (const v of vendors) {
    const n = normal(v.name);
    if (n.replace(/ /g, "").length < 4) continue;
    if (hay.includes(` ${n} `) && n.length > bestLen) {
      best = v;
      bestLen = n.length;
    }
  }
  return best;
}

const NOT_A_NAME = /\b(invoice|statement|bill\s+to|ship\s+to|sold\s+to|remit|page\s+\d|date|terms|due|total|phone|fax|tel|www\.|https?:|@|p\.?o\.?\s*box|customer|account)\b/i;
const ADDRESSY = /^\d+\s+\S+|\b[A-Z]{2}\s+\d{5}(-\d{4})?\b|\(\d{3}\)\s*\d{3}-\d{4}|\d{3}[-.]\d{3}[-.]\d{4}/;

/** A guess at the vendor's name: the first line near the top that looks like a business name. */
export function guessVendorName(lines: readonly string[], ownNames: readonly string[]): string | null {
  const own = ownNames.map(normal).filter(Boolean);
  for (const raw of lines.slice(0, 12)) {
    // Columns: the left part of the line is usually the letterhead.
    const line = raw.split(/\s{3,}/)[0].trim();
    if (line.length < 3 || line.length > 60 || !/[a-z]{2}/i.test(line)) continue;
    if (NOT_A_NAME.test(line) || ADDRESSY.test(line) || amountsIn(line).length) continue;
    if (own.some((o) => normal(line) === o || normal(line).includes(o))) continue;
    if (/^[^a-z]*$/i.test(line)) continue;
    return line.replace(/[,:;]+$/, "");
  }
  return null;
}

/** Reads a bill from its text lines. `vendors` are the organization's vendors; `ownNames` its companies (the bill-to). */
export function readBillText<V extends { id: string; name: string }>(lines: readonly string[], vendors: readonly V[], ownNames: readonly string[]): ReadBill {
  const notes: string[] = [];
  const clean = lines.map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() !== "");
  const text = clean.join("\n");

  const known = matchVendor(text, vendors);
  const vendor = known?.name ?? guessVendorName(clean, ownNames);
  if (known) notes.push(`Vendor: ${known.name} is named on the bill.`);
  else if (vendor) notes.push(`Vendor: "${vendor}" is a guess from the top of the bill (not one of your vendors yet).`);
  else notes.push("Vendor: not found.");

  const reference = findReference(clean);
  notes.push(reference ? `Invoice number: ${reference}.` : "Invoice number: not found.");

  const issueDate =
    labelledDate(clean, /\b(invoice|bill|document|inv\.?|order)\s+date\b|\bdate\s+of\s+invoice\b|\bdated\b/i) ??
    labelledDate(clean, /\bdate\b\s*:?/i, /\b(due|ship|delivery|order|payment|print|statement)\s+date\b/i);
  const termsDays = findTerms(clean);
  let dueDate = labelledDate(clean, /\b(due\s+date|payment\s+due|date\s+due|due\s+by|pay\s+by|due)\b/i);
  if (dueDate && issueDate && dueDate < issueDate) dueDate = null;
  if (!dueDate && issueDate && termsDays !== null) {
    dueDate = addDays(issueDate, termsDays);
    notes.push(`Due date: ${termsDays === 0 ? "on receipt" : `net ${termsDays}`} from the bill date.`);
  }
  if (!issueDate) notes.push("Bill date: not found.");

  const found = findTotal(clean);
  if (found) notes.push(`Total: from "${found.label}".`);
  else notes.push("Total: not found.");

  return { vendor, vendorId: known?.id ?? null, reference, issueDate, dueDate, termsDays, total: found?.total ?? null, notes };
}

/** How a bill was read: its PDF's text (free), the AI (paid, AI mode only), or not at all. */
export type ReadMethod = "pdf-text" | "ai" | "none";

/** What's kept on the document (JSON has no bigint, so the total is text). */
export type StoredRead = Omit<ReadBill, "total"> & { method: ReadMethod; total: string | null; aiCost?: string | null };

export const toStored = (r: ReadBill, method: ReadMethod, aiCost?: string | null): StoredRead => ({ ...r, method, total: r.total?.toString() ?? null, ...(aiCost ? { aiCost } : {}) });

/** Reads it back, trusting nothing: wrong types become null. */
export function fromStored(v: unknown): (Omit<StoredRead, "total"> & { total: bigint | null }) | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === "string" && o[k] !== "" ? (o[k] as string) : null);
  const date = (k: string) => (str(k) && /^\d{4}-\d{2}-\d{2}$/.test(str(k)!) ? str(k) : null);
  const method: ReadMethod = o.method === "pdf-text" || o.method === "ai" ? o.method : "none";
  return {
    method,
    vendor: str("vendor"),
    vendorId: str("vendorId"),
    reference: str("reference"),
    issueDate: date("issueDate"),
    dueDate: date("dueDate"),
    termsDays: typeof o.termsDays === "number" ? o.termsDays : null,
    total: str("total") && /^-?\d{1,15}$/.test(str("total")!) ? BigInt(str("total")!) : null,
    notes: Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === "string").slice(0, 12) : [],
    aiCost: str("aiCost"),
  };
}

/** What the AI read from a photo or scan, in the same shape (no due date or terms: those come from the vendor). */
export function fromAi<V extends { id: string; name: string }>(d: { vendor: string; date: string | null; total: bigint | null; reference: string }, vendors: readonly V[]): ReadBill {
  const known = d.vendor ? (vendors.find((v) => normal(v.name) === normal(d.vendor)) ?? matchVendor(d.vendor, vendors)) : null;
  const vendor = known?.name ?? (d.vendor.trim() || null);
  return {
    vendor,
    vendorId: known?.id ?? null,
    reference: d.reference.trim() || null,
    issueDate: d.date,
    dueDate: null,
    termsDays: null,
    total: d.total !== null && d.total > 0n ? d.total : null,
    notes: ["Read by the AI from the picture: check every field."],
  };
}

export type ReviewInput = { contactId: string; newVendor: string; reference: string; issueDate: string; dueDate: string; total: string; accountId: string; locationId: string; description: string };
export type Review = { contactId: string | null; newVendor: string | null; reference: string | null; issueDate: string; dueDate: string; total: bigint; accountId: string; locationId: string | null; description: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Checks the review form before a draft bill is made from it. */
export function readReview(f: ReviewInput): Review | { error: string } {
  const contactId = UUID.test(f.contactId) ? f.contactId : null;
  const newVendor = f.newVendor.trim().replace(/\s+/g, " ").slice(0, 120) || null;
  if (!contactId && !newVendor) return { error: "Choose the vendor, or type a new vendor's name." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.issueDate) || !iso(+f.issueDate.slice(0, 4), +f.issueDate.slice(5, 7), +f.issueDate.slice(8, 10))) return { error: "Choose the bill date." };
  if (f.dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(f.dueDate) || f.dueDate < f.issueDate)) return { error: "The due date can't be before the bill date." };
  const t = f.total.replace(/[$,\s]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return { error: "Type the total, e.g. 535.00." };
  const [whole, cents = ""] = t.split(".");
  const total = BigInt(whole) * 100n + BigInt(cents.padEnd(2, "0"));
  if (total <= 0n) return { error: "The total must be more than $0.00." };
  if (!UUID.test(f.accountId)) return { error: "Choose what the bill was for (the account)." };
  return {
    contactId,
    newVendor: contactId ? null : newVendor,
    reference: f.reference.trim().slice(0, 60) || null,
    issueDate: f.issueDate,
    dueDate: f.dueDate,
    total,
    accountId: f.accountId,
    locationId: UUID.test(f.locationId) ? f.locationId : null,
    description: f.description.trim().slice(0, 200) || "From the scanned bill",
  };
}
