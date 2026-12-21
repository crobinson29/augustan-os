"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { AccountType } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { MoneyError, parseMoney } from "@/lib/money";
import { requireRole } from "@/lib/session";
import {
  moneyInLines,
  moneyOutLines,
  parseEntryDate,
  toDateInput,
  transferLines,
  type LineDraft,
} from "@/modules/finance/journal";
import { readLineRows, type LineRow } from "@/modules/finance/corrections";
import { correctEntry, PostingError, postEntry, reverseEntry } from "@/modules/finance/post-entry";
import { SENT_FOR_APPROVAL } from "@/modules/finance/approvals";
import { draftIfNeeded } from "@/modules/finance/approvals-data";

export type EntryFormValues = {
  kind: "MONEY_IN" | "MONEY_OUT" | "TRANSFER";
  date: string;
  amount: string;
  memo: string;
  accountA: string;
  accountB: string;
  locationId: string;
};

export type EntryFormState = { error?: string; saved?: string; values?: EntryFormValues };

/** Which kinds of account each box in the simple forms accepts. */
const allowed: Record<EntryFormValues["kind"], { a: AccountType[]; b: AccountType[] | "any" }> = {
  // a = deposited to, b = category
  MONEY_IN: { a: ["ASSET"], b: "any" },
  // a = paid from, b = category
  MONEY_OUT: { a: ["ASSET", "LIABILITY"], b: "any" },
  // a = from, b = to
  TRANSFER: { a: ["ASSET", "LIABILITY"], b: ["ASSET", "LIABILITY"] },
};

const kinds = Object.keys(allowed) as EntryFormValues["kind"][];

/**
 * The journal lines for a simple form (money in, money out, transfer), after checking the
 * amount and that both accounts belong to the company and suit the kind. Used to record
 * a new transaction and to edit one.
 */
async function simpleLines(
  values: Pick<EntryFormValues, "kind" | "amount" | "accountA" | "accountB" | "locationId">,
  entity: { id: string; currency: string },
): Promise<{ lines: LineDraft[] } | { error: string }> {
  let amount: bigint;
  try {
    amount = parseMoney(values.amount, entity.currency).amount;
  } catch (error) {
    if (error instanceof MoneyError) return { error: "Enter the amount as a number, e.g. 1250.50." };
    throw error;
  }
  if (amount <= 0n) return { error: "The amount must be above zero." };

  if (!values.accountA || !values.accountB) return { error: "Choose both accounts." };
  if (values.accountA === values.accountB) return { error: "Choose two different accounts." };
  const accounts = await db.ledgerAccount.findMany({
    where: { id: { in: [values.accountA, values.accountB] }, entityId: entity.id },
    select: { id: true, type: true },
  });
  const typeOf = (id: string) => accounts.find((a) => a.id === id)?.type;
  const rule = allowed[values.kind];
  const typeA = typeOf(values.accountA);
  const typeB = typeOf(values.accountB);
  if (!typeA || !typeB) return { error: "Account not found." };
  if (!rule.a.includes(typeA) || (rule.b !== "any" && !rule.b.includes(typeB))) {
    return { error: "One of the accounts can't be used for this kind of transaction." };
  }

  const base = { amount, locationId: values.locationId || null };
  switch (values.kind) {
    case "MONEY_IN":
      return { lines: moneyInLines({ ...base, depositAccountId: values.accountA, categoryAccountId: values.accountB }) };
    case "MONEY_OUT":
      return { lines: moneyOutLines({ ...base, paidFromAccountId: values.accountA, categoryAccountId: values.accountB }) };
    case "TRANSFER":
      return { lines: transferLines({ ...base, fromAccountId: values.accountA, toAccountId: values.accountB }) };
  }
}

/** Records money in, money out or a transfer. Members, admins and owners. */
export async function recordEntry(
  _previous: EntryFormState,
  form: FormData,
): Promise<EntryFormState> {
  const ctx = await requireRole("MEMBER");
  const values: EntryFormValues = {
    kind: String(form.get("kind")) as EntryFormValues["kind"],
    date: String(form.get("date") ?? ""),
    amount: String(form.get("amount") ?? ""),
    memo: String(form.get("memo") ?? ""),
    accountA: String(form.get("accountA") ?? ""),
    accountB: String(form.get("accountB") ?? ""),
    locationId: String(form.get("locationId") ?? ""),
  };
  const fail = (error: string): EntryFormState => ({ error, values });

  if (!kinds.includes(values.kind)) return fail("Choose money in, money out or transfer.");
  const entityId = String(form.get("entityId") ?? "");
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId: ctx.organization.id },
    select: { id: true, currency: true },
  });
  if (!entity) return fail("Company not found.");

  const date = parseEntryDate(values.date);
  if (!date) return fail("Enter a valid date.");

  const built = await simpleLines(values, entity);
  if ("error" in built) return fail(built.error);
  const lines = built.lines;

  let number: number;
  try {
    // With approval on (Settings → Approvals), the entry waits as a draft instead.
    const draftId = await draftIfNeeded(ctx, { entityId: entity.id, kind: values.kind, date, memo: values.memo, lines });
    if (draftId) {
      refresh();
      return { saved: SENT_FOR_APPROVAL, values: { ...values, amount: "", memo: "", accountB: "" } };
    }
    const entry = await db.$transaction((tx) =>
      postEntry(tx, {
        organizationId: ctx.organization.id,
        entityId: entity.id,
        date,
        memo: values.memo,
        kind: values.kind,
        lines,
        actorId: ctx.user.id,
      }),
    );
    number = entry.number;
  } catch (error) {
    if (error instanceof PostingError) return fail(error.message);
    throw error;
  }

  refresh();
  // Keep the kind, date, location and "paid from" account for quick repeated entry.
  return {
    saved: `Saved JE-${String(number).padStart(4, "0")}.`,
    values: { ...values, amount: "", memo: "", accountB: "" },
  };
}

/** Reverses (cancels) an entry, dated today. Members, admins and owners. */
export async function reverseEntryAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entryId = String(form.get("entryId") ?? "");
  const today = parseEntryDate(toDateInput(new Date()))!;
  const reversal = await db.$transaction((tx) =>
    reverseEntry(tx, {
      organizationId: ctx.organization.id,
      entryId,
      date: today,
      actorId: ctx.user.id,
    }),
  );
  redirect(`/transactions/${reversal.id}`);
}

export type EditFormState = { error?: string };

/**
 * Saves an edit to a transaction. The books are append-only, so this reverses the
 * original on its own date and records the new version, linked to it (correctEntry).
 * Simple entries come from the simple boxes; others from the line editor
 * (lineCount, account_N, location_N, debit_N, credit_N). Members, admins and owners.
 */
export async function editEntry(_previous: EditFormState, form: FormData): Promise<EditFormState> {
  const ctx = await requireRole("MEMBER");
  const entryId = String(form.get("entryId") ?? "");
  const original = await db.journalEntry.findFirst({
    where: { id: entryId, entity: { organizationId: ctx.organization.id } },
    select: { id: true, kind: true, entity: { select: { id: true, currency: true } } },
  });
  if (!original) return { error: "Transaction not found." };
  const entity = original.entity;

  const date = parseEntryDate(String(form.get("date") ?? ""));
  if (!date) return { error: "Enter a valid date." };
  const memo = String(form.get("memo") ?? "");

  let lines: LineDraft[];
  if (form.get("mode") === "simple") {
    if (!kinds.includes(original.kind as EntryFormValues["kind"])) return { error: "This transaction can't be edited with the simple form." };
    const built = await simpleLines(
      {
        kind: original.kind as EntryFormValues["kind"],
        amount: String(form.get("amount") ?? ""),
        accountA: String(form.get("accountA") ?? ""),
        accountB: String(form.get("accountB") ?? ""),
        locationId: String(form.get("locationId") ?? ""),
      },
      entity,
    );
    if ("error" in built) return built;
    lines = built.lines;
  } else {
    const count = Math.min(Number(form.get("lineCount") ?? 0) || 0, 200);
    const rows: LineRow[] = Array.from({ length: count }, (_, i) => ({
      accountId: String(form.get(`account_${i}`) ?? ""),
      locationId: String(form.get(`location_${i}`) ?? ""),
      debit: String(form.get(`debit_${i}`) ?? ""),
      credit: String(form.get(`credit_${i}`) ?? ""),
    }));
    const read = readLineRows(rows, entity.currency);
    if ("error" in read) return read;
    lines = read;
  }

  let replacementId: string;
  try {
    const draftId = await draftIfNeeded(ctx, {
      entityId: entity.id,
      kind: original.kind,
      date,
      memo,
      lines,
      correctsId: original.id,
    });
    if (draftId) redirect("/transactions/approvals?sent=1");
    const { replacement } = await db.$transaction((tx) =>
      correctEntry(tx, { organizationId: ctx.organization.id, entryId: original.id, date, memo, lines, actorId: ctx.user.id }),
    );
    replacementId = replacement.id;
  } catch (error) {
    if (error instanceof PostingError) return { error: error.message };
    throw error;
  }
  redirect(`/transactions/${replacementId}?edited=1`);
}
