"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { PostingError } from "@/modules/finance/post-entry";
import { readFiling, readRateChange, readReturnName, readTaxSettings } from "@/modules/finance/sales-tax";
import { addShopRate, deleteReturn, matchFiling, recordFiling, removeShopRate, saveTaxSettings, undoFiling } from "@/modules/finance/sales-tax-data";

// Sales tax: admins and owners set up returns and undo filings; members and above file returns
// (like recording any other payment). Every form names the company and the return ("return").

const text = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const today = () => new Date().toISOString().slice(0, 10);

function back(path: "/sales-tax" | "/sales-tax/settings", entity: string, ret: string, key: "error" | "done", message: string): never {
  redirect(`${path}?${new URLSearchParams({ entity, ...(ret ? { return: ret } : {}), [key]: message })}`);
}

async function attempt<T>(entity: string, ret: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof PostingError) back("/sales-tax", entity, ret, "error", e.message);
    throw e;
  }
}

const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;

/** Saves a return's settings; without a "return" it adds a new return to the company. */
export async function saveSettingsAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  const name = readReturnName(text(form, "name") || "Sales tax");
  if (typeof name !== "string") back("/sales-tax/settings", entity, ret, "error", name.error);
  const input = readTaxSettings({ frequency: text(form, "frequency"), dueDay: text(form, "dueDay"), startDate: text(form, "startDate"), taxAccountId: text(form, "taxAccountId") });
  if ("error" in input) back("/sales-tax/settings", entity, ret, "error", input.error);
  const r = await saveTaxSettings(ctx, entity, ret || null, { ...input, name });
  if ("error" in r) back("/sales-tax/settings", entity, ret, "error", r.error);
  back("/sales-tax/settings", entity, r.id, "done", ret ? `${name} saved.` : `${name} added.`);
}

export async function deleteReturnAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  const r = await deleteReturn(ctx, entity, ret);
  if ("error" in r) back("/sales-tax/settings", entity, ret, "error", r.error);
  back("/sales-tax/settings", entity, "", "done", `${r.name} deleted.`);
}

export async function addRateAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  const change = readRateChange({ fromDate: text(form, "fromDate"), rate: text(form, "rate") });
  if ("error" in change) back("/sales-tax/settings", entity, ret, "error", change.error);
  const r = await addShopRate(ctx, ret, text(form, "location"), change);
  if ("error" in r) back("/sales-tax/settings", entity, ret, "error", r.error);
  back("/sales-tax/settings", entity, ret, "done", "Rate added.");
}

export async function removeRateAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  const r = await removeShopRate(ctx, text(form, "rate"));
  if ("error" in r) back("/sales-tax/settings", entity, ret, "error", r.error);
  back("/sales-tax/settings", entity, ret, "done", "Rate removed.");
}

export async function recordFilingAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  const owner = await db.entity.findFirst({ where: { id: entity, organizationId: ctx.organization.id }, select: { currency: true } });
  if (!owner) back("/sales-tax", entity, ret, "error", "That company wasn't found.");
  const read = readFiling({ paid: text(form, "paid"), paidOn: text(form, "paidOn") }, owner.currency, today());
  if ("error" in read) back("/sales-tax", entity, ret, "error", read.error);
  const r = await attempt(entity, ret, () =>
    recordFiling(ctx, entity, ret, text(form, "period"), { ...read, bankAccountId: text(form, "bank"), differenceAccountId: text(form, "difference") || null }, today()),
  );
  back("/sales-tax", entity, ret, "done", r.entryNumber ? `${r.label} filed, paid as ${je(r.entryNumber)}.` : `${r.label} filed, nothing to pay.`);
}

export async function matchFilingAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  const r = await attempt(entity, ret, () => matchFiling(ctx, entity, ret, text(form, "period"), text(form, "entry"), today()));
  back("/sales-tax", entity, ret, "done", `${r.label} filed, paid by ${je(r.entryNumber)}.`);
}

export async function undoFilingAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const ret = text(form, "return");
  await attempt(entity, ret, () => undoFiling(ctx, entity, ret, today()));
  back("/sales-tax", entity, ret, "done", "The newest filing is undone.");
}
