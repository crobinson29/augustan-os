/**
 * Reads CSV (comma-separated) text, the format banks and POS systems export.
 * Handles quoted fields ("Smith, Inc."), doubled quotes inside them, Windows line
 * endings and a leading byte-order mark. Returns rows of cells; empty lines are skipped.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

/** Finds the first header matching any of the names (case and spacing ignored). */
export function findColumn(headers: readonly string[], names: readonly string[]): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9/]+/g, " ").trim();
  const wanted = names.map(norm);
  return headers.findIndex((h) => wanted.includes(norm(h)));
}
