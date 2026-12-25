import { inflateSync } from "node:zlib";
import { HELVETICA } from "./pdf";

/**
 * Reads the text out of a PDF that has real text in it (most bills emailed as PDFs), with no
 * package and no outside service. Scans and photos saved as PDF have no text: the result is then
 * empty and the caller says so. Text comes back as lines, top to bottom, left to right, per page.
 *
 * Supported: plain and Flate-compressed streams, object streams, page trees, fonts with a
 * ToUnicode map (one- and two-byte codes), WinAnsi/standard fonts (bytes as Latin-1), Tj, TJ,
 * ', ", Td, TD, Tm, T*, cm. Encrypted PDFs give no text.
 */

const MAX_INFLATED = 40 * 1024 * 1024;
const MAX_OBJECTS = 50_000;

type PdfValue = number | string | boolean | null | PdfName | PdfRef | PdfString | PdfValue[] | PdfDict;
class PdfName {
  constructor(readonly name: string) {}
}
class PdfRef {
  constructor(readonly num: number) {}
}
class PdfString {
  constructor(readonly bytes: Uint8Array) {}
}
type PdfDict = { [key: string]: PdfValue } & { __dict?: true };
type PdfObject = { value: PdfValue; stream?: Uint8Array };

const isDict = (v: PdfValue | undefined): v is PdfDict => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof PdfName) && !(v instanceof PdfRef) && !(v instanceof PdfString);
const nameOf = (v: PdfValue | undefined) => (v instanceof PdfName ? v.name : null);

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

/** A small PDF tokenizer/parser over bytes (objects and content streams share it). */
class Lexer {
  pos = 0;
  constructor(readonly b: Uint8Array, start = 0) {
    this.pos = start;
  }
  skipWs() {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 0x0a && b[this.pos] !== 0x0d) this.pos++;
      } else break;
    }
  }
  /** Next token: a value, or an operator/keyword as { op }. Null at the end. */
  next(): PdfValue | { op: string } | undefined {
    this.skipWs();
    const b = this.b;
    if (this.pos >= b.length) return undefined;
    const c = b[this.pos];
    if (c === 0x2f) {
      this.pos++;
      let s = "";
      while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) {
        if (b[this.pos] === 0x23 && this.pos + 2 < b.length) {
          s += String.fromCharCode(parseInt(String.fromCharCode(b[this.pos + 1], b[this.pos + 2]), 16));
          this.pos += 3;
        } else s += String.fromCharCode(b[this.pos++]);
      }
      return new PdfName(s);
    }
    if (c === 0x28) return this.literal();
    if (c === 0x3c) {
      if (b[this.pos + 1] === 0x3c) {
        this.pos += 2;
        return this.dict();
      }
      return this.hex();
    }
    if (c === 0x3e && b[this.pos + 1] === 0x3e) {
      this.pos += 2;
      return { op: ">>" };
    }
    if (c === 0x5b) {
      this.pos++;
      const arr: PdfValue[] = [];
      for (;;) {
        const t = this.next();
        if (t === undefined) return arr;
        if (isOp(t)) {
          if (t.op === "]") return arr;
          if (t.op === "R" && arr.length >= 2) {
            arr.pop();
            const num = arr.pop() as number;
            arr.push(new PdfRef(num));
          }
          continue;
        }
        arr.push(t);
      }
    }
    if (c === 0x5d || c === 0x7b || c === 0x7d || c === 0x29 || c === 0x3e) {
      this.pos++;
      return { op: String.fromCharCode(c) };
    }
    let s = "";
    while (this.pos < b.length && !WS.has(b[this.pos]) && !DELIM.has(b[this.pos])) s += String.fromCharCode(b[this.pos++]);
    if (s === "") {
      this.pos++;
      return { op: "" };
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return Number(s);
    if (s === "true") return true;
    if (s === "false") return false;
    if (s === "null") return null;
    return { op: s };
  }
  private dict(): PdfDict {
    const d: PdfDict = {};
    const items: PdfValue[] = [];
    for (;;) {
      const t = this.next();
      if (t === undefined) break;
      if (isOp(t)) {
        if (t.op === ">>") break;
        if (t.op === "R" && items.length >= 2) {
          items.pop();
          const num = items.pop() as number;
          items.push(new PdfRef(num));
        }
        continue;
      }
      items.push(t);
    }
    for (let i = 0; i + 1 < items.length; i += 2) {
      const k = nameOf(items[i]);
      if (k) d[k] = items[i + 1];
    }
    return d;
  }
  private literal(): PdfString {
    const b = this.b;
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 0x5c) {
        const n = b[this.pos++];
        if (n === 0x6e) out.push(0x0a);
        else if (n === 0x72) out.push(0x0d);
        else if (n === 0x74) out.push(0x09);
        else if (n === 0x62) out.push(0x08);
        else if (n === 0x66) out.push(0x0c);
        else if (n === 0x0d) {
          if (b[this.pos] === 0x0a) this.pos++;
        } else if (n === 0x0a) {
          /* line continuation */
        } else if (n >= 0x30 && n <= 0x37) {
          let v = n - 0x30;
          for (let k = 0; k < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; k++) v = v * 8 + (b[this.pos++] - 0x30);
          out.push(v & 0xff);
        } else out.push(n);
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return new PdfString(Uint8Array.from(out));
  }
  private hex(): PdfString {
    const b = this.b;
    this.pos++;
    let s = "";
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const ch = String.fromCharCode(b[this.pos++]);
      if (/[0-9a-fA-F]/.test(ch)) s += ch;
    }
    this.pos++;
    if (s.length % 2) s += "0";
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
    return new PdfString(out);
  }
}

function isOp(t: unknown): t is { op: string } {
  return typeof t === "object" && t !== null && "op" in t && !(t instanceof PdfName);
}

const latin1 = (b: Uint8Array, from = 0, to = b.length) => {
  let s = "";
  for (let i = from; i < to; i++) s += String.fromCharCode(b[i]);
  return s;
};

class Inflater {
  used = 0;
  inflate(data: Uint8Array): Uint8Array | null {
    if (this.used >= MAX_INFLATED) return null;
    try {
      const out = inflateSync(data, { maxOutputLength: MAX_INFLATED - this.used, finishFlush: 2 /* Z_SYNC_FLUSH: tolerate truncated streams */ });
      this.used += out.length;
      return new Uint8Array(out.buffer, out.byteOffset, out.length);
    } catch {
      return null;
    }
  }
}

function decodeStream(dict: PdfDict, raw: Uint8Array, inf: Inflater): Uint8Array | null {
  const f = dict.Filter;
  const filters = Array.isArray(f) ? f.map(nameOf) : f === undefined ? [] : [nameOf(f)];
  let data: Uint8Array | null = raw;
  for (const name of filters) {
    if (!data) return null;
    if (name === "FlateDecode" || name === "Fl") {
      data = inf.inflate(data);
      const parms = Array.isArray(dict.DecodeParms) ? dict.DecodeParms[0] : dict.DecodeParms;
      if (data && isDict(parms) && typeof parms.Predictor === "number" && parms.Predictor >= 10) data = unpredict(data, typeof parms.Columns === "number" ? parms.Columns : 1);
    } else return null; // images and other filters hold no text we read
  }
  return data;
}

/** PNG predictors (used by some object and xref streams). */
function unpredict(data: Uint8Array, columns: number): Uint8Array {
  const row = columns + 1;
  const rows = Math.floor(data.length / row);
  const out = new Uint8Array(rows * columns);
  for (let r = 0; r < rows; r++) {
    const type = data[r * row];
    for (let c = 0; c < columns; c++) {
      const x = data[r * row + 1 + c];
      const left = c > 0 ? out[r * columns + c - 1] : 0;
      const up = r > 0 ? out[(r - 1) * columns + c] : 0;
      const ul = r > 0 && c > 0 ? out[(r - 1) * columns + c - 1] : 0;
      let v = x;
      if (type === 1) v = x + left;
      else if (type === 2) v = x + up;
      else if (type === 3) v = x + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - ul;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - ul);
        v = x + (pa <= pb && pa <= pc ? left : pb <= pc ? up : ul);
      }
      out[r * columns + c] = v & 0xff;
    }
  }
  return out;
}

/** Finds every "n g obj … endobj" in the file (no xref needed, so damaged files still read). */
function readObjects(bytes: Uint8Array, inf: Inflater): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const text = latin1(bytes);
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  const streams: { dict: PdfDict; raw: Uint8Array }[] = [];
  while ((m = re.exec(text)) && objects.size < MAX_OBJECTS) {
    const num = Number(m[1]);
    const lx = new Lexer(bytes, m.index + m[0].length);
    const value = lx.next();
    if (value === undefined || isOp(value)) continue;
    let stream: Uint8Array | undefined;
    if (isDict(value)) {
      const save = lx.pos;
      const kw = lx.next();
      if (isOp(kw) && kw.op === "stream") {
        let start = lx.pos;
        if (bytes[start] === 0x0d) start++;
        if (bytes[start] === 0x0a) start++;
        let end = typeof value.Length === "number" ? start + value.Length : -1;
        if (end < 0 || end > bytes.length || !latin1(bytes, end, Math.min(bytes.length, end + 20)).includes("endstream")) {
          end = text.indexOf("endstream", start);
          if (end < 0) end = bytes.length;
          while (end > start && (bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)) end--;
        }
        const raw = bytes.subarray(start, end);
        if (nameOf(value.Type) === "ObjStm") streams.push({ dict: value, raw });
        else stream = raw;
        re.lastIndex = end;
      } else lx.pos = save;
    }
    objects.set(num, { value, stream });
  }
  for (const s of streams) {
    const data = decodeStream(s.dict, s.raw, inf);
    if (!data || typeof s.dict.N !== "number" || typeof s.dict.First !== "number") continue;
    const head = new Lexer(data.subarray(0, s.dict.First));
    const pairs: [number, number][] = [];
    for (let i = 0; i < s.dict.N; i++) {
      const n = head.next(), off = head.next();
      if (typeof n !== "number" || typeof off !== "number") break;
      pairs.push([n, off]);
    }
    for (const [n, off] of pairs) {
      if (objects.has(n)) continue;
      const v = new Lexer(data, s.dict.First + off).next();
      if (v !== undefined && !isOp(v)) objects.set(n, { value: v });
    }
  }
  return objects;
}

type Font = { twoByte: boolean; map: Map<number, string> | null; widths: Map<number, number>; defaultWidth: number };

/** Reads a ToUnicode CMap: bfchar and bfrange entries and whether codes are two bytes. */
export function parseCMap(data: Uint8Array): { map: Map<number, string>; twoByte: boolean } {
  const map = new Map<number, string>();
  const text = latin1(data);
  const hexToNum = (h: string) => parseInt(h, 16);
  const hexToStr = (h: string) => {
    let s = "";
    for (let i = 0; i + 4 <= h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    if (h.length === 2) s = String.fromCharCode(parseInt(h, 16));
    return s;
  };
  let twoByte = false;
  const space = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(text);
  if (space && /<[0-9a-fA-F]{4}>/.test(space[1])) twoByte = true;
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      map.set(hexToNum(p[1]), hexToStr(p[2]));
      if (p[1].length >= 4) twoByte = true;
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const p of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = hexToNum(p[1]), hi = Math.min(hexToNum(p[2]), hexToNum(p[1]) + 65535);
      if (p[1].length >= 4) twoByte = true;
      if (p[3].startsWith("[")) {
        const items = [...p[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => hexToStr(x[1]));
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]);
      } else {
        const start = p[3].slice(1, -1);
        const base = hexToStr(start);
        for (let c = lo; c <= hi; c++) {
          const last = base.charCodeAt(base.length - 1) + (c - lo);
          map.set(c, base.slice(0, -1) + String.fromCharCode(last));
        }
      }
    }
  }
  return { map, twoByte };
}

/** Windows-1252 bytes 0x80–0x9F, which Latin-1 leaves as control characters. */
const WIN = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";

/** The text and its width in thousandths of the font size. */
function decodeText(bytes: Uint8Array, font: Font | undefined): { text: string; width: number } {
  let s = "";
  let width = 0;
  const w = (code: number) => font?.widths.get(code) ?? font?.defaultWidth ?? 500;
  if (font?.twoByte) {
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i] << 8) | bytes[i + 1];
      s += font.map?.get(code) ?? "";
      width += w(code);
    }
    return { text: s, width };
  }
  for (const c of bytes) {
    const m = font?.map?.get(c);
    if (m !== undefined) s += m;
    else if (c >= 0x80 && c <= 0x9f) s += WIN[c - 0x80];
    else s += String.fromCharCode(c);
    width += w(c);
  }
  return { text: s, width };
}

type Run = { x: number; y: number; text: string; size: number; width: number };

/** Runs a page's content stream and collects text runs with their positions. */
function runContent(data: Uint8Array, fonts: Map<string, Font>, runs: Run[]) {
  const lx = new Lexer(data);
  const stack: (PdfValue | { op: string })[] = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const ctmStack: number[][] = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let font: Font | undefined;
  let size = 10;
  const mul = (a: number[], b: number[]) => [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
  const nums = (n: number) => stack.slice(-n).map((v) => (typeof v === "number" ? v : 0));
  /** Adds a run at the current point and moves the point past it (width in thousandths of the size). */
  const show = (text: string, width: number) => {
    const m = mul(tm, ctm);
    const scale = Math.hypot(m[2], m[3]) || 1;
    const adv = (width / 1000) * size;
    if (text) runs.push({ x: m[4], y: m[5], text, size: size * scale, width: adv * (Math.hypot(m[0], m[1]) || 1) });
    tm = mul([1, 0, 0, 1, adv, 0], tm);
  };
  const moveLine = (tx: number, ty: number) => {
    tlm = mul([1, 0, 0, 1, tx, ty], tlm);
    tm = tlm.slice();
  };
  let guard = 0;
  for (;;) {
    if (++guard > 2_000_000) break;
    const t = lx.next();
    if (t === undefined) break;
    if (!isOp(t)) {
      stack.push(t);
      if (stack.length > 64) stack.shift();
      continue;
    }
    switch (t.op) {
      case "q":
        ctmStack.push(ctm);
        break;
      case "Q":
        ctm = ctmStack.pop() ?? [1, 0, 0, 1, 0, 0];
        break;
      case "cm":
        ctm = mul(nums(6), ctm);
        break;
      case "BT":
        tm = [1, 0, 0, 1, 0, 0];
        tlm = tm.slice();
        break;
      case "Tf": {
        const n = stack[stack.length - 2];
        font = fonts.get(nameOf(n as PdfValue) ?? "");
        const s = stack[stack.length - 1];
        if (typeof s === "number") size = s;
        break;
      }
      case "TL":
        leading = nums(1)[0];
        break;
      case "Td": {
        const [tx, ty] = nums(2);
        moveLine(tx, ty);
        break;
      }
      case "TD": {
        const [tx, ty] = nums(2);
        leading = -ty;
        moveLine(tx, ty);
        break;
      }
      case "Tm":
        tlm = nums(6);
        tm = tlm.slice();
        break;
      case "T*":
        moveLine(0, -leading);
        break;
      case "Tj": {
        const s = stack[stack.length - 1];
        if (s instanceof PdfString) {
          const d = decodeText(s.bytes, font);
          show(d.text, d.width);
        }
        break;
      }
      case "'":
      case '"': {
        moveLine(0, -leading);
        const s = stack[stack.length - 1];
        if (s instanceof PdfString) {
          const d = decodeText(s.bytes, font);
          show(d.text, d.width);
        }
        break;
      }
      case "TJ": {
        const arr = stack[stack.length - 1];
        if (Array.isArray(arr)) {
          let text = "";
          let width = 0;
          for (const item of arr) {
            if (item instanceof PdfString) {
              const d = decodeText(item.bytes, font);
              text += d.text;
              width += d.width;
            } else if (typeof item === "number") {
              width -= item;
              if (item < -180 && !text.endsWith(" ")) text += " ";
            }
          }
          show(text, width);
        }
        break;
      }
      case "BI": {
        // Inline image: skip its binary data up to "EI".
        const b = lx.b;
        let i = lx.pos;
        while (i < b.length && !(b[i] === 0x49 && b[i + 1] === 0x44 && WS.has(b[i + 2]))) i++;
        i += 3;
        while (i < b.length && !(WS.has(b[i - 1]) && b[i] === 0x45 && b[i + 1] === 0x49 && (i + 2 >= b.length || WS.has(b[i + 2])))) i++;
        lx.pos = i + 2;
        break;
      }
    }
    stack.length = 0;
  }
}

/** Puts runs into lines: same baseline (within a third of the text size), left to right. */
export function runsToLines(runs: readonly Run[]): string[] {
  const sorted = [...runs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; size: number; runs: Run[] }[] = [];
  for (const r of sorted) {
    const line = lines.find((l) => Math.abs(l.y - r.y) <= Math.max(2, Math.min(l.size, r.size) / 3));
    if (line) line.runs.push(r);
    else lines.push({ y: r.y, size: r.size, runs: [r] });
  }
  lines.sort((a, b) => b.y - a.y);
  return lines
    .map((l) => {
      const rs = l.runs.sort((a, b) => a.x - b.x);
      let out = "";
      let end = -Infinity;
      for (const r of rs) {
        const gap = r.x - end;
        if (out && gap > r.size * 0.2 && !/\s$/.test(out) && !/^\s/.test(r.text)) out += gap > r.size * 2 ? "   " : " ";
        out += r.text;
        end = Math.max(end, r.x + r.width);
      }
      return out.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").replace(/[ \t]+$/g, "");
    })
    .filter((s) => s.trim() !== "");
}

/** The text of every page, as lines. Empty when the PDF has no readable text (a scan). */
export function pdfText(bytes: Uint8Array): { pages: string[][]; encrypted: boolean } {
  const head = latin1(bytes, 0, Math.min(bytes.length, 1024));
  if (!head.includes("%PDF")) return { pages: [], encrypted: false };
  const inf = new Inflater();
  const objects = readObjects(bytes, inf);
  const encrypted = /\/Encrypt\s/.test(latin1(bytes, Math.max(0, bytes.length - 4096)));
  const get = (v: PdfValue | undefined): PdfValue | undefined => (v instanceof PdfRef ? objects.get(v.num)?.value : v);
  const streamOf = (v: PdfValue | undefined): Uint8Array | null => {
    if (!(v instanceof PdfRef)) return null;
    const o = objects.get(v.num);
    if (!o?.stream || !isDict(o.value)) return null;
    return decodeStream(o.value, o.stream, inf);
  };

  // Pages in order: from the catalog's page tree, else every Page object in file order.
  const pages: PdfDict[] = [];
  const seen = new Set<PdfDict>();
  const walk = (node: PdfValue | undefined, inherited: PdfValue | undefined, depth: number) => {
    const d = get(node);
    if (!isDict(d) || seen.has(d) || depth > 30) return;
    seen.add(d);
    const res = d.Resources ?? inherited;
    if (nameOf(d.Type) === "Page" || (!d.Kids && d.Contents)) pages.push(Object.assign({}, d, { Resources: res }) as PdfDict);
    else if (Array.isArray(get(d.Kids))) for (const k of get(d.Kids) as PdfValue[]) walk(k, res, depth + 1);
  };
  const catalog = [...objects.values()].find((o) => isDict(o.value) && nameOf(o.value.Type) === "Catalog");
  if (catalog && isDict(catalog.value)) walk(catalog.value.Pages, undefined, 0);
  if (pages.length === 0) for (const o of objects.values()) if (isDict(o.value) && nameOf(o.value.Type) === "Page") pages.push(o.value);

  const fontCache = new Map<number, Font>();
  const fontFor = (ref: PdfValue): Font | undefined => {
    const key = ref instanceof PdfRef ? ref.num : -1;
    if (key >= 0 && fontCache.has(key)) return fontCache.get(key);
    const d = get(ref);
    if (!isDict(d)) return undefined;
    let map: Map<number, string> | null = null;
    let twoByte = nameOf(d.Subtype) === "Type0";
    const cmap = streamOf(d.ToUnicode);
    if (cmap) {
      const parsed = parseCMap(cmap);
      map = parsed.map;
      twoByte = twoByte || parsed.twoByte;
    }
    const widths = new Map<number, number>();
    let defaultWidth = 500;
    if (Array.isArray(get(d.Widths)) && typeof d.FirstChar === "number") {
      (get(d.Widths) as PdfValue[]).forEach((w, i) => typeof w === "number" && widths.set((d.FirstChar as number) + i, w));
    } else if (!d.Widths && nameOf(d.Subtype) === "Type1") {
      // A standard font without widths: Helvetica-like average.
      defaultWidth = 556;
      HELVETICA.forEach((w, i) => widths.set(32 + i, w));
    }
    const desc = get(d.DescendantFonts);
    const cid = Array.isArray(desc) ? get(desc[0]) : undefined;
    if (isDict(cid)) {
      if (typeof cid.DW === "number") defaultWidth = cid.DW;
      else defaultWidth = 1000;
      const w = get(cid.W);
      if (Array.isArray(w)) {
        for (let i = 0; i < w.length; ) {
          const first = w[i], second = get(w[i + 1]);
          if (typeof first !== "number") break;
          if (Array.isArray(second)) {
            second.forEach((v, k) => typeof v === "number" && widths.set(first + k, v));
            i += 2;
          } else if (typeof second === "number" && typeof w[i + 2] === "number") {
            for (let c = first; c <= second && c - first < 65536; c++) widths.set(c, w[i + 2] as number);
            i += 3;
          } else break;
        }
      }
    }
    const font: Font = { twoByte, map, widths, defaultWidth };
    if (key >= 0) fontCache.set(key, font);
    return font;
  };

  const out: string[][] = [];
  for (const page of pages) {
    const res = get(page.Resources);
    const fonts = new Map<string, Font>();
    const fontDict = isDict(res) ? get(res.Font) : undefined;
    if (isDict(fontDict)) for (const [name, ref] of Object.entries(fontDict)) {
      const f = fontFor(ref);
      if (f) fonts.set(name, f);
    }
    const contents = page.Contents;
    const refs = Array.isArray(get(contents)) && !(contents instanceof PdfRef && objects.get(contents.num)?.stream) ? (get(contents) as PdfValue[]) : [contents];
    const parts: Uint8Array[] = [];
    for (const r of refs) {
      const s = streamOf(r);
      if (s) parts.push(s);
    }
    const total = parts.reduce((n, p) => n + p.length + 1, 0);
    const all = new Uint8Array(total);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
      all[at++] = 0x0a;
    }
    const runs: Run[] = [];
    runContent(all, fonts, runs);
    out.push(runsToLines(runs));
  }
  return { pages: out, encrypted };
}
