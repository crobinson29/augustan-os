"use server";

import { refresh } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { readXlsx, XlsxError } from "@/lib/xlsx";
import { typeOfGroup } from "@/modules/finance/accounts";
import {
  monthLabel,
  parseToastSummary,
  toastMonthAccounts,
  toastMonthCodes,
  toastMonthLines,
  type ToastMonth,
} from "@/modules/finance/toast-summary";
import {
  matchLocation,
  parseBankFile,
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

export type PreviewToastMonth = {
  fileName: string;
  /** "July 2026". */
  label: string;
  locationName: string;
  // Cents as text.
  grossSales: string;
  discounts: string;
  netSales: string;
  tax: string;
  tips: string;
  giftCardsSold: string;
  card: string;
  cash: string;
  giftCardsRedeemed: string;
  otherPayments: string;
  overShort: string;
  /** new; already imported; or that shop's daily sales for the month are already in. */
  status: "new" | "imported" | "daily";
};

export type ImportState = {
  error?: string;
  problems?: string[];
  /** The file's text, sent back with the confirm step so the server reads it again. */
  csv?: string;
  fileName?: string;
  bankRows?: PreviewBankRow[];
  toastRows?: PreviewToastRow[];
  monthRows?: PreviewToastMonth[];
  done?: string;
  /** From an OFX file: the bank's balance and the books' balance on the same day (cents as text). */
  balanceCheck?: { date: string; bank: string; books: string };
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

async function readFile(form: FormData, bankFile = false): Promise<{ csv: string; fileName: string } | { error: string }> {
  const csvField = form.get("csv");
  if (typeof csvField === "string" && csvField) {
    return { csv: csvField, fileName: String(form.get("fileName") ?? "file") };
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  if (file.size > MAX_FILE_BYTES) return { error: "That file is too big. Split it into smaller files." };
  if (bankFile) {
    if (!/\.(csv|txt|ofx|qfx|qbo)$/i.test(file.name)) return { error: "The file must be a .csv, .ofx or .qfx file." };
  } else if (!/\.(csv|txt)$/i.test(file.name)) {
    return { error: "The file must be a .csv file." };
  }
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
  const file = await readFile(form, true);
  if ("error" in file) return { error: file.error };

  const parsed = parseBankFile(file.csv, entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  if (parsed.rows.length === 0) return { error: "No lines could be read.", problems: parsed.problems };

  const done = await existingRefs(entity.id, parsed.rows.map((r) => bankRef(bankAccount.id, r)));
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  let balanceCheck: ImportState["balanceCheck"];
  if (parsed.balance) {
    const end = new Date(parseEntryDate(parsed.balance.date)!.getTime() + 86_400_000);
    const sum = await db.journalLine.aggregate({
      where: { accountId: bankAccount.id, entry: { date: { lt: end } } },
      _sum: { debit: true, credit: true },
    });
    // Debits minus credits: a card statement shows what is owed as a negative, like this.
    const books = (sum._sum.debit ?? 0n) - (sum._sum.credit ?? 0n);
    balanceCheck = { date: parsed.balance.date, bank: parsed.balance.amount.toString(), books: books.toString() };
  }
  return {
    balanceCheck,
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
  const file = await readFile(form, true);
  if ("error" in file) return { error: file.error };
  const parsed = parseBankFile(file.csv, entity.currency);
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

  const done = await existingRefs(entity.id, [
    ...result.rows.map((r) => r.ref),
    ...result.rows.map((r) => monthRef(r.location.id, r.date.slice(0, 7))),
  ]);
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
      // A day is also "already in" when the shop's whole month came from a monthly summary.
      alreadyImported: done.has(r.ref) || done.has(monthRef(r.location.id, r.date.slice(0, 7))),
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
  const done = await existingRefs(entity.id, [
    ...result.rows.map((r) => r.ref),
    ...result.rows.map((r) => monthRef(r.location.id, r.date.slice(0, 7))),
  ]);
  let imported = 0;
  let duplicates = 0;
  try {
    await db.$transaction(
      async (tx) => {
        for (const row of result.rows) {
          if (done.has(row.ref) || done.has(monthRef(row.location.id, row.date.slice(0, 7)))) {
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

// ─── Toast monthly sales summaries ──────────────────────────────────────────

/** Most Sales Summary files are about 30 KB; these limits leave plenty of room. */
const MAX_XLSX_BYTES = 1_000_000;
const MAX_XLSX_FILES = 60;
const MAX_XLSX_TOTAL = 3_500_000;

/** The fingerprint of one shop's month, so it's never recorded twice. */
const monthRef = (locationId: string, month: string) => `toast-month:${locationId}:${month}`;

type ResolvedMonth = {
  fileName: string;
  month: ToastMonth;
  location: LoadedEntity["locations"][number];
  ref: string;
};

async function readXlsxFiles(form: FormData): Promise<{ name: string; bytes: Uint8Array }[] | { error: string }> {
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) return { error: "Choose one or more Toast Sales Summary files (.xlsx)." };
  if (files.length > MAX_XLSX_FILES) return { error: `Choose at most ${MAX_XLSX_FILES} files at a time.` };
  const notExcel = files.find((f) => !/\.xlsx$/i.test(f.name));
  if (notExcel) return { error: `${notExcel.name} isn't an Excel (.xlsx) file.` };
  const tooBig = files.find((f) => f.size > MAX_XLSX_BYTES);
  if (tooBig) return { error: `${tooBig.name} is too big to be a Sales Summary.` };
  if (files.reduce((t, f) => t + f.size, 0) > MAX_XLSX_TOTAL) {
    return { error: "Those files are too big to import together. Choose fewer at a time." };
  }
  return Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
}

/** Reads every file, matches each to a shop, and lists what can't be imported and why. */
function resolveMonths(entity: LoadedEntity, form: FormData, files: { name: string; bytes: Uint8Array }[]) {
  const needed = Object.values(toastMonthAccounts).filter((c) => c !== toastMonthAccounts.overShort);
  const missing = needed.filter((code) => !entity.accounts.some((a) => a.code === code));
  if (missing.length > 0) {
    return {
      error: `Toast imports use accounts ${needed.join(", ")} from the food & beverage chart. Missing: ${missing.join(", ")}.`,
    };
  }
  const chosen = entity.locations.find((l) => l.id === String(form.get("locationId") ?? ""));
  const rows: ResolvedMonth[] = [];
  const problems: string[] = [];
  for (const file of files) {
    let parsed;
    try {
      parsed = parseToastSummary(readXlsx(file.bytes), file.name, entity.currency);
    } catch (error) {
      problems.push(`${file.name}: ${error instanceof XlsxError ? error.message : "the file can't be read."}`);
      continue;
    }
    if ("error" in parsed) {
      problems.push(`${file.name}: ${parsed.error}`);
      continue;
    }
    const m = parsed.month;
    const location =
      chosen ?? matchLocation(m.locationName ?? file.name.replace(/\.xlsx$/i, ""), entity.locations);
    if (!location) {
      problems.push(
        m.locationName
          ? `${file.name}: no shop matches "${m.locationName}". Choose the shop above, or rename the shop in Settings.`
          : `${file.name}: the report doesn't name its shop. Choose the shop above.`,
      );
      continue;
    }
    const ref = monthRef(location.id, m.month);
    if (rows.some((r) => r.ref === ref)) {
      problems.push(`${file.name}: another file is also ${location.name}, ${monthLabel(m.month)}.`);
      continue;
    }
    rows.push({ fileName: file.name, month: m, location, ref });
  }
  rows.sort((a, b) => a.month.month.localeCompare(b.month.month) || a.location.name.localeCompare(b.location.name));
  return { rows, problems };
}

/** For each row: already imported, or that shop's daily sales for the month are already in. */
async function monthStatus(entityId: string, rows: ResolvedMonth[]) {
  if (rows.length === 0) return { done: new Set<string>(), daily: new Set<string>() };
  const done = await existingRefs(entityId, rows.map((r) => r.ref));
  const dailyEntries = await db.journalEntry.findMany({
    where: {
      entityId,
      OR: rows.map((r) => ({ externalRef: { startsWith: `toast:${r.location.id}:${r.month.month}-` } })),
    },
    select: { externalRef: true },
  });
  // "toast:<shop>:2026-07-14" → the month's ref, "toast-month:<shop>:2026-07".
  const daily = new Set(
    dailyEntries.map((e) => {
      const [, shop, date] = e.externalRef!.split(":");
      return monthRef(shop, date.slice(0, 7));
    }),
  );
  return { done, daily };
}

/** Step 1: read every file and show one row per shop and month. Nothing is recorded. */
export async function previewToastMonthImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const files = await readXlsxFiles(form);
  if ("error" in files) return { error: files.error };
  const result = resolveMonths(entity, form, files);
  if ("error" in result) return { error: result.error };
  if (result.rows.length === 0) return { error: "None of the files could be imported.", problems: result.problems };

  const { done, daily } = await monthStatus(entity.id, result.rows);
  return {
    problems: result.problems,
    monthRows: result.rows.map(({ fileName, month: m, location, ref }) => ({
      fileName,
      label: monthLabel(m.month),
      locationName: location.name,
      grossSales: m.grossSales.toString(),
      discounts: m.discounts.toString(),
      netSales: m.netSales.toString(),
      tax: m.tax.toString(),
      tips: m.tips.toString(),
      giftCardsSold: m.giftCardsSold.toString(),
      card: m.card.toString(),
      cash: m.cash.toString(),
      giftCardsRedeemed: m.giftCardsRedeemed.toString(),
      otherPayments: m.otherPayments.toString(),
      overShort: m.overShort.toString(),
      status: done.has(ref) ? "imported" : daily.has(ref) ? "daily" : "new",
    })),
  };
}

/** Step 2: read the same files again and record one entry per shop and month. */
export async function commitToastMonthImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const files = await readXlsxFiles(form);
  if ("error" in files) return { error: files.error };
  const result = resolveMonths(entity, form, files);
  if ("error" in result) return { error: result.error };

  const { done, daily } = await monthStatus(entity.id, result.rows);
  const fresh = result.rows.filter((r) => !done.has(r.ref) && !daily.has(r.ref));
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  const needsOverShort = fresh.some((r) => toastMonthCodes(r.month).includes(toastMonthAccounts.overShort));
  const overShortMissing = needsOverShort && !byCode.has(toastMonthAccounts.overShort);
  if (overShortMissing && !hasRole(ctx.role, "ADMIN")) {
    return {
      error:
        `Some months have a few cents of over/short, which go to account ${toastMonthAccounts.overShort} ` +
        "Cash over/short. Ask an admin or owner to add it in Chart of accounts, or to do this import.",
    };
  }

  let imported = 0;
  try {
    await db.$transaction(
      async (tx) => {
        if (overShortMissing) {
          // Companies set up before this account was in the chart get it now, with an audit entry.
          const group = "OPERATING_EXPENSE" as const;
          const account = await tx.ledgerAccount.create({
            data: {
              entityId: entity.id,
              code: toastMonthAccounts.overShort,
              name: "Cash over/short",
              group,
              type: typeOfGroup(group),
              description: 'Small differences between what customers paid and what they owed (Toast\'s "unpaid orders").',
            },
          });
          await recordAudit(tx, {
            organizationId: ctx.organization.id,
            actorId: ctx.user.id,
            action: "create",
            objectType: "LedgerAccount",
            objectId: account.id,
            after: JSON.parse(JSON.stringify(account)),
          });
          byCode.set(account.code, account.id);
        }
        for (const row of fresh) {
          await postEntry(tx, {
            organizationId: ctx.organization.id,
            entityId: entity.id,
            date: parseEntryDate(row.month.to)!,
            memo: `Toast sales, ${row.location.name}, ${monthLabel(row.month.month)}`,
            kind: "MONEY_IN",
            source: "POS_IMPORT",
            lines: toastMonthLines(row.month).map((l) => ({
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
  const skipped = result.rows.length - fresh.length;
  const plural = (n: number) => `${n} month${n === 1 ? "" : "s"}`;
  return {
    done:
      `Imported ${plural(imported)} of sales.` +
      (skipped ? ` ${plural(skipped)} were already in the books, so they were skipped.` : ""),
  };
}
