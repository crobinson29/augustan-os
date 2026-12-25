/**
 * A small PDF writer for simple documents such as invoices: text in Helvetica (regular
 * and bold), lines and boxes, on US Letter pages. Written here instead of adding a
 * package, because invoices only need this much.
 *
 * Coordinates are in points (72 per inch) from the TOP-left corner of the page, like a
 * web page; the writer turns them into PDF's bottom-left system.
 */

export const PAGE_WIDTH = 612; // 8.5 in
export const PAGE_HEIGHT = 792; // 11 in

export type FontName = "regular" | "bold";

type Op =
  | { t: "text"; x: number; y: number; text: string; size: number; font: FontName; gray: number }
  | { t: "line"; x1: number; y1: number; x2: number; y2: number; width: number; gray: number }
  | { t: "rect"; x: number; y: number; w: number; h: number; gray: number };

// Widths of Helvetica's characters 32–126, in thousandths of the font size (from Adobe's
// standard font metrics). Used to right-align and fit text.
export const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];
const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611,
  556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
  280, 389, 584,
];

// Characters outside plain ASCII that the standard PDF fonts can show (WinAnsi encoding).
const WIN_ANSI: Record<string, number> = {
  "€": 0x80, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "™": 0x99,
  "→": 0x3e, "×": 0xd7,
};

/** Turns text into WinAnsi bytes; anything the font can't show becomes "?". */
function encode(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code >= 32 && code <= 126) bytes.push(code);
    else if (WIN_ANSI[ch] !== undefined) bytes.push(WIN_ANSI[ch]);
    else if (code >= 160 && code <= 255) bytes.push(code);
    else if (ch === "\t" || ch === "\n" || ch === "\r") bytes.push(32);
    else bytes.push(63);
  }
  return bytes;
}

/** Width of text in points. */
export function textWidth(text: string, size: number, font: FontName = "regular"): number {
  const table = font === "bold" ? HELVETICA_BOLD : HELVETICA;
  let units = 0;
  for (const b of encode(text)) units += b >= 32 && b <= 126 ? table[b - 32] : 556;
  return (units * size) / 1000;
}

/** Shortens text with "…" so it fits in `maxWidth` points. */
export function fitText(text: string, maxWidth: number, size: number, font: FontName = "regular"): string {
  if (textWidth(text, size, font) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 0 && textWidth(`${cut}…`, size, font) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Splits text into lines no wider than `maxWidth` (breaking at spaces; very long words are cut). */
export function wrapText(text: string, maxWidth: number, size: number, font: FontName = "regular"): string[] {
  const out: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, font) <= maxWidth) line = next;
      else {
        if (line) out.push(line);
        line = textWidth(word, size, font) <= maxWidth ? word : fitText(word, maxWidth, size, font);
      }
    }
    out.push(line);
  }
  return out;
}

export class PdfDocument {
  private pages: Op[][] = [[]];

  private get ops(): Op[] {
    return this.pages[this.pages.length - 1];
  }

  addPage(): void {
    this.pages.push([]);
  }

  get pageCount(): number {
    return this.pages.length;
  }

  /** Text whose left edge is at x, with its baseline at y. align "right" puts its right edge at x. */
  text(
    x: number,
    y: number,
    text: string,
    options: { size?: number; font?: FontName; align?: "left" | "right"; gray?: number } = {},
  ): void {
    const size = options.size ?? 10;
    const font = options.font ?? "regular";
    const left = options.align === "right" ? x - textWidth(text, size, font) : x;
    this.ops.push({ t: "text", x: left, y, text, size, font, gray: options.gray ?? 0 });
  }

  line(x1: number, y1: number, x2: number, y2: number, options: { width?: number; gray?: number } = {}): void {
    this.ops.push({ t: "line", x1, y1, x2, y2, width: options.width ?? 0.5, gray: options.gray ?? 0.75 });
  }

  /** A filled rectangle (gray 0 = black, 1 = white). */
  rect(x: number, y: number, w: number, h: number, gray: number): void {
    this.ops.push({ t: "rect", x, y, w, h, gray });
  }

  /** The finished file. */
  toBytes(meta: { title: string }): Uint8Array {
    const chunks: number[][] = [];
    const offsets: number[] = [];
    let length = 0;
    const write = (bytes: number[]) => {
      chunks.push(bytes);
      length += bytes.length;
    };
    const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
    const object = (n: number, body: number[]) => {
      offsets[n] = length;
      write(ascii(`${n} 0 obj\n`));
      write(body);
      write(ascii("\nendobj\n"));
    };

    const pageCount = this.pages.length;
    // Objects: 1 catalog, 2 page list, 3 regular font, 4 bold font, 5 info, then a page
    // and its content for each page.
    const pageObj = (i: number) => 6 + i * 2;
    write(ascii("%PDF-1.4\n"));
    write([37, 226, 227, 207, 211, 10]); // marks the file as binary
    object(1, ascii("<< /Type /Catalog /Pages 2 0 R >>"));
    object(
      2,
      ascii(`<< /Type /Pages /Count ${pageCount} /Kids [${this.pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] >>`),
    );
    object(3, ascii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"));
    object(4, ascii("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"));
    object(5, [...ascii("<< /Producer (Augustan OS) /Title "), ...pdfString(meta.title), ...ascii(" >>")]);
    this.pages.forEach((ops, i) => {
      const content = pageContent(ops);
      object(
        pageObj(i),
        ascii(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
            `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`,
        ),
      );
      object(pageObj(i) + 1, [...ascii(`<< /Length ${content.length} >>\nstream\n`), ...content, ...ascii("\nendstream")]);
    });

    const count = 6 + pageCount * 2;
    const xref = length;
    write(ascii(`xref\n0 ${count}\n0000000000 65535 f \n`));
    for (let n = 1; n < count; n++) write(ascii(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`));
    write(ascii(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`));

    const out = new Uint8Array(length);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

/** A PDF text string: (…) with ( ) and \ escaped. */
function pdfString(text: string): number[] {
  const out = [40];
  for (const b of encode(text)) {
    if (b === 40 || b === 41 || b === 92) out.push(92);
    out.push(b);
  }
  out.push(41);
  return out;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();

function pageContent(ops: Op[]): number[] {
  const out: number[] = [];
  const add = (s: string) => {
    for (const c of s) out.push(c.charCodeAt(0));
  };
  for (const op of ops) {
    if (op.t === "text") {
      add(`BT ${n(op.gray)} g /${op.font === "bold" ? "F2" : "F1"} ${n(op.size)} Tf ${n(op.x)} ${n(PAGE_HEIGHT - op.y)} Td `);
      out.push(...pdfString(op.text));
      add(" Tj ET\n");
    } else if (op.t === "line") {
      add(`${n(op.gray)} G ${n(op.width)} w ${n(op.x1)} ${n(PAGE_HEIGHT - op.y1)} m ${n(op.x2)} ${n(PAGE_HEIGHT - op.y2)} l S\n`);
    } else {
      add(`${n(op.gray)} g ${n(op.x)} ${n(PAGE_HEIGHT - op.y - op.h)} ${n(op.w)} ${n(op.h)} re f\n`);
    }
  }
  return out;
}
