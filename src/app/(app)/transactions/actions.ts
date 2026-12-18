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
import { PostingError, postEntry, reverseEntry } from "@/modules/finance/post-entry";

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

  let amount: bigint;
  try {
    amount = parseMoney(values.amount, entity.currency).amount;
  } catch (error) {
    if (error instanceof MoneyError) return fail("Enter the amount as a number, e.g. 1250.50.");
    throw error;
  }
  if (amount <= 0n) return fail("The amount must be above zero.");

  if (!values.accountA || !values.accountB) return fail("Choose both accounts.");
  if (values.accountA === values.accountB) return fail("Choose two different accounts.");
  const accounts = await db.ledgerAccount.findMany({
    where: { id: { in: [values.accountA, values.accountB] }, entityId: entity.id },
    select: { id: true, type: true },
  });
  const typeOf = (id: string) => accounts.find((a) => a.id === id)?.type;
  const rule = allowed[values.kind];
  const typeA = typeOf(values.accountA);
  const typeB = typeOf(values.accountB);
  if (!typeA || !typeB) return fail("Account not found.");
  if (!rule.a.includes(typeA) || (rule.b !== "any" && !rule.b.includes(typeB))) {
    return fail("One of the accounts can't be used for this kind of transaction.");
  }

  const locationId = values.locationId || null;
  const base = { amount, locationId };
  let lines: LineDraft[];
  switch (values.kind) {
    case "MONEY_IN":
      lines = moneyInLines({ ...base, depositAccountId: values.accountA, categoryAccountId: values.accountB });
      break;
    case "MONEY_OUT":
      lines = moneyOutLines({ ...base, paidFromAccountId: values.accountA, categoryAccountId: values.accountB });
      break;
    case "TRANSFER":
      lines = transferLines({ ...base, fromAccountId: values.accountA, toAccountId: values.accountB });
      break;
  }

  let number: number;
  try {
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
