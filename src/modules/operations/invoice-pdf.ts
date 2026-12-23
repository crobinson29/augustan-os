/** The printable (PDF) version of an invoice or bill. */
import type { InvoiceKind, InvoiceStatus } from "@/generated/prisma/enums";
import { formatMoney, money } from "@/lib/money";
import { fitText, PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, wrapText } from "@/lib/pdf";
import { balanceDue, formatInvoiceNumber, formatQuantity, kindWords } from "./invoices";

export type InvoicePdfData = {
  kind: InvoiceKind;
  number: number | null;
  status: InvoiceStatus;
  currency: string;
  company: string;
  contact: { name: string; address: string | null; email: string | null };
  issueDate: string;
  dueDate: string;
  reference: string | null;
  location: string | null;
  memo: string | null;
  lines: { description: string; quantityMilli: number; unitPrice: bigint; amount: bigint }[];
  total: bigint;
  amountPaid: bigint;
  /** The invoice's pay link, printed while something is still owed. */
  payUrl?: string | null;
};

const LEFT = 54;
const RIGHT = PAGE_WIDTH - 54;
const BOTTOM = PAGE_HEIGHT - 72;
// Table columns (right edges for numbers).
const COL_QTY = 360;
const COL_PRICE = 450;

export function invoicePdf(data: InvoicePdfData): Uint8Array {
  const pdf = new PdfDocument();
  const fmt = (n: bigint) => formatMoney(money(n, data.currency));
  const words = kindWords[data.kind];
  const title = data.kind === "INVOICE" ? "INVOICE" : "BILL";
  const number = formatInvoiceNumber(data.kind, data.number);

  // Header: company on the left, title and number on the right.
  pdf.text(LEFT, 72, data.company, { size: 16, font: "bold" });
  if (data.location) pdf.text(LEFT, 90, data.location, { size: 10, gray: 0.35 });
  pdf.text(RIGHT, 72, title, { size: 20, font: "bold", align: "right" });
  pdf.text(RIGHT, 90, number, { size: 11, align: "right" });
  if (data.status === "PAID" || data.status === "VOID" || data.status === "DRAFT") {
    pdf.text(RIGHT, 108, data.status === "PAID" ? "PAID" : data.status === "VOID" ? "VOID" : "DRAFT", {
      size: 12,
      font: "bold",
      align: "right",
      gray: data.status === "PAID" ? 0.3 : 0.5,
    });
  }

  // Who it's for (or from), and the dates.
  let y = 140;
  pdf.text(LEFT, y, data.kind === "INVOICE" ? "BILL TO" : "FROM", { size: 8, font: "bold", gray: 0.45 });
  y += 14;
  pdf.text(LEFT, y, fitText(data.contact.name, 260, 11, "bold"), { size: 11, font: "bold" });
  for (const line of [...(data.contact.address ? wrapText(data.contact.address, 260, 10) : []), ...(data.contact.email ? [data.contact.email] : [])].slice(0, 6)) {
    y += 13;
    pdf.text(LEFT, y, line, { size: 10, gray: 0.2 });
  }
  const facts: [string, string][] = [
    [data.kind === "INVOICE" ? "Invoice date" : "Bill date", data.issueDate],
    ["Due date", data.dueDate],
    ...(data.reference ? ([["Their reference", data.reference]] as [string, string][]) : []),
  ];
  facts.forEach(([label, value], i) => {
    pdf.text(430, 154 + i * 14, label, { size: 9, gray: 0.45 });
    pdf.text(RIGHT, 154 + i * 14, fitText(value, 90, 10), { size: 10, align: "right" });
  });

  // The lines.
  y = Math.max(y, 154 + facts.length * 14) + 34;
  const header = (at: number) => {
    pdf.rect(LEFT, at - 12, RIGHT - LEFT, 18, 0.94);
    pdf.text(LEFT + 6, at, "Description", { size: 9, font: "bold" });
    pdf.text(COL_QTY, at, "Qty", { size: 9, font: "bold", align: "right" });
    pdf.text(COL_PRICE, at, "Price", { size: 9, font: "bold", align: "right" });
    pdf.text(RIGHT - 6, at, "Amount", { size: 9, font: "bold", align: "right" });
  };
  header(y);
  y += 22;
  for (const line of data.lines) {
    const described = wrapText(line.description, COL_QTY - LEFT - 60, 10);
    if (y + described.length * 13 > BOTTOM) {
      pdf.addPage();
      y = 72;
      header(y);
      y += 22;
    }
    described.forEach((text, i) => pdf.text(LEFT + 6, y + i * 13, text, { size: 10 }));
    pdf.text(COL_QTY, y, formatQuantity(line.quantityMilli), { size: 10, align: "right" });
    pdf.text(COL_PRICE, y, fmt(line.unitPrice), { size: 10, align: "right" });
    pdf.text(RIGHT - 6, y, fmt(line.amount), { size: 10, align: "right" });
    y += described.length * 13 + 6;
    pdf.line(LEFT, y - 9, RIGHT, y - 9, { gray: 0.88 });
  }

  // Totals.
  if (y + 80 > BOTTOM) {
    pdf.addPage();
    y = 72;
  }
  y += 10;
  const totalRow = (label: string, value: bigint, bold = false) => {
    pdf.text(COL_PRICE, y, label, { size: bold ? 11 : 10, font: bold ? "bold" : "regular", align: "right" });
    pdf.text(RIGHT - 6, y, fmt(value), { size: bold ? 11 : 10, font: bold ? "bold" : "regular", align: "right" });
    y += 18;
  };
  totalRow("Total", data.total, data.amountPaid === 0n);
  if (data.amountPaid > 0n) {
    totalRow("Paid", -data.amountPaid);
    pdf.line(330, y - 13, RIGHT, y - 13, { gray: 0.6 });
    totalRow("Balance due", balanceDue(data), true);
  }

  if (data.kind === "INVOICE" && data.payUrl && data.status === "OPEN" && balanceDue(data) > 0n && y < BOTTOM - 30) {
    y += 16;
    pdf.text(LEFT, y, "Pay online by card:", { size: 10, font: "bold" });
    y += 14;
    pdf.text(LEFT, y, fitText(data.payUrl, RIGHT - LEFT, 10), { size: 10 });
    y += 13;
  }

  // Note at the bottom, e.g. payment instructions.
  if (data.memo) {
    y += 16;
    for (const text of wrapText(data.memo, RIGHT - LEFT, 10).slice(0, 12)) {
      if (y > BOTTOM) break;
      pdf.text(LEFT, y, text, { size: 10, gray: 0.25 });
      y += 13;
    }
  }
  return pdf.toBytes({ title: `${words.title} ${number} · ${data.contact.name}` });
}
