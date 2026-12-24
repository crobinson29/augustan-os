import "server-only";
import { parseCsv } from "@/lib/csv";
import { readXlsx, XlsxError } from "@/lib/xlsx";

// Reading QuickBooks exports (CSV or Excel) for the import steps. Not a server action file: these are helpers.

/** QuickBooks files bigger than this are refused (the whole request must stay under 4 MB). */
const MAX_QB_BYTES = 3_000_000;

/** CSV text the server reads back unchanged (unlike toCsv, nothing is altered for spreadsheets). */
function plainCsv(rows: string[][]): string {
  return rows
    .map((r) =>
      r
        .map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
        .join(","),
    )
    .join("\n");
}

/** The uploaded file (CSV or Excel), or the CSV text sent back from the preview. */
export async function readTable(
  form: FormData,
): Promise<
  { table: string[][]; csv: string; fileName: string } | { error: string }
> {
  const csvField = form.get("csv");
  if (typeof csvField === "string" && csvField) {
    return {
      table: parseCsv(csvField),
      csv: csvField,
      fileName: String(form.get("fileName") ?? "file"),
    };
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { error: "Choose the file you exported from QuickBooks." };
  if (file.size > MAX_QB_BYTES)
    return {
      error: "That file is too big (over 3 MB). Export fewer months at a time.",
    };
  let table: string[][];
  if (/\.xlsx$/i.test(file.name)) {
    try {
      const sheets = readXlsx(new Uint8Array(await file.arrayBuffer()));
      const sheet = sheets.find((s) => s.rows.length > 1) ?? sheets[0];
      table = (sheet?.rows ?? [])
        .map((r) => r.map((c) => c.trim()))
        .filter((r) => r.some((c) => c !== ""));
    } catch (e) {
      if (e instanceof XlsxError)
        return { error: `Couldn't read the Excel file: ${e.message}` };
      throw e;
    }
  } else if (/\.(csv|txt)$/i.test(file.name)) {
    table = parseCsv(await file.text());
  } else {
    return {
      error: "The file must be a .csv or .xlsx export from QuickBooks.",
    };
  }
  const csv = plainCsv(table);
  if (csv.length > 3_500_000)
    return { error: "That file is too big. Export fewer months at a time." };
  return { table, csv, fileName: file.name };
}

