"use server";

import { parseCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { PostingError } from "@/modules/finance/post-entry";
import { billFields, readBillFile, type BillMapping } from "@/modules/operations/bills";
import { importBills, planImport } from "@/modules/operations/bill-import-data";

const MAX_BYTES = 2_000_000;

export type BillImportRow = { vendor: string; isNew: boolean; reference: string; date: string; dueDate: string; lines: number; total: string; skip: string | null };
export type BillImportState = {
  error?: string;
  done?: string;
  csv?: string;
  fileName?: string;
  headers?: string[];
  mapping?: BillMapping;
  rows?: BillImportRow[];
  problems?: string[];
};

function readMapping(form: FormData): BillMapping | undefined {
  if (!billFields.some((f) => form.has(`map_${f.key}`))) return undefined;
  const m = {} as BillMapping;
  for (const f of billFields) {
    const n = Number(form.get(`map_${f.key}`) ?? -1);
    m[f.key] = Number.isInteger(n) && n >= -1 && n < 500 ? n : -1;
  }
  return m;
}

/** Reads a bill file and shows what would happen ("preview"), or saves the bills as drafts ("import"). */
export async function billImportAction(_prev: BillImportState, form: FormData): Promise<BillImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id, archivedAt: null },
    select: { id: true, currency: true },
  });
  if (!entity) return { error: "Company not found." };
  let csv = String(form.get("csv") ?? "");
  let fileName = String(form.get("fileName") ?? "");
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES) return { error: "That file is too big (2 MB at most)." };
    csv = await file.text();
    fileName = file.name;
  }
  if (!csv) return { error: "Choose a CSV file." };
  if (csv.length > MAX_BYTES) return { error: "That file is too big (2 MB at most)." };
  const read = readBillFile(csv, entity.currency, readMapping(form));
  if ("error" in read) {
    const headers = parseCsv(csv.replace(/^\uFEFF/, ""))[0] ?? [];
    return { error: read.error, csv, fileName, headers, mapping: readMapping(form) };
  }
  const plan = await planImport(ctx.organization.id, entity.id, read.bills);
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const base = { csv, fileName, headers: read.headers, mapping: read.mapping, problems: read.problems };
  const rows: BillImportRow[] = plan.map((b) => ({
    vendor: b.vendor,
    isNew: b.contactId === null,
    reference: b.reference,
    date: b.date,
    dueDate: b.dueDate,
    lines: b.lines.length,
    total: fmt(b.total),
    skip: b.skip,
  }));
  if (form.get("intent") !== "import") return { ...base, rows };
  if (!plan.some((b) => b.skip === null)) return { ...base, rows, error: "Nothing to import: every bill is skipped." };
  try {
    const r = await importBills(ctx.organization.id, entity.id, ctx.user.id, plan);
    return {
      done: `Imported ${r.drafts} bill${r.drafts === 1 ? "" : "s"} as drafts${r.vendors ? `, and added ${r.vendors} new vendor${r.vendors === 1 ? "" : "s"}` : ""}. Check them under Bills → Drafts, then record them.`,
    };
  } catch (e) {
    if (e instanceof PostingError) return { ...base, rows, error: e.message };
    throw e;
  }
}
