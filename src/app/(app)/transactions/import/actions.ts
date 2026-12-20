"use server";

import { refresh } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { readXlsx, XlsxError } from "@/lib/xlsx";
import { typeOfGroup } from "@/modules/finance/accounts";
import {
  periodLabel,
  rangesOverlap,
  refDays,
  summaryRef,
  parseToastSummary,
  toastMonthAccounts,
  toastMonthCodes,
  toastMonthLines,
  type ToastMonth,
} from "@/modules/finance/toast-summary";
import type { Prisma } from "@/generated/prisma/client";
import { parseCsv } from "@/lib/csv";
import {
  MATCH_DAYS,
  matchLocation,
  parseBankFile,
  possibleMatches,
  suggestWithPayroll,
  type BankRow,
  type BookLine,
} from "@/modules/finance/imports";
import {
  detectPos,
  posAccounts,
  posDayLines,
  posFields,
  readMapping,
  readPosFile,
  type PosDay,
  type PosField,
} from "@/modules/finance/pos-import";
import { formatEntryNumber, moneyInLines, moneyOutLines, parseEntryDate } from "@/modules/finance/journal";
import { PostingError, postEntry } from "@/modules/finance/post-entry";

/** Uploads bigger than this are refused (about 10,000 bank lines). */
const MAX_FILE_BYTES = 900_000;
/** POS files can have one row per payment; the whole request must stay under 4 MB. */
const MAX_POS_BYTES = 3_000_000;

export type PreviewBankRow = {
  date: string;
  description: string;
  /** Cents as text (big numbers can't travel to the browser otherwise). */
  amount: string;
  suggestedAccountId: string;
  alreadyImported: boolean;
  /** An entry already in the books that looks like this same payment (then left out by default). */
  possibleMatch?: { entryId: string; label: string };
};

export type PreviewPosDay = {
  date: string;
  locationName: string;
  rows: number;
  // Cents as text.
  sales: string;
  tax: string;
  tips: string;
  giftCardSales: string;
  card: string;
  cash: string;
  giftRedeemed: string;
  fees: string;
  overShort: string;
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
  /** imported: this file's days are in; overlap: another Sales Summary covers some of them; daily: daily sales for some of them are in. */
  status: "new" | "imported" | "overlap" | "daily";
};

export type ImportState = {
  error?: string;
  problems?: string[];
  /** The file's text, sent back with the confirm step so the server reads it again. */
  csv?: string;
  fileName?: string;
  bankRows?: PreviewBankRow[];
  posDays?: PreviewPosDay[];
  /** The file's columns and which one each field uses (-1 = none), for the column pickers. */
  posHeaders?: string[];
  posMapping?: Record<PosField, number>;
  /** "Square", "Toast", "Clover" or null. */
  posDetected?: string | null;
  monthRows?: PreviewToastMonth[];
  done?: string;
  /** From an OFX file: the bank's balance and the books' balance on the same day (cents as text). */
  balanceCheck?: { date: string; bank: string; books: string };
};

type Ctx = Awaited<ReturnType<typeof requireRole>>;

async function loadEntity(ctx: Ctx, form: FormData) {
  return db.entity.findFirst({
    where: {
      id: String(form.get("entityId") ?? ""),
      organizationId: ctx.organization.id,
    },
    include: {
      accounts: {
        where: { archivedAt: null },
        select: { id: true, code: true, type: true },
      },
      locations: {
        where: { archivedAt: null },
        select: { id: true, name: true, code: true },
      },
    },
  });
}
type LoadedEntity = NonNullable<Awaited<ReturnType<typeof loadEntity>>>;

async function readFile(
  form: FormData,
  kind: "csv" | "bank" | "pos" = "csv",
): Promise<{ csv: string; fileName: string } | { error: string }> {
  const csvField = form.get("csv");
  if (typeof csvField === "string" && csvField) {
    return { csv: csvField, fileName: String(form.get("fileName") ?? "file") };
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  if (file.size > (kind === "pos" ? MAX_POS_BYTES : MAX_FILE_BYTES)) {
    return { error: "That file is too big. Export fewer days at a time." };
  }
  if (kind === "bank") {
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
  const file = await readFile(form, "bank");
  if ("error" in file) return { error: file.error };

  const parsed = parseBankFile(file.csv, entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  if (parsed.rows.length === 0) return { error: "No lines could be read.", problems: parsed.problems };

  const done = await existingRefs(
    entity.id,
    parsed.rows.map((r) => bankRef(bankAccount.id, r)),
  );
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  // Once pay runs are recorded, a payroll service's withdrawal pays 2300 Payroll liabilities.
  const payRunsRecorded =
    (await db.payRun.count({
      where: { entityId: entity.id, journalEntryId: { not: null } },
    })) > 0;
  let balanceCheck: ImportState["balanceCheck"];
  if (parsed.balance) {
    const end = new Date(parseEntryDate(parsed.balance.date)!.getTime() + 86_400_000);
    const sum = await db.journalLine.aggregate({
      where: { accountId: bankAccount.id, entry: { date: { lt: end } } },
      _sum: { debit: true, credit: true },
    });
    // Debits minus credits: a card statement shows what is owed as a negative, like this.
    const books = (sum._sum.debit ?? 0n) - (sum._sum.credit ?? 0n);
    balanceCheck = {
      date: parsed.balance.date,
      bank: parsed.balance.amount.toString(),
      books: books.toString(),
    };
  }
  const imported = parsed.rows.map((r) => done.has(bankRef(bankAccount.id, r)));
  const matches = possibleMatches(
    parsed.rows.map((r, i) => ({
      date: r.date,
      amount: r.amount,
      alreadyImported: imported[i],
    })),
    await bookLinesNear(
      entity.id,
      bankAccount.id,
      parsed.rows.map((r) => r.date),
    ),
  );
  return {
    balanceCheck,
    csv: file.csv,
    fileName: file.fileName,
    problems: parsed.problems,
    bankRows: parsed.rows.map((r, i) => {
      const match = matches[i];
      const suggested = ((code) => (code && byCode.get(code)) || "")(
        payRunsRecorded ? suggestWithPayroll(r.description, r.amount, true) : r.suggestedCode,
      );
      return {
        date: r.date,
        description: r.description,
        amount: r.amount.toString(),
        // A line that's probably in the books already starts on "Leave out", so it isn't recorded twice.
        suggestedAccountId: match ? "" : suggested,
        alreadyImported: imported[i],
        possibleMatch: match
          ? {
              entryId: match.entryId,
              label: `${formatEntryNumber(match.number)} on ${match.date}: ${match.memo}`,
            }
          : undefined,
      };
    }),
  };
}

/**
 * Lines already in the books on the statement's account around the file's dates, except lines
 * this account's own bank imports made (those are caught by their reference instead).
 */
async function bookLinesNear(entityId: string, accountId: string, dates: string[]): Promise<BookLine[]> {
  if (dates.length === 0) return [];
  const sorted = [...dates].sort();
  const pad = MATCH_DAYS * 86_400_000;
  const from = new Date(parseEntryDate(sorted[0])!.getTime() - pad);
  const to = new Date(parseEntryDate(sorted[sorted.length - 1])!.getTime() + pad + 86_400_000);
  const lines = await db.journalLine.findMany({
    where: {
      accountId,
      entry: {
        entityId,
        date: { gte: from, lt: to },
        OR: [{ externalRef: null }, { NOT: { externalRef: { startsWith: `${accountId}:` } } }],
        // A reversed entry (and its reversal) cancel out: neither is a payment still in the books.
        reversesId: null,
        reversedBy: { is: null },
      },
    },
    select: {
      debit: true,
      credit: true,
      entry: { select: { id: true, number: true, date: true, memo: true } },
    },
  });
  return lines.map((l) => ({
    entryId: l.entry.id,
    number: l.entry.number,
    date: l.entry.date.toISOString().slice(0, 10),
    memo: l.entry.memo,
    amount: l.debit - l.credit,
  }));
}

/** Step 2: record every line that has a category chosen. */
export async function commitBankImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const { bankAccount, location } = bankSetup(entity, form);
  if (!bankAccount) return { error: "Choose which account this statement is for." };
  const file = await readFile(form, "bank");
  if ("error" in file) return { error: file.error };
  const parsed = parseBankFile(file.csv, entity.currency);
  if ("error" in parsed) return { error: parsed.error };

  const accountIds = new Set(entity.accounts.map((a) => a.id));
  const done = await existingRefs(
    entity.id,
    parsed.rows.map((r) => bankRef(bankAccount.id, r)),
  );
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
              ? moneyInLines({
                  ...base,
                  depositAccountId: bankAccount.id,
                  categoryAccountId: categoryId,
                })
              : moneyOutLines({
                  ...base,
                  paidFromAccountId: bankAccount.id,
                  categoryAccountId: categoryId,
                });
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

// ─── POS daily sales (Toast, Square, Clover or any other) ───────────────────

type ResolvedPosDay = PosDay & {
  location: LoadedEntity["locations"][number];
  ref: string;
};

/** A shop's day from any POS file. Days from the older Toast-only import used "toast:". */
const posRef = (locationId: string, date: string) => `pos:${locationId}:${date}`;
const oldToastRef = (locationId: string, date: string) => `toast:${locationId}:${date}`;

function formMapping(form: FormData, headers: string[]) {
  const values: Partial<Record<PosField, string>> = {};
  for (const field of posFields) {
    const v = form.get(`map_${field.key}`);
    if (typeof v === "string") values[field.key] = v;
  }
  return readMapping(values, headers);
}

function resolvePos(entity: LoadedEntity, form: FormData, csv: string) {
  const headers = (parseCsv(csv)[0] ?? []).map((h) => h.trim());
  const mapping = formMapping(form, headers);
  const parsed = readPosFile(csv, entity.currency, mapping);
  if ("error" in parsed) return { error: parsed.error, headers, mapping };
  const needed: string[] = [
    posAccounts.card,
    posAccounts.cash,
    posAccounts.giftCards,
    posAccounts.sales,
    posAccounts.tax,
    posAccounts.tips,
  ];
  if (parsed.days.some((d) => d.fees > 0n)) needed.push(posAccounts.cardFees);
  const missing = needed.filter((code) => !entity.accounts.some((a) => a.code === code));
  if (missing.length > 0) {
    return {
      error: `POS imports use accounts ${needed.join(", ")} from the food & beverage chart. Missing: ${missing.join(", ")}.`,
      headers,
      mapping,
    };
  }
  const fallback = entity.locations.find((l) => l.id === String(form.get("locationId") ?? ""));
  const days: ResolvedPosDay[] = [];
  const problems = [...parsed.problems];
  const unknown = new Set<string>();
  for (const day of parsed.days) {
    const location = day.locationName ? (matchLocation(day.locationName, entity.locations) ?? fallback) : fallback;
    if (!location) {
      if (day.locationName) unknown.add(day.locationName);
      else problems.push(`${day.date}: choose which shop this file is for.`);
      continue;
    }
    days.push({ ...day, location, ref: posRef(location.id, day.date) });
  }
  for (const name of unknown)
    problems.push(`No shop called "${name}": choose a shop for the whole file, or rename the shop to match.`);
  return { days, problems, headers, mapping, detected: detectPos(headers) };
}

/** Which shop-days are already in: from this import, the older Toast daily one, or a Sales Summary (month or week). */
async function posStatus(entityId: string, days: ResolvedPosDay[]) {
  const done = await existingRefs(entityId, [
    ...days.map((d) => d.ref),
    ...days.map((d) => oldToastRef(d.location.id, d.date)),
    ...days.map((d) => `toast-month:${d.location.id}:${d.date.slice(0, 7)}`),
  ]);
  const shopMonths = [...new Set(days.map((d) => `toast-sum:${d.location.id}:${d.date.slice(0, 7)}-`))];
  const parts = shopMonths.length
    ? await db.journalEntry.findMany({
        where: {
          entityId,
          OR: shopMonths.map((prefix) => ({
            externalRef: { startsWith: prefix },
          })),
        },
        select: { externalRef: true },
      })
    : [];
  const ranges = parts.map((e) => refDays(e.externalRef!)).filter((r) => r !== null);
  return (d: ResolvedPosDay) =>
    done.has(d.ref) ||
    done.has(oldToastRef(d.location.id, d.date)) ||
    done.has(`toast-month:${d.location.id}:${d.date.slice(0, 7)}`) ||
    ranges.some((r) => r.shop === d.location.id && rangesOverlap(r, { from: d.date, to: d.date }));
}

/** Step 1: read the file (with the guessed or chosen columns) and show each shop's day. */
export async function previewPosImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readFile(form, "pos");
  if ("error" in file) return { error: file.error };
  const result = resolvePos(entity, form, file.csv);
  const columns = {
    posHeaders: result.headers,
    posMapping: result.mapping,
    posDetected: detectPos(result.headers),
  };
  // A file whose columns weren't found still comes back, so the person can choose them.
  if ("error" in result)
    return {
      error: result.error,
      csv: file.csv,
      fileName: file.fileName,
      ...columns,
      posDays: [],
    };
  if (result.days.length === 0) {
    return {
      error: "No days could be read.",
      problems: result.problems,
      csv: file.csv,
      fileName: file.fileName,
      ...columns,
      posDays: [],
    };
  }
  const isDone = await posStatus(entity.id, result.days);
  return {
    csv: file.csv,
    fileName: file.fileName,
    problems: result.problems,
    ...columns,
    posDays: result.days.map((d) => ({
      date: d.date,
      locationName: d.location.name,
      rows: d.rows,
      sales: (d.netSales + d.serviceCharges - d.refunds).toString(),
      tax: d.tax.toString(),
      tips: d.tips.toString(),
      giftCardSales: d.giftCardSales.toString(),
      card: (d.card + d.otherPayments).toString(),
      cash: d.cash.toString(),
      giftRedeemed: d.giftRedeemed.toString(),
      fees: d.fees.toString(),
      overShort: d.overShort.toString(),
      alreadyImported: isDone(d),
    })),
  };
}

/** Creates 6950 Cash over/short for a company set up before it was in the chart, with an audit entry. */
async function addOverShortAccount(tx: Prisma.TransactionClient, ctx: Ctx, entityId: string) {
  const group = "OPERATING_EXPENSE" as const;
  const account = await tx.ledgerAccount.create({
    data: {
      entityId,
      code: posAccounts.overShort,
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
  return account.id;
}

const overShortHelp =
  `Some days are a few cents off, which go to account ${posAccounts.overShort} Cash over/short. ` +
  "Ask an admin or owner to add it in Chart of accounts, or to do this import.";

/** Step 2: record one entry per shop per day. */
export async function commitPosImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readFile(form, "pos");
  if ("error" in file) return { error: file.error };
  const result = resolvePos(entity, form, file.csv);
  if ("error" in result) return { error: result.error };

  const isDone = await posStatus(entity.id, result.days);
  const fresh = result.days.filter((d) => !isDone(d));
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  const overShortMissing = fresh.some((d) => d.overShort !== 0n) && !byCode.has(posAccounts.overShort);
  if (overShortMissing && !hasRole(ctx.role, "ADMIN")) return { error: overShortHelp };
  const source = result.detected ?? "POS";

  try {
    await db.$transaction(
      async (tx) => {
        if (overShortMissing) byCode.set(posAccounts.overShort, await addOverShortAccount(tx, ctx, entity.id));
        for (const day of fresh) {
          await postEntry(tx, {
            organizationId: ctx.organization.id,
            entityId: entity.id,
            date: parseEntryDate(day.date)!,
            memo: `${source} sales, ${day.location.name}${day.rows > 1 ? ` (${day.rows} rows)` : ""}`,
            kind: "MONEY_IN",
            source: "POS_IMPORT",
            lines: posDayLines(day).map((l) => ({
              accountId: byCode.get(l.code)!,
              locationId: day.location.id,
              debit: l.debit,
              credit: l.credit,
            })),
            actorId: ctx.user.id,
            externalRef: day.ref,
          });
        }
      },
      { timeout: 120_000 },
    );
  } catch (error) {
    if (error instanceof PostingError) return { error: `Nothing was imported. ${error.message}` };
    throw error;
  }
  refresh();
  return {
    done: summary(fresh.length, 0, result.days.length - fresh.length, "shop-day"),
  };
}

// ─── Toast monthly sales summaries ──────────────────────────────────────────

/** Most Sales Summary files are about 30 KB; these limits leave plenty of room. */
const MAX_XLSX_BYTES = 1_000_000;
const MAX_XLSX_FILES = 60;
const MAX_XLSX_TOTAL = 3_500_000;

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
    return {
      error: "Those files are too big to import together. Choose fewer at a time.",
    };
  }
  return Promise.all(
    files.map(async (f) => ({
      name: f.name,
      bytes: new Uint8Array(await f.arrayBuffer()),
    })),
  );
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
    const location = chosen ?? matchLocation(m.locationName ?? file.name.replace(/\.xlsx$/i, ""), entity.locations);
    if (!location) {
      problems.push(
        m.locationName
          ? `${file.name}: no shop matches "${m.locationName}". Choose the shop above, or rename the shop in Settings.`
          : `${file.name}: the report doesn't name its shop. Choose the shop above.`,
      );
      continue;
    }
    const ref = summaryRef(location.id, m);
    const clash = rows.find((r) => r.location.id === location.id && rangesOverlap(r.month, m));
    if (clash) {
      problems.push(
        `${file.name}: ${location.name}, ${periodLabel(m)} overlaps another file (${clash.fileName}, ${periodLabel(clash.month)}).`,
      );
      continue;
    }
    rows.push({ fileName: file.name, month: m, location, ref });
  }
  rows.sort((a, b) => a.month.from.localeCompare(b.month.from) || a.location.name.localeCompare(b.location.name));
  return { rows, problems };
}

/**
 * For each row: its days are already in (this file imported before), another Sales Summary
 * covers some of them (a month and a week, or two weeks that overlap), or that shop's daily
 * sales for some of them came in through the daily import.
 */
async function monthStatus(entityId: string, rows: ResolvedMonth[]) {
  if (rows.length === 0) return () => "new" as const;
  const prefixes = [
    ...new Set(
      rows.flatMap((r) => [
        `toast-month:${r.location.id}:${r.month.month}`,
        `toast-sum:${r.location.id}:${r.month.month}-`,
        `toast:${r.location.id}:${r.month.month}-`,
        `pos:${r.location.id}:${r.month.month}-`,
      ]),
    ),
  ];
  const entries = await db.journalEntry.findMany({
    where: {
      entityId,
      OR: prefixes.map((prefix) => ({ externalRef: { startsWith: prefix } })),
    },
    select: { externalRef: true },
  });
  const refs = entries.map((e) => e.externalRef!);
  const done = new Set(refs);
  const covered = refs.map((ref) => ({ ref, days: refDays(ref) })).filter((c) => c.days !== null);
  return (row: ResolvedMonth): PreviewToastMonth["status"] => {
    if (done.has(row.ref)) return "imported";
    const hits = covered.filter((c) => c.days!.shop === row.location.id && rangesOverlap(c.days!, row.month));
    if (hits.some((c) => c.ref.startsWith("toast-"))) return "overlap";
    if (hits.length > 0) return "daily";
    return "new";
  };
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
  if (result.rows.length === 0)
    return {
      error: "None of the files could be imported.",
      problems: result.problems,
    };

  const statusOf = await monthStatus(entity.id, result.rows);
  return {
    problems: result.problems,
    monthRows: result.rows.map((row) => ({
      fileName: row.fileName,
      label: periodLabel(row.month),
      locationName: row.location.name,
      ...amounts(row.month),
      status: statusOf(row),
    })),
  };
}

function amounts(m: ToastMonth) {
  return {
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

  const statusOf = await monthStatus(entity.id, result.rows);
  const fresh = result.rows.filter((r) => statusOf(r) === "new");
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
        if (overShortMissing) byCode.set(toastMonthAccounts.overShort, await addOverShortAccount(tx, ctx, entity.id));
        for (const row of fresh) {
          await postEntry(tx, {
            organizationId: ctx.organization.id,
            entityId: entity.id,
            date: parseEntryDate(row.month.to)!,
            memo: `Toast sales, ${row.location.name}, ${periodLabel(row.month)}`,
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
  const plural = (n: number) => `${n} sales summar${n === 1 ? "y" : "ies"}`;
  return {
    done:
      `Imported ${plural(imported)}.` +
      (skipped
        ? ` ${plural(skipped)} covered days already in the books, so ${skipped === 1 ? "it was" : "they were"} skipped.`
        : ""),
  };
}
