/**
 * Report downloads: a report as a plain table, written as CSV rows or a PDF. The data
 * completeness badge ("Incomplete" and what's missing) goes at the top of both.
 * Pure (no database), tested in tests/completeness.test.ts; the tables are built in
 * report-export-data.ts.
 */
import { formatMoney, money } from "@/lib/money";
import { fitText, PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, wrapText } from "@/lib/pdf";

/** A cell: an amount in cents, text (e.g. "12.5%"), or empty. */
export type ExportCell = bigint | string | null;
export type ExportRow = { label: string; cells: ExportCell[]; style?: "heading" | "total" | "strong" };
export type ExportTable = {
  title: string;
  /** e.g. "Demo Creamery LLC · 2026-11-01 to 2026-11-30". */
  subtitle: string;
  currency: string;
  /** Headings of the amount columns. */
  columns: string[];
  rows: ExportRow[];
  notes?: string[];
};

/** Amounts as plain numbers ("1234.56") so spreadsheets can add them up. */
export function centsText(cents: bigint): string {
  const neg = cents < 0n;
  const abs = neg ? -cents : cents;
  return `${neg ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

/** The table as CSV rows: title, subtitle, the badge lines, a blank row, then the table. */
export function exportCsvRows(table: ExportTable, badge: readonly string[]): (string | null)[][] {
  return [
    [table.title],
    [table.subtitle],
    ...badge.map((line) => [line]),
    [],
    ["", ...table.columns],
    ...table.rows.map((r) => [r.label, ...r.cells.map((c) => (typeof c === "bigint" ? centsText(c) : c))]),
    ...(table.notes?.length ? [[], ...table.notes.map((n) => [n])] : []),
  ];
}

const LEFT = 40;
const RIGHT = PAGE_WIDTH - 40;
const BOTTOM = PAGE_HEIGHT - 50;

/** The table as a PDF, the badge in a shaded box under the title. */
export function exportPdf(table: ExportTable, badge: readonly string[]): Uint8Array {
  const pdf = new PdfDocument();
  const fmt = (c: ExportCell) => (c === null ? "" : typeof c === "bigint" ? formatMoney(money(c, table.currency)) : c);
  const n = table.columns.length;
  const size = n > 4 ? 7.5 : 9;
  const labelWidth = Math.max(150, RIGHT - LEFT - n * 72);
  const colWidth = (RIGHT - LEFT - labelWidth) / Math.max(n, 1);
  const colRight = (i: number) => LEFT + labelWidth + colWidth * (i + 1);

  let y = 60;
  pdf.text(LEFT, y, table.title, { size: 16, font: "bold" });
  y += 16;
  pdf.text(LEFT, y, fitText(table.subtitle, RIGHT - LEFT, 10), { size: 10, gray: 0.35 });
  y += 14;

  if (badge.length) {
    const lines = badge.flatMap((b, i) => wrapText(i === 0 ? b : `•  ${b}`, RIGHT - LEFT - 20, 9));
    const height = 14 + lines.length * 12;
    pdf.rect(LEFT, y, RIGHT - LEFT, height, 0.9);
    pdf.text(LEFT + 8, y + 13, badge[0].startsWith("Incomplete") ? "INCOMPLETE" : "CHECK", { size: 9, font: "bold" });
    lines.slice(badge[0].startsWith("Incomplete") ? 1 : 0).forEach((l, i) => pdf.text(LEFT + 10, y + 26 + i * 12, l, { size: 9 }));
    y += height + 10;
  }

  const header = () => {
    y += 14;
    table.columns.forEach((c, i) => pdf.text(colRight(i) - 4, y, fitText(c, colWidth - 6, size, "bold"), { size, font: "bold", align: "right" }));
    y += 4;
    pdf.line(LEFT, y, RIGHT, y, { gray: 0.6 });
  };
  header();
  for (const r of table.rows) {
    const step = r.style === "heading" ? 18 : 13;
    if (y + step > BOTTOM) {
      pdf.addPage();
      y = 50;
      header();
    }
    y += step;
    if (r.style === "total" || r.style === "strong") pdf.line(LEFT, y - 10, RIGHT, y - 10, { gray: 0.8 });
    const font = r.style ? "bold" : "regular";
    pdf.text(r.style === "heading" || r.style === "strong" ? LEFT : LEFT + 8, y, fitText(r.label, labelWidth - 12, size, font), { size, font, gray: r.style === "heading" ? 0.35 : 0 });
    r.cells.forEach((c, i) => pdf.text(colRight(i) - 4, y, fitText(fmt(c), colWidth - 4, size, font), { size, font, align: "right" }));
  }
  for (const note of table.notes ?? []) {
    for (const l of wrapText(note, RIGHT - LEFT, 8)) {
      if (y + 12 > BOTTOM) {
        pdf.addPage();
        y = 50;
      }
      y += 12;
      pdf.text(LEFT, y, l, { size: 8, gray: 0.4 });
    }
  }
  return pdf.toBytes({ title: table.title });
}
