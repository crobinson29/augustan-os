import { deflateSync } from "node:zlib";

/**
 * Builds small made-up PDFs for tests: objects as text, streams optionally Flate-compressed, and
 * optionally packed into an object stream (as newer PDF writers do).
 */
export type TestObject = string | { dict: string; stream: string | Uint8Array; compress?: boolean };

export function makePdf(objects: Record<number, TestObject>, options: { objectStream?: number[] } = {}): Uint8Array {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const packed = new Set(options.objectStream ?? []);
  const write = (num: number, o: TestObject) => {
    if (typeof o === "string") {
      parts.push(Buffer.from(`${num} 0 obj\n${o}\nendobj\n`, "latin1"));
      return;
    }
    let data = typeof o.stream === "string" ? Buffer.from(o.stream, "latin1") : Buffer.from(o.stream);
    let dict = o.dict.replace(/>>\s*$/, "");
    if (o.compress) {
      data = deflateSync(data);
      dict += " /Filter /FlateDecode";
    }
    parts.push(Buffer.from(`${num} 0 obj\n${dict} /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream\nendobj\n", "latin1"));
  };
  let next = Math.max(...Object.keys(objects).map(Number)) + 1;
  if (packed.size) {
    let header = "";
    let body = "";
    for (const n of packed) {
      header += `${n} ${body.length} `;
      body += `${objects[n] as string}\n`;
    }
    write(next++, { dict: `<< /Type /ObjStm /N ${packed.size} /First ${header.length} >>`, stream: header + body, compress: true });
  }
  for (const [n, o] of Object.entries(objects)) if (!packed.has(Number(n))) write(Number(n), o);
  parts.push(Buffer.from("trailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1"));
  return new Uint8Array(Buffer.concat(parts));
}

/** A one-page PDF with the given content stream and fonts F1 (Helvetica) and, if given, F2. */
export function onePage(content: string, opts: { compress?: boolean; f2?: number; extra?: Record<number, TestObject>; objectStream?: number[] } = {}): Uint8Array {
  const fonts = `/F1 4 0 R${opts.f2 ? ` /F2 ${opts.f2} 0 R` : ""}`;
  return makePdf(
    {
      1: "<< /Type /Catalog /Pages 2 0 R >>",
      2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << ${fonts} >> >> /Contents 5 0 R >>`,
      4: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      5: { dict: "<< >>", stream: content, compress: opts.compress },
      ...opts.extra,
    },
    { objectStream: opts.objectStream },
  );
}
