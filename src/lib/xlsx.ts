/**
 * Reads the cells of an Excel workbook (.xlsx), with no package.
 *
 * An .xlsx file is a zip archive of XML text files: one list of sheets, one file per
 * sheet, and a shared list of text values. This file opens the zip with Node's built-in
 * `zlib`, then reads those XML files with simple patterns. It only reads values (no
 * formulas, formatting or charts), which is all an import needs. Tested in tests/xlsx.test.ts.
 */
import { inflateRawSync } from "node:zlib";

export type Sheet = {
  name: string;
  /** Cell text by row and column, top-left first. Empty cells are "". */
  rows: string[][];
};

/** Workbooks bigger than this inside are refused (a normal export is well under 1 MB). */
const MAX_PART_BYTES = 20_000_000;

export class XlsxError extends Error {}

// ─── Zip ────────────────────────────────────────────────────────────────────

type ZipEntry = { name: string; method: number; size: number; compressedSize: number; offset: number };

/** Lists the files in a zip archive, from its table of contents at the end. */
function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The "end of central directory" record is in the last 22 to 65,557 bytes.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new XlsxError("This isn't an Excel (.xlsx) file.");
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) {
      throw new XlsxError("The file is damaged (its table of contents can't be read).");
    }
    if (view.getUint16(p + 8, true) & 1) throw new XlsxError("The file is password-protected.");
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    entries.push({
      method: view.getUint16(p + 10, true),
      compressedSize: view.getUint32(p + 20, true),
      size: view.getUint32(p + 24, true),
      offset: view.getUint32(p + 42, true),
      name: decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength)),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** The text of one file inside the zip. */
function readEntry(bytes: Uint8Array, entry: ZipEntry): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.offset;
  if (p + 30 > bytes.length || view.getUint32(p, true) !== 0x04034b50) {
    throw new XlsxError(`The file is damaged (${entry.name} can't be found).`);
  }
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (entry.size > MAX_PART_BYTES) throw new XlsxError("The workbook is too big to import.");
  let raw: Uint8Array;
  if (entry.method === 0) raw = data;
  else if (entry.method === 8) {
    try {
      raw = inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES });
    } catch {
      throw new XlsxError(`The file is damaged (${entry.name} can't be unpacked).`);
    }
  } else throw new XlsxError("The workbook uses a kind of compression Augustan can't read.");
  return new TextDecoder().decode(raw);
}

// ─── XML ────────────────────────────────────────────────────────────────────

/** Turns &amp;, &lt;, &#233; and the like back into characters. */
function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, code: string) => {
    const c = code.toLowerCase();
    if (c === "amp") return "&";
    if (c === "lt") return "<";
    if (c === "gt") return ">";
    if (c === "quot") return '"';
    if (c === "apos") return "'";
    const n = c.startsWith("#x") ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : "";
  });
}

/** The attributes of one XML tag, by name (a prefix like r: is dropped). */
function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) {
    out[m[1].replace(/^\w+:/, "")] = decodeXml(m[2]);
  }
  return out;
}

/** The text of a cell or shared string: every <t> piece joined, skipping pronunciation hints. */
function textOf(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  for (const m of clean.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += decodeXml(m[1] ?? "");
  return out;
}

/** "B12" → column 1 (counting from 0). */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? "";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function readSheet(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  let nextRow = 0;
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNumber = Number(attributes(rowMatch[1]).r);
    const r = Number.isInteger(rowNumber) && rowNumber > 0 ? rowNumber - 1 : nextRow;
    nextRow = r + 1;
    const cells: string[] = [];
    let nextColumn = 0;
    for (const c of (rowMatch[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = attributes(c[1]);
      const col = attrs.r ? columnIndex(attrs.r) : nextColumn;
      nextColumn = col + 1;
      const body = c[2] ?? "";
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: string;
      if (attrs.t === "s") value = shared[Number(v)] ?? "";
      else if (attrs.t === "inlineStr") value = textOf(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
      else if (attrs.t === "b") value = v === "1" ? "TRUE" : "FALSE";
      else value = decodeXml(v ?? "");
      if (col < 0 || col > 16_383) continue;
      while (cells.length < col) cells.push("");
      cells[col] = value;
    }
    while (rows.length < r) rows.push([]);
    rows[r] = cells;
  }
  return rows;
}

/** Reads every sheet of an .xlsx file, in the order the workbook lists them. */
export function readXlsx(bytes: Uint8Array): Sheet[] {
  const entries = zipEntries(bytes);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, ""), e]));
  const part = (name: string) => {
    const entry = byName.get(name);
    return entry ? readEntry(bytes, entry) : null;
  };
  const workbook = part("xl/workbook.xml");
  if (!workbook) throw new XlsxError("This isn't an Excel (.xlsx) file.");

  const shared: string[] = [];
  const sharedXml = part("xl/sharedStrings.xml");
  if (sharedXml) for (const m of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));

  const targets = new Map<string, string>();
  for (const m of (part("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attributes(m[0]);
    if (a.Id && a.Target) targets.set(a.Id, a.Target);
  }

  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const a = attributes(m[0]);
    const target = targets.get(a.id);
    if (!target) continue;
    // Targets are relative to xl/ ("worksheets/sheet1.xml") or absolute ("/xl/worksheets/sheet1.xml").
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = part(path);
    if (xml !== null) sheets.push({ name: a.name ?? "", rows: readSheet(xml, shared) });
  }
  if (sheets.length === 0) throw new XlsxError("The workbook has no sheets.");
  return sheets;
}
