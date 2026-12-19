import { describe, expect, it } from "vitest";
import { readXlsx, XlsxError } from "@/lib/xlsx";
import { makeXlsx, makeZip } from "./support/make-xlsx";

describe("readXlsx", () => {
  it("reads sheet names, text and numbers in order", () => {
    const bytes = makeXlsx([
      { name: "Totals", rows: [["Net sales", 51845.45], ["Tax", 4682.62]] },
      { name: "Second", rows: [["only"]] },
    ]);
    const sheets = readXlsx(bytes);
    expect(sheets.map((s) => s.name)).toEqual(["Totals", "Second"]);
    expect(sheets[0].rows).toEqual([["Net sales", "51845.45"], ["Tax", "4682.62"]]);
    expect(sheets[1].rows).toEqual([["only"]]);
  });

  it("reads inline text, special characters and uncompressed files", () => {
    const bytes = makeXlsx([{ name: "A & B", rows: [["Pat's <best> & \"co\"", 1]] }], {
      inlineStrings: true,
      store: true,
    });
    const [sheet] = readXlsx(bytes);
    expect(sheet.name).toBe("A & B");
    expect(sheet.rows[0]).toEqual(['Pat\'s <best> & "co"', "1"]);
  });

  it("keeps empty cells and rows in place", () => {
    const bytes = makeXlsx([{ name: "S", rows: [["a", null, "c"], [], [null, 5]] }]);
    expect(readXlsx(bytes)[0].rows).toEqual([["a", "", "c"], [], ["", "5"]]);
  });

  it("reads cells written in other common ways", () => {
    const sheet =
      `<worksheet><sheetData><row r="2"><c r="C2" t="b"><v>1</v></c><c r="D2" t="str"><v>x&#233;</v></c>` +
      `<c r="E2"/></row></sheetData></worksheet>`;
    const bytes = makeZip([
      { name: "xl/workbook.xml", text: `<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      {
        name: "xl/_rels/workbook.xml.rels",
        text: `<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml" Type="x"/></Relationships>`,
      },
      { name: "xl/worksheets/sheet1.xml", text: sheet },
    ]);
    expect(readXlsx(bytes)[0].rows).toEqual([[], ["", "", "TRUE", "xé", ""]]);
  });

  it("refuses files that aren't workbooks", () => {
    expect(() => readXlsx(new TextEncoder().encode("Date,Amount\n2026-01-01,5"))).toThrow(XlsxError);
    expect(() => readXlsx(makeZip([{ name: "readme.txt", text: "hi" }]))).toThrow("isn't an Excel");
  });
});
