"use server";

import { refresh } from "next/cache";
import { auditJson, recordAudit } from "@/lib/audit";
import { parseCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { readXlsx, XlsxError } from "@/lib/xlsx";
import { accountGroupLabels, typeOfGroup } from "@/modules/finance/accounts";
import { matchLocation } from "@/modules/finance/imports";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError, postEntry } from "@/modules/finance/post-entry";
import {
  matchQbAccount,
  newAccountName,
  parseQbAccountList,
  parseQbContacts,
  parseQbJournal,
  planChart,
  planContacts,
  qbAccountsUsed,
  qbEntryLines,
  qbMemo,
  qbRefs,
  qbShopsUsed,
} from "@/modules/finance/quickbooks";
import { isInClosedPeriod } from "@/modules/finance/year-end";

/** QuickBooks files bigger than this are refused (the whole request must stay under 4 MB). */
const MAX_QB_BYTES = 3_000_000;
/** One request records entries for at most this long, then asks to carry on (Vercel stops at 60 s). */
const BATCH_MS = 40_000;

type Ctx = Awaited<ReturnType<typeof requireRole>>;

export type QbState = {
  error?: string;
  problems?: string[];
  /** The file as CSV text, sent back with the next step so the server reads the same rows again. */
  csv?: string;
  fileName?: string;
  done?: string;
  chart?: {
    line: number;
    name: string;
    qbType: string;
    group: string;
    /** "1010 Operating checking" when it is already in Augustan. */
    match: string | null;
    /** The new account, e.g. "1300 Undeposited Funds". */
    create: string | null;
    warning: string | null;
  }[];
  contacts?: {
    name: string;
    email: string | null;
    phone: string | null;
    action: "new" | "update" | "same";
  }[];
  contactKind?: "customer" | "vendor" | null;
  journal?: {
    transactions: number;
    first: string;
    last: string;
    /** Cents as text. */
    total: string;
    already: number;
    closed: number;
    accounts: { name: string; lines: number; suggested: string }[];
    shops: { name: string; suggested: string }[];
    /** Entries already in the books for these dates that didn't come from QuickBooks. */
    overlap: number;
    /** An opening balance dated on or after the first transaction. */
    opening: string | null;
  };
  /** After a batch of a long file: how far it got. */
  progress?: { imported: number; remaining: number };
};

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
async function readTable(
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

async function loadEntity(ctx: Ctx, form: FormData) {
  return db.entity.findFirst({
    where: {
      id: String(form.get("entityId") ?? ""),
      organizationId: ctx.organization.id,
    },
    include: {
      accounts: {
        orderBy: { code: "asc" },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          archivedAt: true,
        },
      },
      locations: {
        where: { archivedAt: null },
        select: { id: true, name: true, code: true },
      },
    },
  });
}

// ─── Chart of accounts (admins) ─────────────────────────────────────────────

export async function previewQbChart(
  _prev: QbState,
  form: FormData,
): Promise<QbState> {
  const ctx = await requireRole("ADMIN");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readTable(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseQbAccountList(file.table);
  if ("error" in parsed) return { error: parsed.error };
  const plan = planChart(parsed.accounts, entity.accounts);
  return {
    csv: file.csv,
    fileName: file.fileName,
    problems: parsed.problems,
    chart: plan.map((p) => ({
      line: p.account.line,
      name: p.account.name,
      qbType: p.account.qbType,
      group: accountGroupLabels[p.group],
      match: p.match
        ? `${p.match.code} ${p.match.name}${p.match.archivedAt ? " (archived)" : ""}`
        : null,
      create: p.code ? `${p.code} ${newAccountName(p.account.name)}` : null,
      warning: p.warning,
    })),
  };
}

export async function commitQbChart(
  _prev: QbState,
  form: FormData,
): Promise<QbState> {
  const ctx = await requireRole("ADMIN");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readTable(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseQbAccountList(file.table);
  if ("error" in parsed) return { error: parsed.error };
  const toAdd = planChart(parsed.accounts, entity.accounts).filter(
    (p) => !p.match && p.code,
  );
  if (toAdd.length === 0)
    return { done: "Every account is already in the chart of accounts." };
  await db.$transaction(async (tx) => {
    for (const p of toAdd) {
      const data = {
        entityId: entity.id,
        code: p.code!,
        name: newAccountName(p.account.name),
        type: typeOfGroup(p.group),
        group: p.group,
        description: (
          p.account.description || `From QuickBooks (${p.account.qbType})`
        ).slice(0, 300),
      };
      const account = await tx.ledgerAccount.create({ data });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "create",
        objectType: "LedgerAccount",
        objectId: account.id,
        after: auditJson({ ...data, source: "QuickBooks account list" }),
      });
    }
  });
  refresh();
  return {
    done: `Added ${toAdd.length} ${toAdd.length === 1 ? "account" : "accounts"} to the chart of accounts.`,
  };
}

// ─── Customers and vendors ──────────────────────────────────────────────────

function contactKind(
  form: FormData,
  fromFile: "customer" | "vendor" | null,
): "customer" | "vendor" | null {
  const chosen = String(form.get("kind") ?? "");
  if (chosen === "customer" || chosen === "vendor") return chosen;
  return fromFile;
}

async function existingContacts(organizationId: string) {
  return db.contact.findMany({
    where: { organizationId },
    select: {
      id: true,
      name: true,
      isCustomer: true,
      isVendor: true,
      email: true,
      phone: true,
      address: true,
    },
  });
}

export async function previewQbContacts(
  _prev: QbState,
  form: FormData,
): Promise<QbState> {
  const ctx = await requireRole("MEMBER");
  const file = await readTable(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseQbContacts(file.table);
  if ("error" in parsed) return { error: parsed.error };
  const kind = contactKind(form, parsed.kind);
  if (!kind) return { error: "Choose whether these are customers or vendors." };
  const plan = planContacts(
    parsed.contacts,
    await existingContacts(ctx.organization.id),
    kind,
  );
  return {
    csv: file.csv,
    fileName: file.fileName,
    problems: parsed.problems,
    contactKind: kind,
    contacts: plan.map((p) => ({
      name: p.contact.name,
      email: p.contact.email,
      phone: p.contact.phone,
      action: p.action,
    })),
  };
}

export async function commitQbContacts(
  _prev: QbState,
  form: FormData,
): Promise<QbState> {
  const ctx = await requireRole("MEMBER");
  const file = await readTable(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseQbContacts(file.table);
  if ("error" in parsed) return { error: parsed.error };
  const kind = contactKind(form, parsed.kind);
  if (!kind) return { error: "Choose whether these are customers or vendors." };
  const plan = planContacts(
    parsed.contacts,
    await existingContacts(ctx.organization.id),
    kind,
  );
  let added = 0;
  let updated = 0;
  await db.$transaction(async (tx) => {
    for (const p of plan) {
      const c = p.contact;
      if (p.action === "new") {
        const values = {
          name: c.name,
          isCustomer: kind === "customer",
          isVendor: kind === "vendor",
          email: c.email,
          phone: c.phone,
          address: c.address,
        };
        const contact = await tx.contact.create({
          data: { organizationId: ctx.organization.id, ...values },
        });
        await recordAudit(tx, {
          organizationId: ctx.organization.id,
          actorId: ctx.user.id,
          action: "create",
          objectType: "Contact",
          objectId: contact.id,
          after: { ...values, source: "QuickBooks contact list" },
        });
        added++;
      } else if (p.action === "update" && p.existing) {
        const e = p.existing;
        const change = {
          ...(kind === "customer" && !e.isCustomer ? { isCustomer: true } : {}),
          ...(kind === "vendor" && !e.isVendor ? { isVendor: true } : {}),
          ...(!e.email && c.email ? { email: c.email } : {}),
          ...(!e.phone && c.phone ? { phone: c.phone } : {}),
          ...(!e.address && c.address ? { address: c.address } : {}),
        };
        // updateMany with the organization so a stale id can never touch another organization's contact.
        await tx.contact.updateMany({
          where: { id: e.id, organizationId: ctx.organization.id },
          data: change,
        });
        await recordAudit(tx, {
          organizationId: ctx.organization.id,
          actorId: ctx.user.id,
          action: "update",
          objectType: "Contact",
          objectId: e.id,
          after: { ...change, source: "QuickBooks contact list" },
        });
        updated++;
      }
    }
  });
  refresh();
  const noun = kind === "customer" ? "customer" : "vendor";
  return {
    done: `Added ${added} ${noun}${added === 1 ? "" : "s"}${updated ? `, filled in details for ${updated} already there` : ""}.`,
  };
}

// ─── Transactions (Journal report) ──────────────────────────────────────────

async function refsInBooks(
  entityId: string,
  refs: string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < refs.length; i += 5000) {
    const rows = await db.journalEntry.findMany({
      where: { entityId, externalRef: { in: refs.slice(i, i + 5000) } },
      select: { externalRef: true },
    });
    for (const r of rows) found.add(r.externalRef!);
  }
  return found;
}

export async function previewQbJournal(
  _prev: QbState,
  form: FormData,
): Promise<QbState> {
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readTable(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseQbJournal(file.table, entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  const txns = parsed.transactions;
  const refs = qbRefs(txns);
  const inBooks = await refsInBooks(entity.id, refs);
  const dates = txns.map((t) => t.date).sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  const closed = txns.filter((t, i) => {
    if (inBooks.has(refs[i])) return false;
    const d = parseEntryDate(t.date)!;
    return (
      isInClosedPeriod(d, entity.booksClosedThrough) ||
      isInClosedPeriod(d, entity.monthsClosedThrough)
    );
  }).length;
  const range = { gte: parseEntryDate(first)!, lte: parseEntryDate(last)! };
  const overlap = await db.journalEntry.count({
    where: {
      entityId: entity.id,
      date: range,
      kind: { notIn: ["OPENING_BALANCE", "YEAR_END_CLOSE", "REVERSAL"] },
      reversedBy: { is: null },
      NOT: { externalRef: { startsWith: "qb:" } },
    },
  });
  const opening = await db.journalEntry.findFirst({
    where: {
      entityId: entity.id,
      kind: "OPENING_BALANCE",
      date: { gte: range.gte },
      reversedBy: { is: null },
    },
    orderBy: { date: "asc" },
    select: { date: true },
  });
  const usable = entity.accounts.filter((a) => !a.archivedAt);
  const total = txns.reduce(
    (s, t) => s + t.lines.reduce((x, l) => x + l.debit, 0n),
    0n,
  );
  return {
    csv: file.csv,
    fileName: file.fileName,
    problems: parsed.problems,
    journal: {
      transactions: txns.length,
      first,
      last,
      total: total.toString(),
      already: refs.filter((r) => inBooks.has(r)).length,
      closed,
      accounts: qbAccountsUsed(txns).map((a) => ({
        name: a.name,
        lines: a.lines,
        suggested: matchQbAccount(a.name, a.number, usable)?.id ?? "",
      })),
      shops: qbShopsUsed(txns).map((name) => ({
        name,
        suggested: matchLocation(name, entity.locations)?.id ?? "",
      })),
      overlap,
      opening: opening ? opening.date.toISOString().slice(0, 10) : null,
    },
  };
}

/** Records the transactions not in the books yet, as many as fit in one request; press again to carry on. */
export async function commitQbJournal(
  _prev: QbState,
  form: FormData,
): Promise<QbState> {
  const started = Date.now();
  const ctx = await requireRole("MEMBER");
  const entity = await loadEntity(ctx, form);
  if (!entity) return { error: "Company not found." };
  const file = await readTable(form);
  if ("error" in file) return { error: file.error };
  const parsed = parseQbJournal(file.table, entity.currency);
  if ("error" in parsed) return { error: parsed.error };
  const txns = parsed.transactions;
  const refs = qbRefs(txns);

  // Which Augustan account each QuickBooks account goes to, as chosen on the preview.
  const accountIds = new Set(
    entity.accounts.filter((a) => !a.archivedAt).map((a) => a.id),
  );
  const accountFor = new Map<string, string>();
  qbAccountsUsed(txns).forEach((a, i) => {
    const id = String(form.get(`acct_${i}`) ?? "");
    if (accountIds.has(id)) accountFor.set(a.name, id);
  });
  const locationIds = new Set(entity.locations.map((l) => l.id));
  const pickShop = (v: FormDataEntryValue | null) =>
    locationIds.has(String(v ?? "")) ? String(v) : null;
  const defaultShop = pickShop(form.get("locationId"));
  const shopFor = new Map<string, string | null>();
  qbShopsUsed(txns).forEach((name, i) =>
    shopFor.set(name, pickShop(form.get(`shop_${i}`))),
  );

  const inBooks = await refsInBooks(entity.id, refs);
  let imported = 0;
  let unmapped = 0;
  let closed = 0;
  let remaining = 0;
  const problems: string[] = [];
  for (const [i, t] of txns.entries()) {
    if (inBooks.has(refs[i])) continue;
    const date = parseEntryDate(t.date)!;
    if (
      isInClosedPeriod(date, entity.booksClosedThrough) ||
      isInClosedPeriod(date, entity.monthsClosedThrough)
    ) {
      closed++;
      continue;
    }
    const built = qbEntryLines(t, accountFor, shopFor, defaultShop);
    if ("missing" in built) {
      unmapped++;
      continue;
    }
    if (Date.now() - started > BATCH_MS) {
      remaining++;
      continue;
    }
    try {
      await db.$transaction((tx) =>
        postEntry(tx, {
          organizationId: ctx.organization.id,
          entityId: entity.id,
          date,
          memo: qbMemo(t),
          kind: "JOURNAL",
          source: "QUICKBOOKS_IMPORT",
          lines: built.lines,
          actorId: ctx.user.id,
          externalRef: refs[i],
        }),
      );
      imported++;
    } catch (e) {
      if (e instanceof PostingError) {
        if (problems.length < 50)
          problems.push(`Row ${t.line} (${t.date}): ${e.message}`);
      } else if ((e as { code?: string }).code === "P2002") {
        // Recorded a moment ago by another request.
      } else {
        throw e;
      }
    }
  }
  if (imported > 0) refresh();
  const extra = [
    unmapped ? `${unmapped} left out because an account wasn't chosen` : "",
    closed ? `${closed} left out because their dates are in closed books` : "",
    problems.length ? `${problems.length} refused (see below)` : "",
  ].filter(Boolean);
  if (remaining > 0) {
    return {
      csv: file.csv,
      fileName: file.fileName,
      problems,
      progress: { imported, remaining },
    };
  }
  const head = `Recorded ${imported} QuickBooks ${imported === 1 ? "transaction" : "transactions"}.`;
  return {
    done: [
      head,
      ...extra.map((e) => `${e[0].toUpperCase()}${e.slice(1)}.`),
    ].join(" "),
    problems,
  };
}
