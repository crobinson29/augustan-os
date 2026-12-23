/**
 * Reading QuickBooks exports into Augustan (QuickBooks Online or Desktop, CSV or Excel):
 * - the Account List report → the chart of accounts (`parseQbAccountList`, `planChart`);
 * - the Journal report → one journal entry per QuickBooks transaction (`parseQbJournal`);
 * - the Customer / Vendor Contact List → customers and vendors (`parseQbContacts`, `planContacts`).
 * A QuickBooks trial balance (for opening balances) is read in opening-balances.ts.
 * Pure functions (no database), tested in tests/quickbooks.test.ts.
 */
import { createHash } from "node:crypto";
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";
import { codeMatchesType, typeOfGroup } from "./accounts";
import { parseImportAmount, parseImportDate } from "./imports";
import { plainName } from "./opening-balances";

/** A Journal report bigger than this is refused: export fewer months at a time. */
export const MAX_QB_ROWS = 60_000;

/**
 * Finds a column by name, case and spacing ignored but "#" kept (so "Account #" isn't
 * "Account"). Names are tried in order, so the first is preferred.
 */
export function findColumn(
  headers: readonly string[],
  names: readonly string[],
): number {
  const key = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9/#]+/g, " ")
      .trim();
  const keys = headers.map(key);
  for (const name of names) {
    const i = keys.indexOf(key(name));
    if (i >= 0) return i;
  }
  return -1;
}

/** The first row (in the first 15) that has all the wanted columns; QuickBooks puts title rows above. */
function headerRow(
  table: string[][],
  wanted: readonly (readonly string[])[],
): number {
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    if (wanted.every((names) => findColumn(table[i], names) >= 0)) return i;
  }
  return -1;
}

const cell = (row: string[], col: number) =>
  col >= 0 ? (row[col] ?? "").replace(/\s+/g, " ").trim() : "";

// ─── Chart of accounts ──────────────────────────────────────────────────────

export type QbAccount = {
  line: number;
  /** The full name, parents included ("Utilities:Electric"). */
  name: string;
  /** Account number, when QuickBooks has numbers turned on. */
  number: string | null;
  qbType: string;
  detailType: string;
  description: string;
};

const NAME_COLUMNS = [
  "Full name",
  "Account full name",
  "Account",
  "Account name",
  "Name",
];
const NUMBER_COLUMNS = [
  "Account #",
  "Account number",
  "Accnt. #",
  "Accnt #",
  "Number",
  "Acct #",
  "Acct num",
];

/** Reads the Account List report (Reports → Account List → Export). */
export function parseQbAccountList(
  table: string[][],
): { accounts: QbAccount[]; problems: string[] } | { error: string } {
  const h = headerRow(table, [NAME_COLUMNS, ["Type", "Account type"]]);
  if (h < 0)
    return {
      error:
        "This doesn't look like a QuickBooks Account List: no Account and Type columns were found.",
    };
  const header = table[h];
  const nameCol = findColumn(header, NAME_COLUMNS);
  const typeCol = findColumn(header, ["Type", "Account type"]);
  const detailCol = findColumn(header, [
    "Detail type",
    "Detail Type",
    "Account subtype",
  ]);
  const descCol = findColumn(header, ["Description"]);
  const numberCol = findColumn(header, NUMBER_COLUMNS);
  const accounts: QbAccount[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  table.slice(h + 1).forEach((row, i) => {
    const line = h + i + 2;
    let name = cell(row, nameCol);
    const qbType = cell(row, typeCol);
    if (!name || /^total\b/i.test(name) || !qbType) return;
    let number = cell(row, numberCol) || null;
    // "1010 Checking" in the name when there is no number column.
    const lead = /^(\d{4,6})\s+(.+)$/.exec(name);
    if (lead) {
      number ??= lead[1];
      name = lead[2];
    }
    if (number && !/^\d{1,7}$/.test(number)) number = null;
    if (qbGroup(qbType, cell(row, detailCol), name) === null) {
      problems.push(
        `Row ${line} (${name}): QuickBooks type “${qbType}” isn't kept in the books, left out.`,
      );
      return;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    accounts.push({
      line,
      name,
      number,
      qbType,
      detailType: cell(row, detailCol),
      description: cell(row, descCol),
    });
  });
  if (accounts.length === 0)
    return { error: "No accounts were found in the file." };
  return { accounts, problems };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/**
 * The Augustan report group for a QuickBooks account type (Online and Desktop names), or
 * null for types that hold no balances (non-posting accounts such as estimates and POs).
 */
export function qbGroup(
  qbType: string,
  detailType = "",
  name = "",
): AccountGroup | null {
  const t = norm(qbType);
  if (
    t === "bank" ||
    t.startsWith("accountsreceivable") ||
    t.startsWith("othercurrentasset")
  )
    return "CURRENT_ASSET";
  if (t.startsWith("fixedasset") || t === "propertyplantandequipment")
    return "FIXED_ASSET";
  if (t.startsWith("otherasset")) return "OTHER_ASSET";
  if (
    t.startsWith("accountspayable") ||
    t === "creditcard" ||
    t.startsWith("othercurrentliabilit")
  )
    return "CURRENT_LIABILITY";
  if (t.startsWith("longtermliabilit")) return "LONG_TERM_LIABILITY";
  if (t === "equity") return "EQUITY";
  if (t === "income" || t === "revenue") {
    return /discount|refund|return/i.test(`${detailType} ${name}`)
      ? "CONTRA_REVENUE"
      : "REVENUE";
  }
  if (t === "otherincome") return "OTHER_INCOME";
  if (t === "costofgoodssold" || t === "costofsales") return "COST_OF_SALES";
  if (t === "expense" || t === "expenses") return "OPERATING_EXPENSE";
  if (t === "otherexpense" || t === "otherexpenses") return "OTHER_EXPENSE";
  return null;
}

/**
 * Where new accounts are numbered, by QuickBooks type, so bank accounts land in 1000–1099
 * and credit cards in 2100–2199 like the rest of Augustan (the Bank page looks there).
 */
export function codeRange(
  qbType: string,
  group: AccountGroup,
): [number, number] {
  const t = norm(qbType);
  if (t === "bank") return [1010, 1099];
  if (t.startsWith("accountsreceivable")) return [1200, 1299];
  if (t.startsWith("accountspayable")) return [2000, 2099];
  if (t === "creditcard") return [2100, 2199];
  const byGroup: Record<AccountGroup, [number, number]> = {
    CURRENT_ASSET: [1300, 1499],
    FIXED_ASSET: [1500, 1699],
    OTHER_ASSET: [1700, 1999],
    CURRENT_LIABILITY: [2200, 2699],
    LONG_TERM_LIABILITY: [2700, 2999],
    EQUITY: [3000, 3999],
    REVENUE: [4000, 4799],
    OTHER_INCOME: [4800, 4899],
    CONTRA_REVENUE: [4900, 4999],
    COST_OF_SALES: [5000, 5999],
    OPERATING_EXPENSE: [6000, 6999],
    OTHER_EXPENSE: [7000, 7999],
  };
  return byGroup[group];
}

type ExistingAccount = {
  id: string;
  code: string;
  name: string;
  type: AccountType;
};

export type ChartPlanRow<T extends ExistingAccount = ExistingAccount> = {
  account: QbAccount;
  group: AccountGroup;
  /** Already in Augustan (by number, then by name). */
  match: T | null;
  /** For a new one: the code it gets. */
  code: string | null;
  /** Set when the match is of another kind (e.g. QuickBooks says Bank, Augustan says Expense). */
  warning: string | null;
};

/** Finds the Augustan account for a QuickBooks account: by number, then full name, then last part of the name. */
export function matchQbAccount<T extends { code: string; name: string }>(
  name: string,
  number: string | null,
  accounts: readonly T[],
): T | undefined {
  if (number) {
    const byCode = accounts.find((a) => a.code === number);
    if (byCode) return byCode;
  }
  const full = name.trim().toLowerCase();
  const exact = accounts.find((a) => a.name.trim().toLowerCase() === full);
  if (exact) return exact;
  const plain = plainName(name);
  return plain ? accounts.find((a) => plainName(a.name) === plain) : undefined;
}

/** Works out, for each QuickBooks account, the Augustan account it matches or the code a new one gets. */
export function planChart<T extends ExistingAccount>(
  accounts: readonly QbAccount[],
  existing: readonly T[],
): ChartPlanRow<T>[] {
  const taken = new Set(existing.map((a) => a.code));
  return accounts.map((account) => {
    const group = qbGroup(account.qbType, account.detailType, account.name)!;
    const type = typeOfGroup(group);
    const match =
      matchQbAccount(account.name, account.number, existing) ?? null;
    if (match) {
      const warning =
        match.type === type
          ? null
          : `QuickBooks keeps this as ${account.qbType}; ${match.code} ${match.name} is a different kind of account.`;
      return { account, group, match, code: null, warning };
    }
    let code: string | null = null;
    if (
      account.number &&
      /^\d{4,6}$/.test(account.number) &&
      codeMatchesType(account.number, type) &&
      !taken.has(account.number)
    ) {
      code = account.number;
    } else {
      const [from, to] = codeRange(account.qbType, group);
      // Steps of 10 first (room in between), then any free number.
      for (const step of [10, 1]) {
        for (
          let n = Math.ceil(from / step) * step;
          n <= to && !code;
          n += step
        ) {
          if (!taken.has(String(n))) code = String(n);
        }
        if (code) break;
      }
    }
    if (code) taken.add(code);
    return {
      account,
      group,
      match: null,
      code,
      warning: code ? null : "No free account number left in its range.",
    };
  });
}

/** The name a new account gets: the last part of a QuickBooks sub-account, with its parent when that helps. */
export function newAccountName(qbName: string): string {
  const parts = qbName
    .split(":")
    .map((p) => p.trim())
    .filter(Boolean);
  const name =
    parts.length > 1
      ? `${parts[parts.length - 2]}: ${parts[parts.length - 1]}`
      : (parts[0] ?? qbName);
  return name.slice(0, 80);
}

// ─── Journal (transactions) ─────────────────────────────────────────────────

export type QbLine = {
  /** The QuickBooks account as written in the file. */
  account: string;
  accountNumber: string | null;
  debit: bigint;
  credit: bigint;
  memo: string;
  /** QuickBooks class or location, if the file has one (used to pick the shop). */
  shop: string;
};

export type QbTransaction = {
  /** First row of the transaction in the file (1 = first row). */
  line: number;
  date: string;
  type: string;
  num: string;
  name: string;
  memo: string;
  lines: QbLine[];
};

const ACCOUNT_COLUMNS = [
  "Account",
  "Account name",
  "Account full name",
  "Distribution account",
];

/**
 * Reads the Journal report (Reports → Journal, any dates → Export). Each transaction has a
 * first row with the date, type and number, its lines below (or every row repeats them), and
 * a total row, which is skipped. Debit and Credit columns are needed.
 */
export function parseQbJournal(
  table: string[][],
  currency: string,
): { transactions: QbTransaction[]; problems: string[] } | { error: string } {
  const h = headerRow(table, [["Debit"], ["Credit"], ACCOUNT_COLUMNS]);
  if (h < 0) {
    return {
      error:
        "This doesn't look like a QuickBooks Journal report: it needs Account, Debit and Credit columns. In QuickBooks: Reports → Journal → choose the dates → Export.",
    };
  }
  if (table.length - h > MAX_QB_ROWS)
    return { error: "The file is too long. Export fewer months at a time." };
  const header = table[h];
  const col = {
    id: findColumn(header, ["Trans #", "Trans no", "Transaction ID", "Txn ID"]),
    date: findColumn(header, ["Date", "Transaction date", "Txn date"]),
    type: findColumn(header, ["Transaction type", "Type", "Txn type"]),
    num: findColumn(header, [
      "Num",
      "No.",
      "No",
      "Number",
      "Ref no.",
      "Ref no",
    ]),
    name: findColumn(header, ["Name", "Customer/Vendor", "Payee"]),
    memo: findColumn(header, [
      "Memo/Description",
      "Memo",
      "Description",
      "Line description",
    ]),
    account: findColumn(header, ACCOUNT_COLUMNS),
    accountNumber: findColumn(header, [
      "Account #",
      "Account number",
      "Distribution account number",
      "Accnt. #",
    ]),
    debit: findColumn(header, ["Debit"]),
    credit: findColumn(header, ["Credit"]),
    shop: findColumn(header, ["Location", "Class", "Department"]),
  };
  if (col.date < 0)
    return { error: "No Date column was found in the Journal report." };

  type Row = {
    line: number;
    bad: boolean;
    id: string;
    date: string;
    rawDate: string;
    type: string;
    num: string;
    name: string;
    memo: string;
    qbLine: QbLine | null;
  };
  const rows: Row[] = [];
  const problems: string[] = [];
  table.slice(h + 1).forEach((r, i) => {
    const line = h + i + 2;
    const account = cell(r, col.account);
    const rawDate = cell(r, col.date);
    if (
      /^total\b/i.test(account) ||
      /^total\b/i.test(rawDate) ||
      /^total\b/i.test(cell(r, 0))
    )
      return;
    const date = rawDate ? parseImportDate(rawDate) : null;
    if (rawDate && !date) {
      // Footers such as "Accrual basis Tuesday, December 22, 2026" have no account.
      if (account)
        problems.push(`Row ${line}: couldn't read the date “${rawDate}”.`);
      return;
    }
    let qbLine: QbLine | null = null;
    let bad = false;
    if (account) {
      const debit = parseImportAmount(cell(r, col.debit), currency);
      const credit = parseImportAmount(cell(r, col.credit), currency);
      if (debit === null || credit === null) {
        problems.push(`Row ${line} (${account}): couldn't read the amount.`);
        // The whole transaction is left out.
        qbLine = {
          account,
          accountNumber: null,
          debit: 0n,
          credit: 0n,
          memo: "",
          shop: "",
        };
        bad = true;
      } else {
        // A negative debit is a credit (and the other way round).
        const d = (debit < 0n ? 0n : debit) + (credit < 0n ? -credit : 0n);
        const c = (credit < 0n ? 0n : credit) + (debit < 0n ? -debit : 0n);
        const lead = /^(\d{4,6})\s+(.+)$/.exec(account);
        qbLine = {
          account,
          accountNumber: cell(r, col.accountNumber) || lead?.[1] || null,
          debit: d,
          credit: c,
          memo: cell(r, col.memo),
          shop: cell(r, col.shop),
        };
      }
    }
    if (!qbLine && !date && !cell(r, col.id)) return;
    rows.push({
      line,
      bad,
      id: cell(r, col.id),
      date: date ?? "",
      rawDate,
      type: cell(r, col.type),
      num: cell(r, col.num),
      name: cell(r, col.name),
      memo: cell(r, col.memo),
      qbLine,
    });
  });

  // Does every line carry its date (newer exports), or only each transaction's first row?
  const datesRepeat = rows.every((r) => !r.qbLine || r.date !== "");
  const transactions: QbTransaction[] = [];
  let current: (QbTransaction & { id: string; bad: boolean }) | null = null;
  const total = (t: QbTransaction) =>
    t.lines.reduce((s, l) => s + l.debit - l.credit, 0n);
  const close = () => {
    if (!current) return;
    const t = current;
    current = null;
    if (t.bad) return;
    t.lines = t.lines.filter((l) => l.debit !== 0n || l.credit !== 0n);
    if (t.lines.length === 0) return;
    if (total(t) !== 0n) {
      problems.push(
        `Row ${t.line}: the ${t.type || "transaction"} ${t.num ? `#${t.num} ` : ""}on ${t.date} doesn't balance, left out.`,
      );
      return;
    }
    transactions.push({
      line: t.line,
      date: t.date,
      type: t.type,
      num: t.num,
      name: t.name,
      memo: t.memo,
      lines: t.lines,
    });
  };
  for (const r of rows) {
    let starts: boolean;
    if (col.id >= 0 && r.id) starts = !current || r.id !== current.id;
    else if (!r.date) starts = false;
    else if (!current) starts = true;
    else if (!datesRepeat) starts = true;
    else
      starts =
        total(current) === 0n ||
        r.date !== current.date ||
        r.type !== current.type ||
        r.num !== current.num;
    if (starts) {
      close();
      if (!r.date) continue;
      current = {
        line: r.line,
        id: r.id,
        date: r.date,
        type: r.type,
        num: r.num,
        name: r.name,
        memo: r.memo,
        lines: [],
        bad: false,
      };
    }
    if (!current || !r.qbLine) continue;
    if (r.bad) current.bad = true;
    if (!current.name && r.name) current.name = r.name;
    if (!current.memo && r.memo) current.memo = r.memo;
    current.lines.push(r.qbLine);
  }
  close();
  if (transactions.length === 0)
    return {
      error: problems.length
        ? `No transactions could be read. First problem: ${problems[0]}`
        : "No transactions were found in the file.",
    };
  return { transactions, problems };
}

/**
 * A fingerprint of a transaction, so importing the same file again records nothing twice.
 * `occurrence` numbers identical transactions within one file (2, 3…), so both are kept.
 */
export function qbRef(t: QbTransaction, occurrence = 1): string {
  const text = [
    t.date,
    t.type,
    t.num,
    t.name,
    ...t.lines.map(
      (l) => `${l.account}|${l.debit}|${l.credit}|${l.memo}|${l.shop}`,
    ),
  ].join("\n");
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 32);
  return occurrence > 1 ? `qb:${hash}:${occurrence}` : `qb:${hash}`;
}

/** Fingerprints for every transaction in a file, identical ones numbered. */
export function qbRefs(transactions: readonly QbTransaction[]): string[] {
  const counts = new Map<string, number>();
  return transactions.map((t) => {
    const base = qbRef(t);
    const n = (counts.get(base) ?? 0) + 1;
    counts.set(base, n);
    return n > 1 ? qbRef(t, n) : base;
  });
}

/** The entry's description: "QuickBooks Invoice 1001 · Jane's Cafe · Catering" (at most 200 characters). */
export function qbMemo(t: QbTransaction): string {
  const head = ["QuickBooks", t.type || "entry", t.num]
    .filter(Boolean)
    .join(" ");
  return [head, t.name, t.memo]
    .filter(Boolean)
    .join(" · ")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

/** Every QuickBooks account used in the transactions, with how many lines use it, in file order. */
export function qbAccountsUsed(
  transactions: readonly QbTransaction[],
): { name: string; number: string | null; lines: number }[] {
  const found = new Map<
    string,
    { name: string; number: string | null; lines: number }
  >();
  for (const t of transactions) {
    for (const l of t.lines) {
      const row = found.get(l.account) ?? {
        name: l.account,
        number: l.accountNumber,
        lines: 0,
      };
      row.lines++;
      found.set(l.account, row);
    }
  }
  return [...found.values()];
}

/** Every class / location named in the transactions. */
export function qbShopsUsed(transactions: readonly QbTransaction[]): string[] {
  return [
    ...new Set(
      transactions.flatMap((t) => t.lines.map((l) => l.shop)).filter(Boolean),
    ),
  ];
}

/**
 * The entry lines for a transaction, given which Augustan account each QuickBooks account
 * maps to and which shop each class / location is. Returns null (with the reason) when an
 * account isn't mapped.
 */
export function qbEntryLines(
  t: QbTransaction,
  accountFor: ReadonlyMap<string, string>,
  shopFor: ReadonlyMap<string, string | null>,
  defaultShop: string | null,
):
  | {
      lines: {
        accountId: string;
        locationId: string | null;
        debit: bigint;
        credit: bigint;
        memo: string | null;
      }[];
    }
  | { missing: string } {
  const lines = [];
  for (const l of t.lines) {
    const accountId = accountFor.get(l.account);
    if (!accountId) return { missing: l.account };
    const shop = l.shop ? (shopFor.get(l.shop) ?? defaultShop) : defaultShop;
    lines.push({
      accountId,
      locationId: shop,
      debit: l.debit,
      credit: l.credit,
      memo: l.memo ? l.memo.slice(0, 200) : null,
    });
  }
  return { lines };
}

// ─── Customers and vendors ──────────────────────────────────────────────────

export type QbContact = {
  line: number;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
};

/**
 * Reads a Customer Contact List or Vendor Contact List (Reports → … Contact List → Export).
 * `kind` says which it is when the file has a Customer or Vendor column; null otherwise.
 */
export function parseQbContacts(table: string[][]):
  | {
      contacts: QbContact[];
      kind: "customer" | "vendor" | null;
      problems: string[];
    }
  | { error: string } {
  const names = [
    "Customer",
    "Vendor",
    "Customer full name",
    "Vendor full name",
    "Name",
    "Display name",
    "Company name",
    "Full name",
  ];
  const h = headerRow(table, [names]);
  if (h < 0)
    return {
      error:
        "This doesn't look like a QuickBooks contact list: no Customer, Vendor or Name column was found.",
    };
  const header = table[h];
  const customerCol = findColumn(header, ["Customer", "Customer full name"]);
  const vendorCol = findColumn(header, ["Vendor", "Vendor full name"]);
  const nameCol =
    customerCol >= 0
      ? customerCol
      : vendorCol >= 0
        ? vendorCol
        : findColumn(header, names);
  const emailCol = findColumn(header, [
    "Email",
    "Main Email",
    "E-mail",
    "Email address",
  ]);
  const phoneCol = findColumn(header, [
    "Phone",
    "Phone Numbers",
    "Main Phone",
    "Phone number",
    "Work phone",
  ]);
  const addressCol = findColumn(header, [
    "Billing Address",
    "Bill to",
    "Address",
    "Billing address",
    "Bill from",
  ]);
  const contacts: QbContact[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  table.slice(h + 1).forEach((row, i) => {
    const line = h + i + 2;
    const name = cell(row, nameCol).slice(0, 120);
    if (!name || /^total\b/i.test(name)) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const rawEmail = (cell(row, emailCol).split(/[,;]/)[0] ?? "").trim();
    const email = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(rawEmail)
      ? rawEmail.slice(0, 200)
      : null;
    if (rawEmail && !email)
      problems.push(
        `Row ${line} (${name}): the email “${rawEmail}” was left out.`,
      );
    // "Phone: (555) 555-0100 Mobile: …" → the first number.
    const phoneText = cell(row, phoneCol);
    const phone =
      /\+?[\d(][\d\s().-]{6,}\d/.exec(phoneText)?.[0].trim() ?? null;
    const address = cell(row, addressCol).slice(0, 500) || null;
    contacts.push({ line, name, email, phone, address });
  });
  if (contacts.length === 0)
    return { error: "No names were found in the file." };
  return {
    contacts,
    kind: customerCol >= 0 ? "customer" : vendorCol >= 0 ? "vendor" : null,
    problems,
  };
}

type ExistingContact = {
  id: string;
  name: string;
  isCustomer: boolean;
  isVendor: boolean;
  email: string | null;
  phone: string | null;
  address: string | null;
};

export type ContactPlanRow = {
  contact: QbContact;
  /** new: added; update: already there, gets the role or blank details filled; same: nothing to do. */
  action: "new" | "update" | "same";
  existing: ExistingContact | null;
};

/** For each contact in the file: add it, fill in what's missing on the one already there, or leave it. */
export function planContacts(
  contacts: readonly QbContact[],
  existing: readonly ExistingContact[],
  kind: "customer" | "vendor",
): ContactPlanRow[] {
  const byName = new Map(existing.map((c) => [c.name.trim().toLowerCase(), c]));
  return contacts.map((contact) => {
    const found = byName.get(contact.name.toLowerCase()) ?? null;
    if (!found) return { contact, action: "new", existing: null };
    const roleMissing =
      kind === "customer" ? !found.isCustomer : !found.isVendor;
    const fills =
      (!found.email && contact.email) ||
      (!found.phone && contact.phone) ||
      (!found.address && contact.address);
    return {
      contact,
      action: roleMissing || fills ? "update" : "same",
      existing: found,
    };
  });
}
