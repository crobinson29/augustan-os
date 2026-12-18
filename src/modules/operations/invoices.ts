/**
 * Invoices (sent to customers) and bills (received from vendors): the calculations and
 * the journal lines they create. No database here, so all of it is tested.
 *
 * In the books:
 * - Recording an invoice: debit 1200 Accounts receivable (the customer owes you),
 *   credit each line's income account.
 * - Payment received: debit the bank or cash account, credit 1200.
 * - Recording a bill: debit each line's cost account, credit 2000 Accounts payable.
 * - Bill paid: debit 2000, credit the bank or cash account.
 */
import type { InvoiceKind, InvoiceStatus } from "@/generated/prisma/enums";
import { parseMoney } from "@/lib/money";
import type { LineDraft } from "@/modules/finance/journal";

export const RECEIVABLE_CODE = "1200";
export const PAYABLE_CODE = "2000";

export const kindWords = {
  INVOICE: { one: "invoice", title: "Invoice", plural: "Invoices", contact: "Customer", prefix: "INV", path: "/invoices" },
  BILL: { one: "bill", title: "Bill", plural: "Bills", contact: "Vendor", prefix: "BILL", path: "/bills" },
} as const satisfies Record<InvoiceKind, unknown>;

/** INV-0001 or BILL-0001; "Draft" before it is recorded. */
export function formatInvoiceNumber(kind: InvoiceKind, number: number | null): string {
  return number === null ? "Draft" : `${kindWords[kind].prefix}-${String(number).padStart(4, "0")}`;
}

/** Reads a quantity like "2", "1.5" or "0.25" into thousandths. Null if not a positive number. */
export function parseQuantity(text: string): number | null {
  const m = /^(\d{0,7})(?:\.(\d{1,3}))?$/.exec(text.trim().replace(/,/g, ""));
  if (!m || (m[1] === "" && m[2] === undefined)) return null;
  const milli = Number(m[1] || "0") * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  return milli > 0 ? milli : null;
}

/** 1500 → "1.5", 2000 → "2". */
export function formatQuantity(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const frac = String(milli % 1000).padStart(3, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

/** quantity × unit price, rounded to the nearest cent (half a cent rounds up). */
export function lineAmount(quantityMilli: number, unitPrice: bigint): bigint {
  if (quantityMilli <= 0 || unitPrice < 0n) throw new Error("Quantity must be above zero and price not negative.");
  return (BigInt(quantityMilli) * unitPrice + 500n) / 1000n;
}

export type DocumentLine = { accountId: string; amount: bigint; description: string };

/**
 * The entry that records an invoice or bill. `controlAccountId` is 1200 for invoices
 * and 2000 for bills. Lines with no amount are left out.
 */
export function recordingLines(
  kind: InvoiceKind,
  lines: readonly DocumentLine[],
  controlAccountId: string,
  locationId: string | null,
  label: string,
): LineDraft[] {
  const used = lines.filter((l) => l.amount > 0n);
  const total = used.reduce((t, l) => t + l.amount, 0n);
  if (total <= 0n) throw new Error("Add at least one line with an amount.");
  const detail = used.map(
    (l): LineDraft =>
      kind === "INVOICE"
        ? { accountId: l.accountId, locationId, debit: 0n, credit: l.amount, memo: l.description.slice(0, 200) }
        : { accountId: l.accountId, locationId, debit: l.amount, credit: 0n, memo: l.description.slice(0, 200) },
  );
  const control: LineDraft =
    kind === "INVOICE"
      ? { accountId: controlAccountId, locationId, debit: total, credit: 0n, memo: label }
      : { accountId: controlAccountId, locationId, debit: 0n, credit: total, memo: label };
  return kind === "INVOICE" ? [control, ...detail] : [...detail, control];
}

/** The entry for a payment: money in for an invoice, money out for a bill. */
export function paymentLines(
  kind: InvoiceKind,
  amount: bigint,
  cashAccountId: string,
  controlAccountId: string,
  locationId: string | null,
  label: string,
): LineDraft[] {
  if (amount <= 0n) throw new Error("The payment must be above zero.");
  return kind === "INVOICE"
    ? [
        { accountId: cashAccountId, locationId, debit: amount, credit: 0n, memo: label },
        { accountId: controlAccountId, locationId, debit: 0n, credit: amount, memo: label },
      ]
    : [
        { accountId: controlAccountId, locationId, debit: amount, credit: 0n, memo: label },
        { accountId: cashAccountId, locationId, debit: 0n, credit: amount, memo: label },
      ];
}

/** What's still owed. */
export function balanceDue(doc: { total: bigint; amountPaid: bigint }): bigint {
  return doc.total - doc.amountPaid;
}

/** New paid amount and status after a payment (positive) or an undone payment (negative). */
export function afterPayment(doc: { total: bigint; amountPaid: bigint }, change: bigint): { amountPaid: bigint; status: InvoiceStatus } {
  const amountPaid = doc.amountPaid + change;
  if (amountPaid < 0n) throw new Error("Paid amount can't go below zero.");
  if (amountPaid > doc.total) throw new Error("That's more than what is still owed.");
  return { amountPaid, status: amountPaid === doc.total ? "PAID" : "OPEN" };
}

const DAY = 86_400_000;

/** Due date from the issue date and payment terms (e.g. 30 days). */
export function dueDateFor(issueDate: Date, termsDays: number): Date {
  return new Date(issueDate.getTime() + Math.max(0, termsDays) * DAY);
}

export type DueState = { label: string; tone: "neutral" | "warning" | "good" | "muted" };

/** Plain-words state: "Due in 5 days", "Overdue by 3 days", "Paid", "Partly paid, due today"… */
export function dueState(
  doc: { status: InvoiceStatus; dueDate: Date; total: bigint; amountPaid: bigint },
  today: Date,
): DueState {
  if (doc.status === "DRAFT") return { label: "Draft", tone: "muted" };
  if (doc.status === "VOID") return { label: "Void", tone: "muted" };
  if (doc.status === "PAID") return { label: "Paid", tone: "good" };
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const days = Math.round((doc.dueDate.getTime() - start) / DAY);
  const partly = doc.amountPaid > 0n ? "Partly paid, " : "";
  const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  if (days < 0) return { label: `${partly}overdue by ${plural(-days)}`.replace(/^o/, "O"), tone: "warning" };
  if (days === 0) return { label: `${partly}due today`.replace(/^d/, "D"), tone: "warning" };
  return { label: `${partly}due in ${plural(days)}`.replace(/^d/, "D"), tone: "neutral" };
}

/** Totals for the top of the list: overdue, due within `soonDays`, and everything open. */
export function openTotals(
  docs: readonly { status: InvoiceStatus; dueDate: Date; total: bigint; amountPaid: bigint }[],
  today: Date,
  soonDays = 14,
): { overdue: bigint; dueSoon: bigint; open: bigint } {
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let overdue = 0n;
  let dueSoon = 0n;
  let open = 0n;
  for (const d of docs) {
    if (d.status !== "OPEN") continue;
    const owed = balanceDue(d);
    open += owed;
    const days = Math.round((d.dueDate.getTime() - start) / DAY);
    if (days < 0) overdue += owed;
    else if (days <= soonDays) dueSoon += owed;
  }
  return { overdue, dueSoon, open };
}

/** Reads a price like "12.50", "$1,200" or "0" into cents. Null if it isn't a price (or is negative). */
export function parsePrice(text: string, currency: string): bigint | null {
  const cleaned = text.trim().replace(/[$€£\s]/g, "");
  if (cleaned === "") return null;
  try {
    const amount = parseMoney(cleaned, currency).amount;
    return amount >= 0n ? amount : null;
  } catch {
    return null;
  }
}
