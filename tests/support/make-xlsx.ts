/**
 * Builds small .xlsx files for tests (and the sample file in docs/samples), so tests never
 * need a real export. Numbers become number cells; text becomes shared strings or, with
 * `inlineStrings`, inline text (Toast's exports use inline text).
 */
import { crc32, deflateRawSync } from "node:zlib";

export type TestSheet = { name: string; rows: (string | number | null)[][] };

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function columnName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** A zip archive; entries are deflated unless `store` is set. */
export function makeZip(files: { name: string; text: string }[], store = false): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.text, "utf8");
    const data = store ? raw : deflateRawSync(raw);
    const name = Buffer.from(f.name, "utf8");
    const crc = crc32(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(name.length, 26);
    local.push(head, name, data);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(store ? 0 : 8, 10);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += head.length + name.length + data.length;
  }
  const dirSize = central.reduce((t, b) => t + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirSize, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, ...central, end]));
}

export function makeXlsx(sheets: TestSheet[], options: { inlineStrings?: boolean; store?: boolean } = {}): Uint8Array {
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const cellXml = (value: string | number | null, ref: string) => {
    if (value === null || value === "") return "";
    if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
    if (options.inlineStrings) return `<c r="${ref}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`;
    if (!sharedIndex.has(value)) {
      sharedIndex.set(value, shared.length);
      shared.push(value);
    }
    return `<c r="${ref}" t="s"><v>${sharedIndex.get(value)}</v></c>`;
  };
  const sheetFiles = sheets.map((sheet, i) => {
    const rows = sheet.rows
      .map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cellXml(v, `${columnName(c)}${r + 1}`)).join("")}</row>`)
      .join("");
    return {
      name: `xl/worksheets/sheet${i + 1}.xml`,
      text: `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
    };
  });
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const files = [
    {
      name: "[Content_Types].xml",
      text:
        `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        sheets
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join("") +
        `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
    },
    {
      name: "_rels/.rels",
      text: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      text: `<?xml version="1.0" encoding="UTF-8"?><workbook ${ns}><sheets>${sheets
        .map((s, i) => `<sheet name="${escape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    },
    ...sheetFiles,
    {
      name: "xl/sharedStrings.xml",
      text: `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared
        .map((s) => `<si><t xml:space="preserve">${escape(s)}</t></si>`)
        .join("")}</sst>`,
    },
  ];
  return makeZip(files, options.store);
}

/**
 * A made-up Toast Sales Summary for one shop and month, in the same layout as a real
 * export (only the sheets the importer reads, plus a few it ignores).
 */
export function toastSummarySheets(o: {
  from: string;
  to: string;
  shop?: string | null;
  gross: number;
  discounts: number;
  tax: number;
  tips: number;
  giftSold?: number;
  cash: number;
  card: number;
  gift?: number;
  other?: number;
  unpaid?: number;
  extraPaymentType?: string;
}): TestSheet[] {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const net = r2(o.gross - o.discounts);
  const giftSold = o.giftSold ?? 0;
  const total = r2(net + o.tax + o.tips + giftSold);
  const payTotal = r2(o.cash + o.card + (o.gift ?? 0) + (o.other ?? 0));
  const allData: (string | number | null)[][] = [[`SalesSummary_${o.from}_${o.to}`]];
  if (o.shop !== null) allData.push([`-${o.shop ?? "Riverside Creamery"}`]);
  allData.push(["Revenue summary", ""], ["Net sales", net]);
  const paymentRows: (string | number | null)[][] = [
    ["Payment type", "Payment sub type", "Count", "Amount", "Tips", "Grat", "Tax amount", "Refunds", "Tip refunds", "Legacy tips", "Total", "Tips/Grat %"],
    ["Cash", "", 10, o.cash, 0, 0, 0, 0, 0, 0, o.cash, 0],
    ["Credit/debit", "", 20, r2(o.card - o.tips), o.tips, 0, 0, 0, 0, o.tips, o.card, 4],
    ["Credit/debit", "VISA", 15, r2(o.card - o.tips), o.tips, 0, 0, 0, 0, o.tips, o.card, 4],
  ];
  if (o.gift) paymentRows.push(["Gift Card", "", 2, o.gift, 0, 0, 0, 0, 0, 0, o.gift, 0]);
  if (o.other) paymentRows.push(["Other", "", 1, o.other, 0, 0, 0, 0, 0, 0, o.other, 0], ["Other", "Scan to Pay", 1, o.other, 0, 0, 0, 0, 0, 0, o.other, 0]);
  if (o.extraPaymentType) paymentRows.push([o.extraPaymentType, "", 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  paymentRows.push(["Total", "", 30, r2(payTotal - o.tips), o.tips, 0, o.tax, 0, 0, o.tips, payTotal, 3]);
  return [
    { name: "All data", rows: allData },
    {
      name: "Revenue summary",
      rows: [
        ["Net sales", "Gratuity", "Tax amount", "Fundraising Contributions", "Cash rounding", "Tips", "Deferred (gift cards)", "Deferred (house accounts)", "deferredTaxAmount", "Paid in total", "Total"],
        [net, 0, o.tax, null, null, o.tips, giftSold, null, 0, 0, total],
      ],
    },
    { name: "Net sales summary", rows: [["Gross sales", "Sales discounts", "Sales refunds", "Net sales"], [o.gross, -o.discounts, 0, net]] },
    { name: "Tip summary", rows: [["Tips collected", "Tips refunded", "Total tips"], [o.tips, 0, o.tips]] },
    { name: "Payments summary", rows: paymentRows },
    { name: "Unpaid orders summary", rows: [["Unpaid amount"], [o.unpaid ?? 0]] },
    { name: "Sales by day", rows: [["yyyyMMdd", "Net sales", "Total orders", "Total guests"], [20260701, net, 100, 100]] },
  ];
}
