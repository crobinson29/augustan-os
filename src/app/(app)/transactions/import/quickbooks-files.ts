import "server-only";
import { parseCsv } from "@/lib/csv";
import { readXlsx, XlsxError } from "@/lib/xlsx";
import { iifAccountsTable, iifContactsTable, iifContents, iifJournalTable, looksLikeIif, readIif } from "@/modules/finance/quickbooks-iif";

/** Which table an IIF file (QuickBooks Desktop) is turned into, by step. */
export type IifSection = { section: "accounts" | "journal" } | { section: "contacts"; kind: "customer" | "vendor" | null };

function fromIif(text: string, want: IifSection | undefined): { table: string[][]; problems: string[] } | { error: string } {
  const records = readIif(text);
  if (!want) return { error: "IIF files (QuickBooks Desktop) can be used in steps 1 to 3." };
  const wrong = () => ({ error: `This IIF file has ${iifContents(records)}, not ${want.section === "accounts" ? "accounts" : want.section === "journal" ? "transactions" : "customers or vendors"}: use it in the right step.` });
  if (want.section === "accounts") {
    if (!records.some((r) => r.kind === "ACCNT")) return wrong();
    return { table: iifAccountsTable(records), problems: [] };
  }
  if (want.section === "journal") {
    if (!records.some((r) => r.kind === "TRNS")) return wrong();
    return iifJournalTable(records);
  }
  const cust = records.some((r) => r.kind === "CUST");
  const vend = records.some((r) => r.kind === "VEND");
  if (!cust && !vend) return wrong();
  const kind = ("kind" in want ? want.kind : null) ?? (cust && vend ? null : cust ? "customer" : "vendor");
  if (!kind) return { error: "This IIF file has both customers and vendors: choose which to bring in under “These are”." };
  return { table: iifContactsTable(records, kind), problems: [] };
}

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
  iif?: IifSection,
): Promise<
  { table: string[][]; csv: string; fileName: string; problems?: string[] } | { error: string }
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
  let problems: string[] | undefined;
  if (/\.iif$/i.test(file.name)) {
    const text = await file.text();
    if (!looksLikeIif(text)) return { error: "That .iif file doesn't look like a QuickBooks IIF export." };
    const read = fromIif(text, iif);
    if ("error" in read) return read;
    table = read.table;
    problems = read.problems;
  } else if (/\.xlsx$/i.test(file.name)) {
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
      error: "The file must be a .csv, .xlsx or .iif export from QuickBooks.",
    };
  }
  const csv = plainCsv(table);
  if (csv.length > 3_500_000)
    return { error: "That file is too big. Export fewer months at a time." };
  return { table, csv, fileName: file.name, problems };
}

