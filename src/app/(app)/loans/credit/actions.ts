"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { parseMoney } from "@/lib/money";
import { requireRole } from "@/lib/session";
import {
  createCreditLine,
  recordCreditActivity,
  setCreditLineArchived,
  undoCreditActivity,
  updateCreditLine,
  type CreditLineInput,
} from "@/modules/finance/credit-line-data";
import type { CreditKind } from "@/modules/finance/credit-lines";
import { readRate } from "@/modules/finance/loans";
import { PostingError } from "@/modules/finance/post-entry";

// Lines of credit: admins and owners set them up and undo; members record draws, repayments and interest.

const text = (form: FormData, k: string) => String(form.get(k) ?? "");
const today = () => new Date().toISOString().slice(0, 10);

function go(path: string, key: "error" | "done", message: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams({ [key]: message })}`);
}

async function attempt<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof PostingError) go(path, "error", e.message);
    throw e;
  }
}

function cents(value: string, currency: string, blankIsZero = false): bigint | null {
  if (blankIsZero && !value.trim()) return 0n;
  try {
    return parseMoney(value, currency).amount;
  } catch {
    return null;
  }
}

async function inputFrom(form: FormData, currency: string): Promise<CreditLineInput | string> {
  const creditLimit = cents(text(form, "limit"), currency);
  if (creditLimit === null) return "Enter the credit limit, e.g. 50000.";
  const startBalance = cents(text(form, "startBalance"), currency, true);
  if (startBalance === null) return "Enter what's owed today (0 if nothing).";
  const rateText = text(form, "rate").trim();
  const rateMilli = rateText ? readRate(rateText) : null;
  if (rateText && rateMilli === null) return "Enter the rate like 9.25.";
  return {
    name: text(form, "name"),
    lender: text(form, "lender"),
    note: text(form, "note"),
    creditLimit,
    rateMilli,
    startBalance,
    startDate: text(form, "startDate"),
    accountId: text(form, "accountId"),
    interestAccountId: text(form, "interestAccountId"),
    bankAccountId: text(form, "bankAccountId"),
  };
}

export async function createCreditLineAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entityId = text(form, "entity");
  const back = `/loans/credit/new?entity=${encodeURIComponent(entityId)}`;
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { currency: true } });
  if (!entity) go(back, "error", "Choose a company.");
  const input = await inputFrom(form, entity!.currency);
  if (typeof input === "string") go(back, "error", input);
  const r = await createCreditLine(ctx, entityId, input as CreditLineInput);
  if ("error" in r) go(back, "error", r.error);
  go(`/loans/credit/${(r as { id: string }).id}`, "done", "Line of credit added.");
}

export async function updateCreditLineAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const lineId = text(form, "line");
  const back = `/loans/credit/${lineId}`;
  const line = await db.creditLine.findFirst({ where: { id: lineId, entity: { organizationId: ctx.organization.id } }, select: { entity: { select: { currency: true } } } });
  if (!line) go("/loans", "error", "That line of credit wasn't found.");
  const input = await inputFrom(form, line!.entity.currency);
  if (typeof input === "string") go(back, "error", input);
  const r = await updateCreditLine(ctx, lineId, input as CreditLineInput);
  if ("error" in r) go(back, "error", r.error);
  go(back, "done", "Saved.");
}

export async function creditActivityAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const lineId = text(form, "line");
  const back = `/loans/credit/${lineId}`;
  const kind = (["DRAW", "REPAYMENT", "INTEREST"] as const).find((k) => k === text(form, "kind"));
  if (!kind) go(back, "error", "Choose a draw, repayment or interest.");
  const date = text(form, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) go(back, "error", "Give the date.");
  const line = await db.creditLine.findFirst({ where: { id: lineId, entity: { organizationId: ctx.organization.id } }, select: { entity: { select: { currency: true } } } });
  if (!line) go("/loans", "error", "That line of credit wasn't found.");
  const amount = cents(text(form, "amount"), line!.entity.currency);
  if (amount === null) go(back, "error", "Enter the amount, e.g. 2500.00.");
  const r = await attempt(back, () =>
    recordCreditActivity(ctx, lineId, { kind: kind as CreditKind, date, amount: amount!, toBalance: text(form, "toBalance") === "yes", bankAccountId: text(form, "bank") }, today()),
  );
  go(back, "done", `Recorded as JE-${String(r.entryNumber).padStart(4, "0")}.`);
}

export async function undoCreditActivityAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const lineId = text(form, "line");
  const back = `/loans/credit/${lineId}`;
  await attempt(back, () => undoCreditActivity(ctx, lineId, today()));
  go(back, "done", "Undone: its entry was reversed.");
}

export async function archiveCreditLineAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const lineId = text(form, "line");
  const back = `/loans/credit/${lineId}`;
  await attempt(back, () => setCreditLineArchived(ctx, lineId, text(form, "archive") === "yes"));
  go(back, "done", text(form, "archive") === "yes" ? "Archived." : "Restored.");
}
