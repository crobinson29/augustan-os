/**
 * Reading bank statements and Toast sales exports into rows Augustan can record.
 * Pure functions (no database), tested in tests/imports.test.ts.
 */
import { findColumn, parseCsv } from "@/lib/csv";
import { parseMoney } from "@/lib/money";

/** Most files people upload are well under this; it keeps a stray huge file out. */
export const MAX_IMPORT_ROWS = 2000;

// ─── Shared helpers ─────────────────────────────────────────────────────────

/**
 * Reads the date formats banks and POS systems use: 2026-12-01, 12/01/2026, 12/1/26.
 * Slashes are read US-style (month first). Returns "YYYY-MM-DD", or null.
 */
export function parseImportDate(input: string): string | null {
  const s = input.trim().split(/[ T]/)[0];
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s))) {
    [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += 2000;
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Reads amounts like "1,234.56", "$1,234.56", "-45.00" and "(45.00)" (accountants'
 * way of writing a negative). Empty cells are zero. Returns cents, or null if unreadable.
 */
export function parseImportAmount(input: string, currency: string): bigint | null {
  let s = input.trim().replace(/[$€£\s]/g, "").replace(/,/g, "");
  if (s === "" || s === "-") return 0n;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  // Exports sometimes add extra zero decimals (12.500); drop them, but never round money.
  s = s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  try {
    const amount = parseMoney(s, currency).amount;
    return negative ? -amount : amount;
  } catch {
    return null;
  }
}

function readTable(text: string): { headers: string[]; body: string[][] } | string {
  const rows = parseCsv(text);
  if (rows.length < 2) return "The file has no rows to import.";
  if (rows.length - 1 > MAX_IMPORT_ROWS) {
    return `The file has more than ${MAX_IMPORT_ROWS} rows. Split it into smaller files.`;
  }
  return { headers: rows[0], body: rows.slice(1) };
}

// ─── Bank statements ────────────────────────────────────────────────────────

export type BankRow = {
  /** Row number in the file (the header is row 1), for messages. */
  line: number;
  date: string;
  description: string;
  /** Cents; above zero = money in, below zero = money out. */
  amount: bigint;
  /** A fingerprint of the row, so the same row is never imported twice. */
  ref: string;
  /** Account code Augustan suggests, or null if it has no idea. */
  suggestedCode: string | null;
};

export type ParseResult<T> = { rows: T[]; problems: string[] } | { error: string };

/**
 * Bank CSVs differ by bank, so the columns are found by name: a date, a description,
 * and either one signed Amount column or separate Debit / Credit (Withdrawal / Deposit).
 */
export function parseBankCsv(text: string, currency: string): ParseResult<BankRow> {
  const table = readTable(text);
  if (typeof table === "string") return { error: table };
  const { headers, body } = table;
  const col = {
    date: findColumn(headers, ["date", "posted date", "posting date", "transaction date", "post date"]),
    description: findColumn(headers, ["description", "memo", "payee", "name", "details", "transaction description"]),
    amount: findColumn(headers, ["amount", "transaction amount"]),
    debit: findColumn(headers, ["debit", "debits", "withdrawal", "withdrawals", "money out"]),
    credit: findColumn(headers, ["credit", "credits", "deposit", "deposits", "money in"]),
  };
  if (col.date < 0 || col.description < 0 || (col.amount < 0 && (col.debit < 0 || col.credit < 0))) {
    return {
      error:
        "Couldn't find the columns. A bank file needs Date, Description, and either Amount or Debit and Credit. " +
        `This file has: ${headers.join(", ")}.`,
    };
  }

  const rows: BankRow[] = [];
  const problems: string[] = [];
  const seen = new Map<string, number>();
  body.forEach((cells, i) => {
    const line = i + 2;
    const date = parseImportDate(cells[col.date] ?? "");
    const description = (cells[col.description] ?? "").replace(/\s+/g, " ").slice(0, 200);
    let amount: bigint | null;
    if (col.amount >= 0) {
      amount = parseImportAmount(cells[col.amount] ?? "", currency);
    } else {
      const out = parseImportAmount(cells[col.debit] ?? "", currency);
      const inn = parseImportAmount(cells[col.credit] ?? "", currency);
      amount = out === null || inn === null ? null : abs(inn) - abs(out);
    }
    if (!date) return problems.push(`Row ${line}: couldn't read the date "${cells[col.date] ?? ""}".`);
    if (amount === null) return problems.push(`Row ${line}: couldn't read the amount.`);
    if (amount === 0n) return problems.push(`Row ${line}: the amount is zero, so it was left out.`);
    if (description.length < 2) return problems.push(`Row ${line}: the description is empty.`);

    // Two identical rows on the same day (e.g. two $5 fees) are both real: number them.
    const key = `${date}|${amount}|${description.toLowerCase()}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    rows.push({
      line,
      date,
      description,
      amount,
      ref: `bank:${key}|${n}`,
      suggestedCode: suggestCategory(description, amount),
    });
  });
  return { rows, problems };
}

const abs = (n: bigint) => (n < 0n ? -n : n);

// ─── OFX / QFX bank files ───────────────────────────────────────────────────

/** The balance the bank printed in the file, to check against the books. */
export type StatementBalance = { date: string; amount: bigint };

/** True when the text is an OFX file (QFX, QBO and OFX downloads all are). */
export function looksLikeOfx(text: string): boolean {
  return /OFXHEADER|<OFX>/i.test(text.slice(0, 2000));
}

/** The value after <TAG>, up to the next tag or line end (OFX 1 leaves tags unclosed). */
function ofxValue(block: string, tag: string): string {
  const match = new RegExp(`<${tag}>([^<\\r\\n]*)`, "i").exec(block);
  return match ? match[1].trim().replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : "";
}

/** OFX dates look like 20261103 or 20261103120000.000[-5:EST]. */
function ofxDate(value: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value);
  return match ? parseImportDate(`${match[1]}-${match[2]}-${match[3]}`) : null;
}

/**
 * Reads an OFX / QFX / QBO statement (the "Quicken" or "QuickBooks" download most
 * banks offer). Each <STMTTRN> is one line; the bank's own id (FITID) makes the
 * fingerprint, so downloading overlapping months never imports a line twice.
 */
export function parseOfx(
  text: string,
  currency: string,
): ({ rows: BankRow[]; problems: string[]; balance: StatementBalance | null }) | { error: string } {
  if (!looksLikeOfx(text)) return { error: "This isn't an OFX or QFX file." };
  const accounts = new Set([...text.matchAll(/<ACCTID>([^<\r\n]*)/gi)].map((m) => m[1].trim()));
  if (accounts.size > 1) {
    return { error: "This file holds more than one account. Download one account at a time." };
  }
  const blocks = [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)].map((m) => m[1]);
  if (blocks.length === 0) return { error: "The file has no transactions to import." };
  if (blocks.length > MAX_IMPORT_ROWS) {
    return { error: `The file has more than ${MAX_IMPORT_ROWS} lines. Download a shorter date range.` };
  }

  const rows: BankRow[] = [];
  const problems: string[] = [];
  const seen = new Map<string, number>();
  blocks.forEach((block, i) => {
    const line = i + 1;
    const date = ofxDate(ofxValue(block, "DTPOSTED"));
    const amount = parseImportAmount(ofxValue(block, "TRNAMT"), currency);
    const name = ofxValue(block, "NAME") || ofxValue(block, "PAYEE");
    const memo = ofxValue(block, "MEMO");
    const description = (name && memo && !name.toLowerCase().includes(memo.toLowerCase()) ? `${name} · ${memo}` : name || memo)
      .replace(/\s+/g, " ")
      .slice(0, 200);
    const fitid = ofxValue(block, "FITID");
    if (!date) return problems.push(`Line ${line}: couldn't read the date.`);
    if (amount === null) return problems.push(`Line ${line}: couldn't read the amount.`);
    if (amount === 0n) return problems.push(`Line ${line}: the amount is zero, so it was left out.`);
    if (description.length < 2) return problems.push(`Line ${line}: the description is empty.`);

    // Without the bank's id, fall back to the same fingerprint a CSV line gets.
    const key = fitid ? `ofx:${fitid}` : `bank:${date}|${amount}|${description.toLowerCase()}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    rows.push({
      line,
      date,
      description,
      amount,
      ref: fitid ? (n === 1 ? key : `${key}|${n}`) : `${key}|${n}`,
      suggestedCode: suggestCategory(description, amount),
    });
  });

  const ledger = /<LEDGERBAL>([\s\S]*?)(?=<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|<\/CCSTMTRS>|$)/i.exec(text)?.[1] ?? "";
  const balanceAmount = ledger ? parseImportAmount(ofxValue(ledger, "BALAMT"), currency) : null;
  const balanceDate = ledger ? ofxDate(ofxValue(ledger, "DTASOF")) : null;
  const balance = balanceAmount !== null && balanceDate ? { date: balanceDate, amount: balanceAmount } : null;
  return { rows, problems, balance };
}

/** Reads a bank download of either kind: OFX / QFX, or CSV. */
export function parseBankFile(
  text: string,
  currency: string,
): ({ rows: BankRow[]; problems: string[]; balance: StatementBalance | null }) | { error: string } {
  if (looksLikeOfx(text)) return parseOfx(text, currency);
  const parsed = parseBankCsv(text, currency);
  return "error" in parsed ? parsed : { ...parsed, balance: null };
}

/**
 * Simple word rules that guess the category for a bank line. The person always sees
 * the guess and can change it before anything is recorded.
 */
const rules: { pattern: RegExp; code: string; when?: "in" | "out" }[] = [
  { pattern: /\btoast\b/i, code: "1100", when: "in" }, // card payouts clear "deposits in transit"
  { pattern: /cash deposit|branch deposit|atm deposit/i, code: "1000", when: "in" },
  { pattern: /sysco|us ?foods|gordon food|restaurant depot|dairy/i, code: "5000" },
  { pattern: /webstaurant|packaging|paper goods|cups/i, code: "5100" },
  { pattern: /gusto|adp|paychex|payroll/i, code: "6000" },
  { pattern: /royalt|marketing fund|brand fund|franchis/i, code: "2500", when: "out" },
  { pattern: /\brent\b|lease|property mgmt|landlord/i, code: "6200" },
  { pattern: /\bcam\b|common area/i, code: "6210" },
  { pattern: /electric|energy|power|water|sewer|gas co|utility|utilities/i, code: "6220" },
  { pattern: /merchant|processing fee|card fee|square fee|stripe fee/i, code: "6300" },
  { pattern: /insurance/i, code: "6500" },
  { pattern: /cpa|accountant|bookkeep|legal|attorney/i, code: "6600" },
  { pattern: /service charge|monthly fee|wire fee|overdraft|bank fee/i, code: "6800" },
  { pattern: /card payment|credit card payment|amex|card autopay/i, code: "2100", when: "out" },
  { pattern: /interest/i, code: "7000", when: "out" },
];

export function suggestCategory(description: string, amount: bigint): string | null {
  const direction = amount > 0n ? "in" : "out";
  const rule = rules.find((r) => r.pattern.test(description) && (!r.when || r.when === direction));
  return rule?.code ?? null;
}

// ─── Toast daily sales ──────────────────────────────────────────────────────

/**
 * Account codes a Toast day is recorded to (food & beverage franchise chart).
 * Debits: where the money is. Credits: what it's for.
 */
export const toastAccounts = {
  card: "1100", // Card deposits in transit (Toast pays out to the bank a day or two later)
  cash: "1000", // Cash on hand
  giftRedeemed: "2400", // Gift cards outstanding (a redemption uses up what was owed)
  netSales: "4000", // Food & beverage sales
  tax: "2200", // Sales tax payable
  tips: "2310", // Tips payable
} as const;

export type ToastRow = {
  line: number;
  date: string;
  /** The Location column's text, if the file has one (matched to a shop later). */
  locationName: string | null;
  netSales: bigint;
  tax: bigint;
  tips: bigint;
  card: bigint;
  cash: bigint;
  giftRedeemed: bigint;
};

/**
 * Reads a daily sales file: one row per day (and per shop, if there is a Location column).
 * Columns are found by name. Every row must add up: card + cash + gift cards redeemed =
 * net sales + tax + tips, or it is listed as a problem and left out.
 */
export function parseToastCsv(text: string, currency: string): ParseResult<ToastRow> {
  const table = readTable(text);
  if (typeof table === "string") return { error: table };
  const { headers, body } = table;
  const col = {
    date: findColumn(headers, ["date", "business date", "day", "order date"]),
    location: findColumn(headers, ["location", "location name", "restaurant", "store"]),
    netSales: findColumn(headers, ["net sales", "net amount", "net sales amount"]),
    tax: findColumn(headers, ["tax", "tax amount", "sales tax", "taxes"]),
    tips: findColumn(headers, ["tips", "tip", "tip amount", "tips collected"]),
    card: findColumn(headers, ["card", "credit/debit", "credit debit", "credit card", "card payments", "credit"]),
    cash: findColumn(headers, ["cash", "cash payments", "cash amount"]),
    gift: findColumn(headers, ["gift card", "gift cards", "gift card redemptions", "gift card payments"]),
  };
  const missing = (["date", "netSales", "tax", "card", "cash"] as const).filter((k) => col[k] < 0);
  if (missing.length > 0) {
    const names = { date: "Date", netSales: "Net sales", tax: "Tax", card: "Card", cash: "Cash" };
    return {
      error:
        `Couldn't find these columns: ${missing.map((k) => names[k]).join(", ")}. ` +
        `This file has: ${headers.join(", ")}.`,
    };
  }

  const rows: ToastRow[] = [];
  const problems: string[] = [];
  body.forEach((cells, i) => {
    const line = i + 2;
    const date = parseImportDate(cells[col.date] ?? "");
    if (!date) return problems.push(`Row ${line}: couldn't read the date "${cells[col.date] ?? ""}".`);
    const read = (index: number) => (index < 0 ? 0n : parseImportAmount(cells[index] ?? "", currency));
    const values = {
      netSales: read(col.netSales),
      tax: read(col.tax),
      tips: read(col.tips),
      card: read(col.card),
      cash: read(col.cash),
      giftRedeemed: read(col.gift),
    };
    if (Object.values(values).some((v) => v === null)) {
      return problems.push(`Row ${line}: one of the amounts couldn't be read.`);
    }
    const v = values as Record<keyof typeof values, bigint>;
    if (Object.values(v).some((x) => x < 0n)) {
      return problems.push(`Row ${line}: negative amounts (refunds) aren't supported yet.`);
    }
    const paid = v.card + v.cash + v.giftRedeemed;
    const owed = v.netSales + v.tax + v.tips;
    if (paid === 0n && owed === 0n) return problems.push(`Row ${line}: no sales that day, left out.`);
    if (paid !== owed) {
      const fmt = (n: bigint) => (Number(n) / 100).toFixed(2);
      return problems.push(
        `Row ${line} (${date}): payments (${fmt(paid)}) don't match sales + tax + tips (${fmt(owed)}).`,
      );
    }
    rows.push({
      line,
      date,
      locationName: col.location >= 0 ? (cells[col.location] ?? "").trim() || null : null,
      ...v,
    });
  });
  return { rows, problems };
}

/** The journal lines (by account code) for one Toast day. Always balanced. */
export function toastLines(row: ToastRow): { code: string; debit: bigint; credit: bigint }[] {
  const lines = [
    { code: toastAccounts.card, debit: row.card, credit: 0n },
    { code: toastAccounts.cash, debit: row.cash, credit: 0n },
    { code: toastAccounts.giftRedeemed, debit: row.giftRedeemed, credit: 0n },
    { code: toastAccounts.netSales, debit: 0n, credit: row.netSales },
    { code: toastAccounts.tax, debit: 0n, credit: row.tax },
    { code: toastAccounts.tips, debit: 0n, credit: row.tips },
  ];
  return lines.filter((l) => l.debit > 0n || l.credit > 0n);
}

/** Matches a file's location text to a shop by name or code (case ignored). */
export function matchLocation<T extends { name: string; code: string | null }>(
  text: string,
  locations: readonly T[],
): T | undefined {
  const t = text.trim().toLowerCase();
  return locations.find(
    (l) =>
      l.name.toLowerCase() === t ||
      l.code?.toLowerCase() === t ||
      (l.code !== null && t.startsWith(`${l.code.toLowerCase()} `)) ||
      t.endsWith(` ${l.name.toLowerCase()}`) ||
      t.includes(l.name.toLowerCase()),
  );
}
