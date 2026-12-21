/** The printable purchase order to send a vendor. */
import { formatMoney, money } from "@/lib/money";
import { fitText, PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, wrapText } from "@/lib/pdf";
import { lineValue, showQuantity } from "@/modules/inventory/inventory";
import { formatPoNumber, poTotal } from "./purchasing";

export type PoPdfData = {
  number: number;
  status: string;
  currency: string;
  company: string;
  shop: { name: string; address: string | null } | null;
  vendor: { name: string; address: string | null; email: string | null };
  orderDate: string;
  expectedDate: string | null;
  memo: string | null;
  lines: { description: string; quantityMilli: bigint; unitCost: bigint }[];
};

const LEFT = 54;
const RIGHT = PAGE_WIDTH - 54;
const BOTTOM = PAGE_HEIGHT - 72;

export function poPdf(data: PoPdfData): Uint8Array {
  const pdf = new PdfDocument();
  const fmt = (n: bigint) => formatMoney(money(n, data.currency));
  const number = formatPoNumber(data.number);
  pdf.text(LEFT, 72, data.company, { size: 16, font: "bold" });
  pdf.text(RIGHT, 72, "PURCHASE ORDER", { size: 18, font: "bold", align: "right" });
  pdf.text(RIGHT, 90, number, { size: 11, align: "right" });
  if (data.status === "DRAFT" || data.status === "CANCELLED") pdf.text(RIGHT, 108, data.status === "DRAFT" ? "DRAFT" : "CANCELLED", { size: 12, font: "bold", align: "right", gray: 0.5 });

  let y = 140;
  pdf.text(LEFT, y, "VENDOR", { size: 8, font: "bold", gray: 0.45 });
  y += 14;
  pdf.text(LEFT, y, fitText(data.vendor.name, 230, 11, "bold"), { size: 11, font: "bold" });
  for (const line of [...(data.vendor.address ? wrapText(data.vendor.address, 230, 10) : []), ...(data.vendor.email ? [data.vendor.email] : [])].slice(0, 6)) {
    y += 13;
    pdf.text(LEFT, y, line, { size: 10, gray: 0.2 });
  }
  let y2 = 140;
  if (data.shop) {
    pdf.text(300, y2, "DELIVER TO", { size: 8, font: "bold", gray: 0.45 });
    y2 += 14;
    pdf.text(300, y2, fitText(data.shop.name, 120, 11, "bold"), { size: 11, font: "bold" });
    for (const line of (data.shop.address ? wrapText(data.shop.address, 120, 10) : []).slice(0, 5)) {
      y2 += 13;
      pdf.text(300, y2, line, { size: 10, gray: 0.2 });
    }
  }
  const facts: [string, string][] = [["Order date", data.orderDate], ...(data.expectedDate ? ([["Expected", data.expectedDate]] as [string, string][]) : [])];
  facts.forEach(([label, value], i) => {
    pdf.text(440, 154 + i * 14, label, { size: 9, gray: 0.45 });
    pdf.text(RIGHT, 154 + i * 14, value, { size: 10, align: "right" });
  });

  y = Math.max(y, y2, 154 + facts.length * 14) + 34;
  const header = (at: number) => {
    pdf.rect(LEFT, at - 12, RIGHT - LEFT, 18, 0.94);
    pdf.text(LEFT + 6, at, "Item", { size: 9, font: "bold" });
    pdf.text(370, at, "Qty", { size: 9, font: "bold", align: "right" });
    pdf.text(450, at, "Cost", { size: 9, font: "bold", align: "right" });
    pdf.text(RIGHT - 6, at, "Amount", { size: 9, font: "bold", align: "right" });
  };
  header(y);
  y += 22;
  for (const line of data.lines) {
    const described = wrapText(line.description, 300, 10);
    if (y + described.length * 13 > BOTTOM) {
      pdf.addPage();
      y = 72;
      header(y);
      y += 22;
    }
    described.forEach((t, i) => pdf.text(LEFT + 6, y + i * 13, t, { size: 10 }));
    pdf.text(370, y, showQuantity(line.quantityMilli), { size: 10, align: "right" });
    pdf.text(450, y, fmt(line.unitCost), { size: 10, align: "right" });
    pdf.text(RIGHT - 6, y, fmt(lineValue(line.quantityMilli, line.unitCost)), { size: 10, align: "right" });
    y += described.length * 13 + 6;
    pdf.line(LEFT, y - 9, RIGHT, y - 9, { gray: 0.88 });
  }
  if (y + 60 > BOTTOM) {
    pdf.addPage();
    y = 72;
  }
  y += 10;
  pdf.text(450, y, "Total", { size: 11, font: "bold", align: "right" });
  pdf.text(RIGHT - 6, y, fmt(poTotal(data.lines)), { size: 11, font: "bold", align: "right" });
  if (data.memo) {
    y += 30;
    for (const t of wrapText(data.memo, RIGHT - LEFT, 10).slice(0, 10)) {
      if (y > BOTTOM) break;
      pdf.text(LEFT, y, t, { size: 10, gray: 0.25 });
      y += 13;
    }
  }
  return pdf.toBytes({ title: `${number} · ${data.vendor.name}` });
}
