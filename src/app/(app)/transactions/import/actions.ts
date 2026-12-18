"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import {
  matchLocation,
  parseBankCsv,
  parseToastCsv,
  toastAccounts,
  toastLines,
  type BankRow,
  type ToastRow,
} from "@/modules/finance/imports";
import { moneyInLines, moneyOutLines, parseEntryDate } from "@/modules/finance/journal";
import { PostingError, postEntry } from "@/modules/finance/post-entry";

/** Uploads bigger than this are refused (about 10,000 bank lines). */
const MAX_FILE_BYTES = 900_000;

export type PreviewBankRow = {
  date: string;
  description: string;
  /** Cents as text (big numbers can't travel to the browser otherwise). */
  amount: string;
  suggestedAccountId: string;
  alreadyImported: boolean;
};

export type PreviewToastRow = {
  date: string;
  locationName: string;
  netSales: string;
  tax: string;
  tips: string;
  card: string;
  cash: string;
  giftRedeemed: string;
  alreadyImported: boolean;
};

export type ImportState = {
  error?: string;
  problems?: string[];
  /** The file's text, sent back with the confirm step so the server reads it again. */
  csv?: string;
  fileName?: string;
  bankRows?: PreviewBankRow[];
  toastRows?: PreviewToastRow[];
  done?: string;
};

type Ctx = Awaited<ReturnType<typeof requireRole>>;

async function loadEntity(ctx: Ctx, form: FormData) {
  return db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id },
    include: {
      accounts: { where: { archivedAt: null }, select: { id: true, code: true, type: true } },
      locations: { where: { archivedAt: null }, select: { id: true, name: true, code: true } },
    },
  });
}
type LoadedEntity = NonNullable<Awaited<ReturnType<typeof loadEntity>>>;

async function readFile(form: FormData): Promise<{ csv: string; fileName: string } | { error: string }> {
  const csvField = form.get("csv");
  if (typeof csvField === "string" && csvField) {
    return { csv: csvField, fileName: String(form.get("fileName") ?? "file") };
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  if (file.size > MAX_FILE_BYTES) return { error: "That file is too big. Split it into smaller files." };
  if (!/\.(csv|txt)$/i.test(file.name)) return { error: "The file must be a .csv file." };
  return { csv: await file.text(), fileName: file.name };
}

// ─── Bank statements ────────────────────────────────────────────────────────

function bankSetup(entity: LoadedEntity, form: FormData) {
  const bankAccount = entity.accounts.find(
    (a) => a.id === String(form.get("bankAccountId") ?? "") && (a.type === "ASSET" || a.type === "LIABILITY"),
  );
  const locationId = String(form.get("locationId") ?? "");
  const location = entity.locations.find((l) => l.id === locationId) ?? null;
  return { bankAccount, location };
}

const bankRef = (bankAccountId: string, row: BankRow) => `${bankAccountId}:${row.ref}`;

async function existingRefs(entityId: string, refs: string[]): Promise<Set<string>> {
  const found = await db.journalEntry.findMany({
    where: { entityId, externalRef: { in: refs } },
    select: { externalRef: true },
  });
  return new Set(found.map((e) => e.externalRef!));
}

/** Step 1: read the bank file and show each line with a suggested category. */
export async function previewBankImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const { bankAccount } = bankSetup(entity, form);
  if (!bankAccount) return { error: "Choose which account this statement is for." };
  const file = await readFile(form);
  if ("error" in file) return { error: file.error };

  const parsed = parseBankCsv(file.csv, entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  if (parsed.rows.length === 0) return { error: "No lines could be read.", problems: parsed.problems };

  const done = await existingRefs(entity.id, parsed.rows.map((r) => bankRef(bankAccount.id, r)));
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  return {
    csv: file.csv,
    fileName: file.fileName,
    problems: parsed.problems,
    bankRows: parsed.rows.map((r) => ({
      date: r.date,
      description: r.description,
      amount: r.amount.toString(),
      suggestedAccountId: (r.suggestedCode && byCode.get(r.suggestedCode)) || "",
      alreadyImported: done.has(bankRef(bankAccount.id, r)),
    })),
  };
}

/** Step 2: record every line that has a category chosen. */
export async function commitBankImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const { bankAccount, location } = bankSetup(entity, form);
  if (!bankAccount) return { error: "Choose which account this statement is for." };
  const file = await readFile(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseBankCsv(file.csv, entity.currency);
  if ("error" in parsed) return { error: parsed.error };

  const accountIds = new Set(entity.accounts.map((a) => a.id));
  const done = await existingRefs(entity.id, parsed.rows.map((r) => bankRef(bankAccount.id, r)));
  let imported = 0;
  let skipped = 0;
  let duplicates = 0;
  try {
    await db.$transaction(
      async (tx) => {
        for (const [i, row] of parsed.rows.entries()) {
          const categoryId = String(form.get(`account_${i}`) ?? "");
          const ref = bankRef(bankAccount.id, row);
          if (done.has(ref)) {
            duplicates++;
            continue;
          }
          if (!categoryId) {
            skipped++;
            continue;
          }
          if (!accountIds.has(categoryId) || categoryId === bankAccount.id) {
            throw new PostingError(`Row ${row.line}: choose a different category.`);
          }
          const amount = row.amount > 0n ? row.amount : -row.amount;
          const base = { amount, locationId: location?.id ?? null };
          const lines =
            row.amount > 0n
              ? moneyInLines({ ...base, depositAccountId: bankAccount.id, categoryAccountId: categoryId })
              : moneyOutLines({ ...base, paidFromAccountId: bankAccount.id, categoryAccountId: categoryId });
          await postEntry(tx, {
            organizationId: ctx.organization.id,
            entityId: entity.id,
            date: parseEntryDate(row.date)!,
            memo: row.description,
            kind: row.amount > 0n ? "MONEY_IN" : "MONEY_OUT",
            source: "BANK_IMPORT",
            lines,
            actorId: ctx.user.id,
            externalRef: ref,
          });
          imported++;
        }
      },
      { timeout: 120_000 },
    );
  } catch (error) {
    if (error instanceof PostingError) return { error: `Nothing was imported. ${error.message}` };
    throw error;
  }
  refresh();
  return { done: summary(imported, skipped, duplicates, "line") };
}

function summary(imported: number, skipped: number, duplicates: number, noun: string): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [`Imported ${plural(imported, noun)}.`];
  if (skipped) parts.push(`${plural(skipped, noun)} left out (no category chosen).`);
  if (duplicates) parts.push(`${plural(duplicates, noun)} were already imported, so they were skipped.`);
  return parts.join(" ");
}

// ─── Toast daily sales ──────────────────────────────────────────────────────

type ResolvedToastRow = ToastRow & { location: LoadedEntity["locations"][number]; ref: string };

function resolveToast(entity: LoadedEntity, form: FormData, csv: string) {
  const parsed = parseToastCsv(csv, entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  const missing = Object.values(toastAccounts).filter((code) => !entity.accounts.some((a) => a.code === code));
  if (missing.length > 0) {
    return {
      error: `Toast imports use accounts ${Object.values(toastAccounts).join(", ")} from the food & beverage chart. Missing: ${missing.join(", ")}.`,
    };
  }
  const fallback = entity.locations.find((l) => l.id === String(form.get("locationId") ?? ""));
  const rows: ResolvedToastRow[] = [];
  const problems = [...parsed.problems];
  for (const row of parsed.rows) {
    const location = row.locationName ? matchLocation(row.locationName, entity.locations) : fallback;
    if (!location) {
      problems.push(
        row.locationName
          ? `Row ${row.line}: no shop called "${row.locationName}".`
          : `Row ${row.line}: choose which shop this file is for.`,
      );
      continue;
    }
    rows.push({ ...row, location, ref: `toast:${location.id}:${row.date}` });
  }
  return { rows, problems };
}

/** Step 1: read the Toast file and show each day's totals. */
export async function previewToastImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readFile(form);
  if ("error" in file) return { error: file.error };
  const result = resolveToast(entity, form, file.csv);
  if ("error" in result) return { error: result.error };
  if (result.rows.length === 0) return { error: "No days could be read.", problems: result.problems };

  const done = await existingRefs(entity.id, result.rows.map((r) => r.ref));
  return {
    csv: file.csv,
    fileName: file.fileName,
    problems: result.problems,
    toastRows: result.rows.map((r) => ({
      date: r.date,
      locationName: r.location.name,
      netSales: r.netSales.toString(),
      tax: r.tax.toString(),
      tips: r.tips.toString(),
      card: r.card.toString(),
      cash: r.cash.toString(),
      giftRedeemed: r.giftRedeemed.toString(),
      alreadyImported: done.has(r.ref),
    })),
  };
}

/** Step 2: record one entry per shop per day. */
export async function commitToastImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readFile(form);
  if ("error" in file) return { error: file.error };
  const result = resolveToast(entity, form, file.csv);
  if ("error" in result) return { error: result.error };

  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  const done = await existingRefs(entity.id, result.rows.map((r) => r.ref));
  let imported = 0;
  let duplicates = 0;
  try {
    await db.$transaction(
      async (tx) => {
        for (const row of result.rows) {
          if (done.has(row.ref)) {
            duplicates++;
            continue;
          }
          await postEntry(tx, {
            organizationId: ctx.organization.id,
            entityId: entity.id,
            date: parseEntryDate(row.date)!,
            memo: `Toast sales, ${row.location.name}`,
            kind: "MONEY_IN",
            source: "POS_IMPORT",
            lines: toastLines(row).map((l) => ({
              accountId: byCode.get(l.code)!,
              locationId: row.location.id,
              debit: l.debit,
              credit: l.credit,
            })),
            actorId: ctx.user.id,
            externalRef: row.ref,
          });
          imported++;
        }
      },
      { timeout: 120_000 },
    );
  } catch (error) {
    if (error instanceof PostingError) return { error: `Nothing was imported. ${error.message}` };
    throw error;
  }
  refresh();
  return { done: summary(imported, 0, duplicates, "day") };
}
