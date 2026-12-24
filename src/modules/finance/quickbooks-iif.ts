// QuickBooks Desktop IIF files (File → Utilities → Export → Lists to IIF Files, or transactions exported as IIF).
// Tab-separated, with "!" header rows naming each record kind's fields. Turned into the same tables the QuickBooks
// import steps already read (Account List, Contact List, Journal report), so all their checks apply unchanged.

export type IifRecord = { line: number; kind: string; fields: Record<string, string> };

const unquote = (s: string) => {
  const t = s.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).replace(/""/g, '"') : t;
};

/** Every data row with its fields named by the latest "!KIND" header above it. Rows with no header are skipped. */
export function readIif(text: string): IifRecord[] {
  const headers = new Map<string, string[]>();
  const out: IifRecord[] = [];
  text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = raw.split("\t").map(unquote);
    const first = cells[0].toUpperCase();
    if (first.startsWith("!")) {
      headers.set(first.slice(1), cells.slice(1).map((c) => c.toUpperCase()));
      return;
    }
    const names = headers.get(first);
    if (!names) return;
    const fields: Record<string, string> = {};
    names.forEach((n, j) => {
      fields[n] = (cells[j + 1] ?? "").trim();
    });
    out.push({ line: i + 1, kind: first, fields });
  });
  return out;
}

export function looksLikeIif(text: string): boolean {
  return /^\uFEFF?!(ACCNT|TRNS|CUST|VEND|HDR|CLASS|EMP|OTHERNAME|INVITEM)\t/im.test(text.slice(0, 5000));
}

/** IIF account types → the QuickBooks type names the Account List reader understands. */
const IIF_TYPES: Record<string, string> = {
  BANK: "Bank",
  AR: "Accounts Receivable",
  OCASSET: "Other Current Asset",
  FIXASSET: "Fixed Asset",
  OASSET: "Other Asset",
  AP: "Accounts Payable",
  CCARD: "Credit Card",
  OCLIAB: "Other Current Liability",
  LTLIAB: "Long Term Liability",
  EQUITY: "Equity",
  INC: "Income",
  COGS: "Cost of Goods Sold",
  EXP: "Expense",
  EXINC: "Other Income",
  EXEXP: "Other Expense",
  NONPOSTING: "Non-Posting",
};

/** The ACCNT records as an Account List table. */
export function iifAccountsTable(records: readonly IifRecord[]): string[][] {
  const rows = records
    .filter((r) => r.kind === "ACCNT")
    .map((r) => [r.fields.NAME ?? "", IIF_TYPES[(r.fields.ACCNTTYPE ?? "").toUpperCase()] ?? r.fields.ACCNTTYPE ?? "", r.fields.ACCNUM ?? "", r.fields.DESC ?? ""]);
  return [["Account", "Type", "Account #", "Description"], ...rows];
}

const address = (f: Record<string, string>, prefix: string) =>
  [1, 2, 3, 4, 5]
    .map((n) => f[`${prefix}${n}`] ?? "")
    .filter(Boolean)
    .join(", ");

/** CUST or VEND records as a Contact List table (its first column says which). */
export function iifContactsTable(records: readonly IifRecord[], kind: "customer" | "vendor"): string[][] {
  const wanted = kind === "customer" ? "CUST" : "VEND";
  const rows = records
    .filter((r) => r.kind === wanted)
    .map((r) => [r.fields.NAME ?? "", r.fields.EMAIL ?? "", r.fields.PHONE1 ?? "", address(r.fields, kind === "customer" ? "BADDR" : "ADDR")]);
  return [[kind === "customer" ? "Customer" : "Vendor", "Email", "Phone", "Billing Address"], ...rows];
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * TRNS / SPL / ENDTRNS records as a Journal report table: one transaction per TRNS row and its SPL rows, numbered in
 * file order (Trans #). AMOUNT is signed: above zero a debit, below zero a credit.
 */
export function iifJournalTable(records: readonly IifRecord[]): { table: string[][]; problems: string[] } {
  const table: string[][] = [["Trans #", "Date", "Transaction type", "Num", "Name", "Memo", "Account", "Debit", "Credit", "Class"]];
  const problems: string[] = [];
  let n = 0;
  let open = false;
  let head: Record<string, string> = {};
  for (const r of records) {
    if (r.kind === "TRNS") {
      if (open) problems.push(`Line ${r.line}: a transaction started before the one above ended (no ENDTRNS); both kept as read.`);
      n += 1;
      open = true;
      head = r.fields;
    } else if (r.kind === "ENDTRNS") {
      open = false;
      continue;
    } else if (r.kind !== "SPL") continue;
    if (r.kind === "SPL" && !open) {
      problems.push(`Line ${r.line}: a split line outside a transaction was left out.`);
      continue;
    }
    const f = r.fields;
    const raw = (f.AMOUNT ?? "").replace(/,/g, "").trim();
    const negative = raw.startsWith("-") || /^\(.*\)$/.test(raw);
    const amount = raw.replace(/^[-+(]|\)$/g, "");
    table.push([
      String(n),
      f.DATE || head.DATE || "",
      titleCase(head.TRNSTYPE ?? f.TRNSTYPE ?? ""),
      f.DOCNUM || head.DOCNUM || "",
      f.NAME || head.NAME || "",
      f.MEMO || (r.kind === "TRNS" ? "" : head.MEMO ?? ""),
      f.ACCNT ?? "",
      negative ? "" : amount,
      negative ? amount : "",
      f.CLASS || head.CLASS || "",
    ]);
  }
  return { table, problems };
}

/** What an IIF file holds, for the message when it is used in the wrong step. */
export function iifContents(records: readonly IifRecord[]): string {
  const has = (k: string) => records.some((r) => r.kind === k);
  const parts = [has("ACCNT") ? "accounts" : "", has("CUST") ? "customers" : "", has("VEND") ? "vendors" : "", has("TRNS") ? "transactions" : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "nothing this import reads";
}
