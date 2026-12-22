"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { PostingError } from "@/modules/finance/post-entry";
import { readFiling, readRateChange, readTaxSettings } from "@/modules/finance/sales-tax";
import { addShopRate, matchFiling, recordFiling, removeShopRate, saveTaxSettings, undoFiling } from "@/modules/finance/sales-tax-data";

// Sales tax: admins and owners set it up and undo filings; members and above file returns
// (like recording any other payment).

const text = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const today = () => new Date().toISOString().slice(0, 10);

function back(path: "/sales-tax" | "/sales-tax/settings", entity: string, key: "error" | "done", message: string): never {
  redirect(`${path}?${new URLSearchParams({ entity, [key]: message })}`);
}

async function attempt<T>(entity: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof PostingError) back("/sales-tax", entity, "error", e.message);
    throw e;
  }
}

const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;

export async function saveSettingsAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const input = readTaxSettings({ frequency: text(form, "frequency"), dueDay: text(form, "dueDay"), startDate: text(form, "startDate"), taxAccountId: text(form, "taxAccountId") });
  if ("error" in input) back("/sales-tax/settings", entity, "error", input.error);
  const r = await saveTaxSettings(ctx, entity, input);
  if ("error" in r) back("/sales-tax/settings", entity, "error", r.error);
  back("/sales-tax/settings", entity, "done", "Sales tax settings saved.");
}

export async function addRateAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const change = readRateChange({ fromDate: text(form, "fromDate"), rate: text(form, "rate") });
  if ("error" in change) back("/sales-tax/settings", entity, "error", change.error);
  const r = await addShopRate(ctx, text(form, "location"), change);
  if ("error" in r) back("/sales-tax/settings", entity, "error", r.error);
  back("/sales-tax/settings", entity, "done", "Rate added.");
}

export async function removeRateAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const r = await removeShopRate(ctx, text(form, "rate"));
  if ("error" in r) back("/sales-tax/settings", entity, "error", r.error);
  back("/sales-tax/settings", entity, "done", "Rate removed.");
}

export async function recordFilingAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const owner = await db.entity.findFirst({ where: { id: entity, organizationId: ctx.organization.id }, select: { currency: true } });
  if (!owner) back("/sales-tax", entity, "error", "That company wasn't found.");
  const read = readFiling({ paid: text(form, "paid"), paidOn: text(form, "paidOn") }, owner.currency, today());
  if ("error" in read) back("/sales-tax", entity, "error", read.error);
  const r = await attempt(entity, () =>
    recordFiling(ctx, entity, text(form, "period"), { ...read, bankAccountId: text(form, "bank"), differenceAccountId: text(form, "difference") || null }, today()),
  );
  back("/sales-tax", entity, "done", r.entryNumber ? `${r.label} filed, paid as ${je(r.entryNumber)}.` : `${r.label} filed, nothing to pay.`);
}

export async function matchFilingAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const r = await attempt(entity, () => matchFiling(ctx, entity, text(form, "period"), text(form, "entry"), today()));
  back("/sales-tax", entity, "done", `${r.label} filed, paid by ${je(r.entryNumber)}.`);
}

export async function undoFilingAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  await attempt(entity, () => undoFiling(ctx, entity, today()));
  back("/sales-tax", entity, "done", "The newest filing is undone.");
}
