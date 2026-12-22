/**
 * AP automation (Module 3): the rules for bills, pure (no database here).
 * - Duplicates: the same vendor invoice number twice is refused; the same vendor and total
 *   within SIMILAR_DAYS needs a "record anyway".
 * - Bill approval (off by default): someone other than the person who entered it records it.
 * - Aging and the payment run.
 * - Recurring bills: which dates are due.
 * - Reading a vendor's bill file (CSV): one bill per vendor + invoice number.
 */
import { findColumn, parseCsv } from "@/lib/csv";
import { parseImportAmount, parseImportDate } from "@/modules/finance/imports";

export const SIMILAR_DAYS = 10;

const DAY_MS = 86_400_000;

/** A vendor's invoice number compared without case, spaces or leading "#". */
export function normalizeRef(ref: string | null | undefined): string {
  return (ref ?? "").toLowerCase().replace(/^#/, "").replace(/\s+/g, "");
}

export type BillLike = {
  id: string;
  contactId: string;
  reference: string | null;
  total: bigint;
  issueDate: Date;
  status: string;
};

/** Recorded bills that this one may repeat: `exact` (same invoice number) or `similar`. */
export function billDuplicates<T extends BillLike>(bill: BillLike, others: readonly T[]): { exact: T | null; similar: T[] } {
  const live = others.filter((o) => o.id !== bill.id && o.contactId === bill.contactId && (o.status === "OPEN" || o.status === "PAID"));
  const ref = normalizeRef(bill.reference);
  const exact = ref ? (live.find((o) => normalizeRef(o.reference) === ref) ?? null) : null;
  const similar = live.filter(
    (o) => o !== exact && o.total === bill.total && Math.abs(o.issueDate.getTime() - bill.issueDate.getTime()) <= SIMILAR_DAYS * DAY_MS,
  );
  return { exact, similar };
}

/** Why this person can't record (approve) a bill waiting for approval, or null. */
export function whyNotApproveBill(bill: { submittedById: string | null; status: string }, userId: string, role: string): string | null {
  if (bill.status !== "DRAFT") return "This bill is already recorded.";
  if (role !== "OWNER" && role !== "ADMIN") return "Only admins and owners approve bills.";
  if (bill.submittedById === userId) return "Someone else must approve a bill you entered.";
  return null;
}

export type AgingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";
export const AGING_BUCKETS: { key: AgingBucket; label: string }[] = [
  { key: "current", label: "Not due yet" },
  { key: "1-30", label: "1–30 days late" },
  { key: "31-60", label: "31–60 days late" },
  { key: "61-90", label: "61–90 days late" },
  { key: "90+", label: "Over 90 days late" },
];

export function agingBucket(dueDate: Date, today: Date): AgingBucket {
  const late = Math.floor((today.getTime() - dueDate.getTime()) / DAY_MS);
  if (late <= 0) return "current";
  if (late <= 30) return "1-30";
  if (late <= 60) return "31-60";
  if (late <= 90) return "61-90";
  return "90+";
}

/** What's owed per aging bucket, in total and per vendor (biggest first). */
export function agingSummary(
  bills: readonly { vendor: string; dueDate: Date; balance: bigint }[],
  today: Date,
): { totals: Record<AgingBucket, bigint>; total: bigint; vendors: { vendor: string; totals: Record<AgingBucket, bigint>; total: bigint }[] } {
  const empty = (): Record<AgingBucket, bigint> => ({ current: 0n, "1-30": 0n, "31-60": 0n, "61-90": 0n, "90+": 0n });
  const totals = empty();
  const byVendor = new Map<string, Record<AgingBucket, bigint>>();
  for (const b of bills) {
    const bucket = agingBucket(b.dueDate, today);
    totals[bucket] += b.balance;
    const v = byVendor.get(b.vendor) ?? empty();
    v[bucket] += b.balance;
    byVendor.set(b.vendor, v);
  }
  const sum = (t: Record<AgingBucket, bigint>) => Object.values(t).reduce((a, b) => a + b, 0n);
  const vendors = [...byVendor].map(([vendor, t]) => ({ vendor, totals: t, total: sum(t) })).sort((a, b) => (b.total > a.total ? 1 : b.total < a.total ? -1 : a.vendor.localeCompare(b.vendor)));
  return { totals, total: sum(totals), vendors };
}

// ─── Recurring bills ────────────────────────────────────────────────────────

/** The same day `dayOfMonth` in the month after `date`. */
export function nextMonthly(date: Date, dayOfMonth: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, dayOfMonth));
}

/** The first date on or after `from` that falls on `dayOfMonth`. */
export function firstOccurrence(from: Date, dayOfMonth: number): Date {
  const same = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), dayOfMonth));
  return same >= from ? same : nextMonthly(same, dayOfMonth);
}

/**
 * The bill dates that have come (on or before `today`), oldest first, and the next date
 * after them. At most `max` at once, so a long-paused bill can't flood the books.
 */
export function dueOccurrences(nextDate: Date, dayOfMonth: number, today: Date, max = 12): { dates: Date[]; next: Date } {
  const dates: Date[] = [];
  let next = nextDate;
  while (next <= today && dates.length < max) {
    dates.push(next);
    next = nextMonthly(next, dayOfMonth);
  }
  return { dates, next };
}

export function readDayOfMonth(text: string): number | { error: string } {
  const n = Number(text.trim());
  if (!Number.isInteger(n) || n < 1 || n > 28) return { error: "Choose a day from 1 to 28, so every month has it." };
  return n;
}

// ─── Bill files (CSV) ───────────────────────────────────────────────────────

export const billFields = [
  { key: "vendor", label: "Vendor", required: true, names: ["vendor", "vendor name", "supplier", "supplier name", "payee", "distributor"] },
  { key: "reference", label: "Invoice number", required: true, names: ["invoice number", "invoice #", "invoice no", "invoice", "inv #", "bill number", "reference", "ref", "document number"] },
  { key: "date", label: "Invoice date", required: true, names: ["invoice date", "date", "bill date", "document date", "ship date", "delivery date"] },
  { key: "dueDate", label: "Due date", required: false, names: ["due date", "due", "payment due"] },
  { key: "description", label: "Description", required: false, names: ["description", "item", "item description", "product", "product description", "memo"] },
  { key: "amount", label: "Amount", required: true, names: ["amount", "line total", "extended price", "ext price", "extended amount", "total", "invoice total", "net amount"] },
  { key: "account", label: "Account", required: false, names: ["account", "gl account", "gl code", "account code", "category", "expense account"] },
  { key: "shop", label: "Shop", required: false, names: ["shop", "location", "store", "store number", "site", "ship to"] },
] as const;

export type BillField = (typeof billFields)[number]["key"];
export type BillMapping = Record<BillField, number>;

export function guessBillMapping(headers: readonly string[]): BillMapping {
  const used = new Set<number>();
  const mapping = {} as BillMapping;
  for (const f of billFields) {
    let found = -1;
    for (const name of f.names) {
      const i = findColumn(headers, [name]);
      if (i >= 0 && !used.has(i)) {
        found = i;
        break;
      }
    }
    if (found >= 0) used.add(found);
    mapping[f.key] = found;
  }
  return mapping;
}

export type FileBill = {
  vendor: string;
  reference: string;
  date: string;
  dueDate: string | null;
  shop: string | null;
  lines: { description: string; amount: bigint; account: string | null }[];
  total: bigint;
  /** File rows (1 = the first row after the headers). */
  rows: number[];
};

/**
 * Reads a bill file: each row a bill line; rows with the same vendor and invoice number
 * make one bill. Rows with problems are left out and listed. Amounts may be negative
 * (credits) as long as each bill's total is above zero.
 */
export function readBillFile(
  text: string,
  currency: string,
  mapping?: BillMapping,
): { headers: string[]; mapping: BillMapping; bills: FileBill[]; problems: string[] } | { error: string } {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length < 2) return { error: "The file needs a header row and at least one bill line." };
  const headers = rows[0];
  const map = mapping ?? guessBillMapping(headers);
  const missing = billFields.filter((f) => f.required && (map[f.key] ?? -1) < 0).map((f) => f.label);
  if (missing.length > 0) return { error: `Couldn't find these columns: ${missing.join(", ")}. Choose them below and read the file again.` };
  const cell = (row: string[], key: BillField) => (map[key] >= 0 ? (row[map[key]] ?? "").trim() : "");
  const problems: string[] = [];
  const byKey = new Map<string, FileBill>();
  rows.slice(1).forEach((row, i) => {
    const n = i + 1;
    const vendor = cell(row, "vendor").replace(/\s+/g, " ");
    const reference = cell(row, "reference");
    const date = parseImportDate(cell(row, "date"));
    const dueText = cell(row, "dueDate");
    const dueDate = dueText ? parseImportDate(dueText) : null;
    const amount = parseImportAmount(cell(row, "amount"), currency);
    if (!vendor) return void problems.push(`Row ${n}: no vendor.`);
    if (!reference) return void problems.push(`Row ${n}: no invoice number.`);
    if (!date) return void problems.push(`Row ${n}: the date "${cell(row, "date")}" isn't a date.`);
    if (dueText && !dueDate) return void problems.push(`Row ${n}: the due date "${dueText}" isn't a date.`);
    if (amount === null) return void problems.push(`Row ${n}: the amount "${cell(row, "amount")}" isn't an amount.`);
    if (amount === 0n) return;
    const key = `${vendor.toLowerCase()}|${normalizeRef(reference)}`;
    const bill = byKey.get(key) ?? { vendor, reference, date, dueDate, shop: cell(row, "shop") || null, lines: [], total: 0n, rows: [] };
    if (bill.date !== date) return void problems.push(`Row ${n}: invoice ${reference} has two dates (${bill.date} and ${date}).`);
    bill.lines.push({ description: cell(row, "description") || `Invoice ${reference}`, amount, account: cell(row, "account") || null });
    bill.total += amount;
    bill.rows.push(n);
    byKey.set(key, bill);
  });
  const bills: FileBill[] = [];
  for (const b of byKey.values()) {
    if (b.total <= 0n) problems.push(`${b.vendor} invoice ${b.reference}: the lines add up to zero or less (a credit), left out.`);
    else if (b.lines.length > 50) problems.push(`${b.vendor} invoice ${b.reference}: more than 50 lines, left out.`);
    else bills.push(b);
  }
  return { headers, mapping: map, bills, problems };
}

/** Finds an account by code ("5000") or name ("Food cost"), without case. */
export function matchAccount<T extends { code: string; name: string }>(text: string | null, accounts: readonly T[]): T | null {
  if (!text) return null;
  const t = text.trim().toLowerCase();
  const code = t.match(/^\d{3,5}/)?.[0];
  return accounts.find((a) => a.code === code) ?? accounts.find((a) => a.name.toLowerCase() === t) ?? accounts.find((a) => `${a.code} ${a.name}`.toLowerCase() === t) ?? null;
}

export type ImportVendor = { id: string; name: string; defaultAccountCode: string | null; paymentTermsDays: number };

export type PlannedBill = {
  vendor: string;
  /** null: a new vendor will be added. */
  contactId: string | null;
  reference: string;
  date: string;
  dueDate: string;
  locationId: string | null;
  lines: { description: string; amount: bigint; accountId: string }[];
  total: bigint;
  /** Why it won't be imported, or null. */
  skip: string | null;
};

function plusDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(d.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Works out what each bill in a file becomes: its vendor (by name, without case; new ones are
 * added), each line's account (the file's Account column, else the vendor's default), its shop,
 * and its due date (the file's, else the vendor's terms). Bills already entered for the same
 * vendor and invoice number are skipped, as are bills with a line whose account isn't known.
 */
export function planBillImport<A extends { id: string; code: string; name: string }, L extends { id: string; name: string; code: string | null }>(
  bills: readonly FileBill[],
  vendors: readonly ImportVendor[],
  accounts: readonly A[],
  findShop: (text: string) => L | undefined,
  existing: ReadonlySet<string>,
): PlannedBill[] {
  const byName = new Map(vendors.map((v) => [v.name.trim().toLowerCase(), v]));
  return bills.map((b) => {
    const vendor = byName.get(b.vendor.toLowerCase()) ?? null;
    const base = { vendor: vendor?.name ?? b.vendor, contactId: vendor?.id ?? null, reference: b.reference, date: b.date, total: b.total };
    const dueDate = b.dueDate ?? plusDays(b.date, vendor?.paymentTermsDays ?? 30);
    const fail = (skip: string): PlannedBill => ({ ...base, dueDate, locationId: null, lines: [], skip });
    if (vendor && existing.has(`${vendor.id}|${normalizeRef(b.reference)}`)) return fail("Already entered.");
    if (b.dueDate && b.dueDate < b.date) return fail("The due date is before the invoice date.");
    let locationId: string | null = null;
    if (b.shop) {
      const shop = findShop(b.shop);
      if (!shop) return fail(`No shop called "${b.shop}".`);
      locationId = shop.id;
    }
    const fallback = vendor?.defaultAccountCode ? accounts.find((a) => a.code === vendor.defaultAccountCode) ?? null : null;
    const lines: PlannedBill["lines"] = [];
    for (const l of b.lines) {
      const account = l.account ? matchAccount(l.account, accounts) : fallback;
      if (!account) {
        return fail(l.account ? `No account "${l.account}".` : "No account: add an Account column, or set the vendor's default account.");
      }
      lines.push({ description: l.description.slice(0, 200), amount: l.amount, accountId: account.id });
    }
    return { ...base, dueDate, locationId, lines, skip: null };
  });
}

// ─── Paying several bills at once ───────────────────────────────────────────

export type PayableBill = { id: string; vendor: string; contactId?: string; number: number | null; reference: string | null; dueDate: Date; balance: bigint; status: string };

/** Checks a "Pay selected" request: each chosen bill must still be open and owe something. */
export function paymentPlan(
  chosenIds: readonly string[],
  bills: readonly PayableBill[],
): { bills: PayableBill[]; total: bigint } | { error: string } {
  const ids = [...new Set(chosenIds)];
  if (ids.length === 0) return { error: "Tick at least one bill to pay." };
  if (ids.length > 100) return { error: "Pay at most 100 bills at a time." };
  const byId = new Map(bills.map((b) => [b.id, b]));
  const chosen: PayableBill[] = [];
  for (const id of ids) {
    const b = byId.get(id);
    if (!b || b.status !== "OPEN" || b.balance <= 0n) return { error: "One of the ticked bills is no longer unpaid. Reload the page and try again." };
    chosen.push(b);
  }
  return { bills: chosen, total: chosen.reduce((t, b) => t + b.balance, 0n) };
}

/** Rows for the payment list CSV (vendor, bill, due date, days late, amount), oldest due first. */
export function paymentListRows(bills: readonly PayableBill[], today: Date, formatAmount: (cents: bigint) => string, billNumber: (n: number | null) => string): string[][] {
  const day = 86_400_000;
  const rows = [...bills].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.vendor.localeCompare(b.vendor));
  return [
    ["Vendor", "Bill", "Vendor's reference", "Due", "Days late", "Amount due"],
    ...rows.map((b) => [
      b.vendor,
      billNumber(b.number),
      b.reference ?? "",
      b.dueDate.toISOString().slice(0, 10),
      String(Math.max(0, Math.floor((today.getTime() - b.dueDate.getTime()) / day))),
      formatAmount(b.balance),
    ]),
  ];
}

export type RecurringRun = { created: number; recorded: number; problems: string[] };

/** "3 bills made, 2 recorded." */
export function runSummary(r: RecurringRun): string {
  if (r.created === 0 && r.problems.length === 0) return "No recurring bills were due.";
  const made = `${r.created} bill${r.created === 1 ? "" : "s"} made`;
  const recorded = r.recorded > 0 ? `, ${r.recorded} recorded in the books` : "";
  return `${made}${recorded}.${r.problems.length ? ` ${r.problems.join(" ")}` : ""}`;
}
