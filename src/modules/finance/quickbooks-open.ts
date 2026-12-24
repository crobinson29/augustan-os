// QuickBooks open invoices and unpaid bills → invoice and bill records in Augustan, without touching the books:
// their balances already came over with the QuickBooks journal (or opening balances). Pure; the actions are in
// transactions/import/quickbooks-open-actions.ts.
import { parseImportAmount, parseImportDate } from "@/modules/finance/imports";
import { findColumn } from "@/modules/finance/quickbooks";

export const MAX_OPEN_ITEMS = 2000;

export type OpenKind = "invoice" | "bill";
export type QbOpenItem = {
  line: number;
  kind: OpenKind;
  date: string;
  dueDate: string;
  number: string;
  name: string;
  /** Original amount (cents), when the report has it. */
  amount: bigint | null;
  /** Still owed (cents), above zero. */
  open: bigint;
};

const DATE = ["Date", "Transaction date", "Txn date", "Invoice date", "Bill date"];
const TYPE = ["Transaction type", "Type", "Txn type"];
const NUM = ["Num", "No.", "No", "Number", "Ref no", "Ref no.", "Invoice no", "Invoice no.", "Invoice #", "Bill no", "Bill no.", "Ref #"];
const CUSTOMER = ["Customer", "Customer full name", "Customer name", "Customer/Project"];
const VENDOR = ["Vendor", "Vendor full name", "Vendor name", "Supplier"];
const NAME = ["Name", "Display name", "Payee"];
const DUE = ["Due date", "Due", "Due Date"];
const AMOUNT = ["Amount", "Total", "Original amount", "Total amount"];
const OPEN = ["Open balance", "Balance", "Open bal", "Amount due", "Balance due", "Open Balance"];

const cell = (row: readonly string[], col: number) => (col >= 0 ? (row[col] ?? "").replace(/\s+/g, " ").trim() : "");

/**
 * Reads QuickBooks' Open Invoices / A/R Aging Detail or Unpaid Bills / A/P Aging Detail report (Online or Desktop, CSV or
 * Excel). Rows grouped under a name row (Desktop, and Online when grouped by customer) take that name. Only invoices and
 * bills with something still owed come in; credits, payments and other types are listed as left out.
 */
export function parseQbOpenItems(
  table: string[][],
  currency: string,
  chosen: OpenKind | null,
): { items: QbOpenItem[]; kind: OpenKind; problems: string[] } | { error: string } {
  let h = -1;
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    if (findColumn(table[i], DATE) >= 0 && findColumn(table[i], OPEN) >= 0) {
      h = i;
      break;
    }
  }
  if (h < 0) return { error: "This doesn't look like an Open Invoices or Unpaid Bills report: no Date and Open balance columns were found." };
  const header = table[h];
  const col = {
    date: findColumn(header, DATE),
    type: findColumn(header, TYPE),
    num: findColumn(header, NUM),
    customer: findColumn(header, CUSTOMER),
    vendor: findColumn(header, VENDOR),
    name: findColumn(header, NAME),
    due: findColumn(header, DUE),
    amount: findColumn(header, AMOUNT),
    open: findColumn(header, OPEN),
  };
  const nameCol = col.customer >= 0 ? col.customer : col.vendor >= 0 ? col.vendor : col.name;
  const types = new Set(table.slice(h + 1).map((r) => cell(r, col.type).toLowerCase()));
  const kind: OpenKind | null =
    chosen ?? (col.customer >= 0 ? "invoice" : col.vendor >= 0 ? "bill" : types.has("invoice") && !types.has("bill") ? "invoice" : types.has("bill") && !types.has("invoice") ? "bill" : null);
  if (!kind) return { error: "Choose whether these are open invoices or unpaid bills." };
  const wanted = kind === "invoice" ? "invoice" : "bill";

  const items: QbOpenItem[] = [];
  const problems: string[] = [];
  let group = "";
  table.slice(h + 1).forEach((row, i) => {
    const line = h + i + 2;
    const filled = row.map((c) => c.trim()).filter(Boolean);
    if (filled.length === 0) return;
    const dateText = cell(row, col.date);
    // A name row ("Acme Foods") above its invoices; totals and footers are skipped.
    if (filled.length === 1 && !dateText) {
      if (!/^total\b/i.test(filled[0])) group = filled[0].slice(0, 120);
      return;
    }
    if (filled.some((c) => /^total\b/i.test(c)) && !dateText) return;
    if (!dateText) return;
    const date = parseImportDate(dateText);
    if (!date) {
      if (!/^(total|tuesday|monday|wednesday|thursday|friday|saturday|sunday)/i.test(dateText)) problems.push(`Row ${line}: the date “${dateText}” wasn't understood.`);
      return;
    }
    const name = (cell(row, nameCol) || group).slice(0, 120);
    const number = cell(row, col.num).slice(0, 60);
    const type = cell(row, col.type);
    const label = `${type || (kind === "invoice" ? "Invoice" : "Bill")}${number ? ` ${number}` : ""}${name ? `, ${name}` : ""}`;
    if (type && type.toLowerCase() !== wanted) {
      problems.push(`Row ${line} (${label}): only ${wanted}s come in; enter credits and unapplied payments by hand.`);
      return;
    }
    if (!name) {
      problems.push(`Row ${line} (${label}): no ${kind === "invoice" ? "customer" : "vendor"} name.`);
      return;
    }
    const open = parseImportAmount(cell(row, col.open), currency);
    if (open === null) {
      problems.push(`Row ${line} (${label}): the open balance wasn't understood.`);
      return;
    }
    if (open === 0n) return;
    if (open < 0n) {
      problems.push(`Row ${line} (${label}): a negative balance (a credit) was left out; enter it by hand.`);
      return;
    }
    const amount = col.amount >= 0 && col.amount !== col.open ? parseImportAmount(cell(row, col.amount), currency) : null;
    const due = parseImportDate(cell(row, col.due)) ?? date;
    if (items.length >= MAX_OPEN_ITEMS) {
      if (items.length === MAX_OPEN_ITEMS) problems.push(`Only the first ${MAX_OPEN_ITEMS} ${wanted}s are read: import the rest in another file.`);
      return;
    }
    items.push({ line, kind, date, dueDate: due < date ? date : due, number, name, amount: amount !== null && amount > 0n ? amount : null, open });
  });
  if (items.length === 0 && problems.length === 0) return { error: `No ${wanted}s with something still owed were found in the file.` };
  return { items, kind, problems };
}

/** The key that tells whether an item is already in: name + number, or name + date + amount when it has no number. */
export function openItemKey(name: string, number: string | null, date: string, cents: bigint): string {
  const n = (number ?? "").toLowerCase().replace(/[\s#]+/g, "");
  return `${name.trim().toLowerCase()}|${n || `${date}:${cents}`}`;
}

export type ExistingDoc = { contactName: string; reference: string | null; issueDate: string; total: bigint };
export type OpenPlanRow = { item: QbOpenItem; action: "new" | "already"; newContact: boolean };

/** Which items to add, which are already in (same name and number, or same name, date and amount), and whose name is new. */
export function planOpenItems(items: readonly QbOpenItem[], existing: readonly ExistingDoc[], contactNames: readonly string[]): OpenPlanRow[] {
  const keys = new Set(existing.flatMap((d) => [openItemKey(d.contactName, d.reference, d.issueDate, d.total)]));
  const names = new Set(contactNames.map((n) => n.trim().toLowerCase()));
  const seen = new Set<string>();
  return items.map((item) => {
    const key = openItemKey(item.name, item.number, item.date, item.open);
    const dateKey = openItemKey(item.name, null, item.date, item.open);
    const already = keys.has(key) || keys.has(dateKey) || seen.has(key);
    seen.add(key);
    return { item, action: already ? "already" : "new", newContact: !names.has(item.name.trim().toLowerCase()) };
  });
}

/** The single line an imported item carries, and its memo. */
export function openItemText(item: QbOpenItem, fmt: (c: bigint) => string): { line: string; memo: string } {
  const what = item.kind === "invoice" ? "invoice" : "bill";
  const ref = item.number ? ` ${item.number}` : ` of ${item.date}`;
  return {
    line: `Open balance of QuickBooks ${what}${ref}`.slice(0, 200),
    memo: `Brought over from QuickBooks${item.amount !== null && item.amount !== item.open ? ` (original ${fmt(item.amount)}, ${fmt(item.amount - item.open)} already paid there)` : ""}.`.slice(0, 500),
  };
}
