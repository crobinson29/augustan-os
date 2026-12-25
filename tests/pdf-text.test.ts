import { describe, expect, test } from "vitest";
import { PdfDocument } from "@/lib/pdf";
import { parseCMap, pdfText } from "@/lib/pdf-text";
import { makePdf, onePage } from "./support/make-pdf";

const lines = (bytes: Uint8Array) => pdfText(bytes).pages.flat();

describe("pdfText", () => {
  test("reads our own PDFs, top to bottom, with columns on one line", () => {
    const doc = new PdfDocument();
    doc.text(50, 60, "Fresh Dairy Supply", { size: 16, font: "bold" });
    doc.text(50, 100, "Invoice #", { size: 10 });
    doc.text(150, 100, "INV-2041");
    doc.text(50, 120, "Total due");
    doc.text(560, 120, "$1,234.50", { align: "right" });
    doc.addPage();
    doc.text(50, 60, "Page two (thanks)");
    const { pages } = pdfText(doc.toBytes({ title: "t" }));
    expect(pages).toHaveLength(2);
    expect(pages[0][0]).toBe("Fresh Dairy Supply");
    expect(pages[0][1]).toMatch(/^Invoice #\s+INV-2041$/);
    expect(pages[0][2]).toMatch(/^Total due\s+\$1,234\.50$/);
    expect(pages[1]).toEqual(["Page two (thanks)"]);
  });

  test("compressed streams, TJ kerning and word gaps, T* and Tm", () => {
    const content = [
      "BT /F1 12 Tf 14 TL 72 700 Td [(Inv) -20 (oice) -300 (Date:) ] TJ T* (12/03/2026) Tj ET",
      "BT /F1 10 Tf 1 0 0 1 72 600 Tm (Amount Due) Tj 1 0 0 1 400 600 Tm (\\(845.00\\)) Tj ET",
    ].join("\n");
    expect(lines(onePage(content, { compress: true }))).toEqual(["Invoice Date:", "12/03/2026", "Amount Due   (845.00)"]);
  });

  test("octal escapes, hex strings and Windows-1252 bytes", () => {
    const content = "BT /F1 10 Tf 72 700 Td (Caf\\351 \\223quoted\\224) Tj 0 -20 Td <54 6F 74 61 6C> Tj ET";
    expect(lines(onePage(content))).toEqual(["Café “quoted”", "Total"]);
  });

  test("two-byte fonts read through their ToUnicode map, in an object stream", () => {
    const cmap = [
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
      "1 begincodespacerange <0000> <FFFF> endcodespacerange",
      "2 beginbfchar <0003> <0020> <0010> <0024> endbfchar",
      "2 beginbfrange <0011> <001A> <0030> <0020> <0021> [<0054> <006F>] endbfrange",
      "endcmap end end",
    ].join("\n");
    const content = "BT /F2 11 Tf 72 700 Td <00200021000300100012001300140015> Tj ET";
    const pdf = onePage(content, {
      f2: 6,
      compress: true,
      extra: {
        6: "<< /Type /Font /Subtype /Type0 /BaseFont /ABC+Arial /Encoding /Identity-H /DescendantFonts [8 0 R] /ToUnicode 7 0 R >>",
        7: { dict: "<< >>", stream: cmap, compress: true },
        8: "<< /Type /Font /Subtype /CIDFontType2 /DW 600 >>",
      },
      objectStream: [1, 2, 3, 6, 8],
    });
    expect(lines(pdf)).toEqual(["To $1234"]);
  });

  test("page tree order, inherited resources and content arrays", () => {
    const pdf = makePdf({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [4 0 R 3 0 R] /Count 2 /Resources << /Font << /F1 9 0 R >> >> >>",
      3: "<< /Type /Page /Parent 2 0 R /Contents [5 0 R 6 0 R] >>",
      4: "<< /Type /Page /Parent 2 0 R /Contents 7 0 R >>",
      5: { dict: "<< >>", stream: "BT /F1 10 Tf 72 700 Td" },
      6: { dict: "<< >>", stream: "(second page) Tj ET" },
      7: { dict: "<< >>", stream: "q 2 0 0 2 0 0 cm BT /F1 10 Tf 36 350 Td (first page) Tj ET Q" },
      9: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    });
    expect(pdfText(pdf).pages).toEqual([["first page"], ["second page"]]);
  });

  test("a scan (only an image) or something that isn't a PDF gives no text", () => {
    const content = "q 600 0 0 800 0 0 cm BI /W 2 /H 1 /CS /G /BPC 8 ID \u0000\u00ff EI Q";
    expect(lines(onePage(content))).toEqual([]);
    expect(pdfText(new TextEncoder().encode("hello")).pages).toEqual([]);
    expect(pdfText(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0x00])).pages).toEqual([]);
  });

  test("broken compressed data and wrong lengths don't throw", () => {
    const pdf = makePdf({
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      3: "<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      4: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      5: "<< /Length 9999 /Filter /FlateDecode >>\nstream\nnot zlib at all\nendstream",
    });
    expect(lines(pdf)).toEqual([]);
  });
});

describe("parseCMap", () => {
  test("bfchar and bfrange, one-byte codes", () => {
    const { map, twoByte } = parseCMap(new TextEncoder().encode("1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <41> <0042> endbfchar 1 beginbfrange <61> <63> <0078> endbfrange"));
    expect(twoByte).toBe(false);
    expect([map.get(0x41), map.get(0x61), map.get(0x63)]).toEqual(["B", "x", "z"]);
  });
});
