/**
 * Checks to print on "check on top, two stubs" paper (letter size), the kind sold with the bank's
 * details and the magnetic (MICR) line already printed. We print the date, payee, amount, amount in
 * words, memo and the two stubs; never the bank account or routing numbers.
 */
import { fitText, PAGE_WIDTH, PdfDocument, wrapText } from "@/lib/pdf";
import { formatMoney, money } from "@/lib/money";
import { amountInWords, checkAmountText, type Check } from "./checks";

const LEFT = 36;
const RIGHT = PAGE_WIDTH - 36;
const PART = 264; // a third of the page

function longDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function checksPdf(data: { company: string; companyAddress: string | null; currency: string; checks: readonly Check[] }): Uint8Array {
  const pdf = new PdfDocument();
  const fmt = (n: bigint) => formatMoney(money(n, data.currency));
  data.checks.forEach((c, i) => {
    if (i > 0) pdf.addPage();
    // The check
    pdf.text(LEFT, 42, fitText(data.company, 300, 12, "bold"), { size: 12, font: "bold" });
    let y = 42;
    for (const line of data.companyAddress ? wrapText(data.companyAddress, 260, 8).slice(0, 3) : []) {
      y += 11;
      pdf.text(LEFT, y, line, { size: 8, gray: 0.3 });
    }
    pdf.text(RIGHT, 42, String(c.checkNumber), { size: 12, font: "bold", align: "right" });
    pdf.text(RIGHT - 110, 84, "DATE", { size: 7, gray: 0.45 });
    pdf.text(RIGHT, 84, longDate(c.date), { size: 10, align: "right" });
    pdf.text(LEFT, 124, "PAY TO THE", { size: 7, gray: 0.45 });
    pdf.text(LEFT, 132, "ORDER OF", { size: 7, gray: 0.45 });
    pdf.text(LEFT + 52, 132, fitText(c.payee, 330, 11, "bold"), { size: 11, font: "bold" });
    pdf.line(LEFT + 50, 136, RIGHT - 130, 136, { gray: 0.4 });
    pdf.text(RIGHT, 132, `$${checkAmountText(c.amount)}`, { size: 11, font: "bold", align: "right" });
    pdf.text(LEFT, 162, fitText(`${amountInWords(c.amount)} ${"*".repeat(60)}`, RIGHT - LEFT - 60, 10), { size: 10 });
    pdf.text(RIGHT, 162, "DOLLARS", { size: 8, gray: 0.45, align: "right" });
    pdf.line(LEFT, 166, RIGHT - 50, 166, { gray: 0.4 });
    y = 184;
    for (const line of c.payeeAddress ? wrapText(c.payeeAddress, 240, 9).slice(0, 4) : []) {
      pdf.text(LEFT + 52, y, line, { size: 9 });
      y += 11;
    }
    const memo = c.lines.map((l) => l.reference ?? l.bill).join(", ");
    pdf.text(LEFT, 228, "MEMO", { size: 7, gray: 0.45 });
    pdf.text(LEFT + 30, 228, fitText(memo, 250, 9), { size: 9 });
    pdf.line(LEFT + 28, 231, LEFT + 290, 231, { gray: 0.4 });
    pdf.line(RIGHT - 210, 231, RIGHT, 231, { gray: 0.4 });
    pdf.text(RIGHT - 210, 240, "AUTHORIZED SIGNATURE", { size: 6, gray: 0.45 });
    // Two stubs: one for the vendor, one for the records
    for (const top of [PART, PART * 2]) {
      pdf.text(LEFT, top + 36, fitText(data.company, 260, 10, "bold"), { size: 10, font: "bold" });
      pdf.text(RIGHT, top + 36, `Check ${c.checkNumber} · ${longDate(c.date)}`, { size: 10, align: "right" });
      pdf.text(LEFT, top + 54, `Paid to ${fitText(c.payee, 380, 10)}`, { size: 10 });
      let ly = top + 80;
      pdf.text(LEFT, ly, "BILL", { size: 7, font: "bold", gray: 0.45 });
      pdf.text(LEFT + 120, ly, "THEIR INVOICE", { size: 7, font: "bold", gray: 0.45 });
      pdf.text(RIGHT, ly, "AMOUNT", { size: 7, font: "bold", gray: 0.45, align: "right" });
      const shown = c.lines.slice(0, 9);
      for (const l of shown) {
        ly += 14;
        pdf.text(LEFT, ly, l.bill, { size: 9 });
        pdf.text(LEFT + 120, ly, fitText(l.reference ?? "", 250, 9), { size: 9 });
        pdf.text(RIGHT, ly, fmt(l.amount), { size: 9, align: "right" });
      }
      if (c.lines.length > shown.length) {
        ly += 14;
        pdf.text(LEFT, ly, `and ${c.lines.length - shown.length} more`, { size: 9, gray: 0.4 });
      }
      ly += 8;
      pdf.line(RIGHT - 160, ly, RIGHT, ly, { gray: 0.5 });
      ly += 14;
      pdf.text(RIGHT - 160, ly, "Total", { size: 10, font: "bold" });
      pdf.text(RIGHT, ly, fmt(c.amount), { size: 10, font: "bold", align: "right" });
    }
  });
  return pdf.toBytes({ title: data.checks.length === 1 ? `Check ${data.checks[0].checkNumber}` : "Checks" });
}
