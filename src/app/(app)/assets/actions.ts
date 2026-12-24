"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { readAsset, readDisposal, readShare } from "@/modules/finance/assets";
import { createAsset, deleteAsset, disposeAsset, disposePart, matchRun, recordRun, saveAssetTax, transferAsset, undoDisposal, undoRun, undoTransfer, updateAsset } from "@/modules/finance/asset-data";
import { PostingError } from "@/modules/finance/post-entry";
import { readTaxDepreciation } from "@/modules/finance/macrs";
import { parseMoney } from "@/lib/money";

// Fixed assets: admins and owners add, change, sell and undo; members and above record each
// month's depreciation (like any other entry).

const text = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const today = () => new Date().toISOString().slice(0, 10);
const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;

export type AssetFormState = { error?: string; values?: Record<string, string> };

const fields = ["name", "cost", "salvage", "lifeYears", "lifeMonths", "inService", "start", "before", "note", "location", "assetAccountId", "accumAccountId", "expenseAccountId", "entity", "method"] as const;

export async function saveAssetAction(_prev: AssetFormState, form: FormData): Promise<AssetFormState> {
  const ctx = await requireRole("ADMIN");
  const values = Object.fromEntries(fields.map((k) => [k, text(form, k)]));
  const id = text(form, "id");
  const entityId = values.entity;
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { currency: true } });
  if (!entity) return { error: "That company wasn't found.", values };
  const read = readAsset(
    { name: values.name, cost: values.cost, salvage: values.salvage, lifeYears: values.lifeYears, lifeMonths: values.lifeMonths, inService: values.inService, start: values.start, before: values.before, method: values.method },
    entity.currency,
  );
  if ("error" in read) return { error: read.error, values };
  const input = { name: read.name, note: values.note, locationId: values.location || null, terms: read.terms, assetAccountId: values.assetAccountId, accumAccountId: values.accumAccountId, expenseAccountId: values.expenseAccountId };
  const result = id ? await updateAsset(ctx, id, input) : await createAsset(ctx, entityId, input);
  if ("error" in result) return { error: result.error, values };
  redirect(`/assets/${result.id}?done=${encodeURIComponent(id ? "Asset saved." : "Asset added.")}`);
}

function back(path: string, key: "error" | "done", message: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams({ [key]: message })}`);
}

async function attempt<T>(path: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof PostingError) back(path, "error", e.message);
    throw e;
  }
}

export async function recordRunAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const path = `/assets?entity=${encodeURIComponent(entity)}`;
  const r = await attempt(path, () => recordRun(ctx, entity, text(form, "month"), today()));
  back(path, "done", r.entryNumber ? `${r.label} depreciation recorded as ${je(r.entryNumber)}.` : `${r.label} marked done (nothing to depreciate).`);
}

export async function matchRunAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const path = `/assets?entity=${encodeURIComponent(entity)}`;
  const r = await attempt(path, () => matchRun(ctx, entity, text(form, "month"), text(form, "entry"), today()));
  back(path, "done", `${r.label} depreciation matched to ${je(r.entryNumber)}.`);
}

export async function undoRunAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = text(form, "entity");
  const path = `/assets?entity=${encodeURIComponent(entity)}`;
  const r = await attempt(path, () => undoRun(ctx, entity, today()));
  back(path, "done", `${r.label} depreciation undone.`);
}

export async function disposeAssetAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "asset");
  const path = `/assets/${encodeURIComponent(id)}`;
  const asset = await db.fixedAsset.findFirst({ where: { id, entity: { organizationId: ctx.organization.id } }, select: { entity: { select: { currency: true } } } });
  if (!asset) back("/assets", "error", "That asset wasn't found.");
  const read = readDisposal({ date: text(form, "date"), proceeds: text(form, "proceeds") }, asset.entity.currency, today());
  if ("error" in read) back(path, "error", read.error);
  const share = text(form, "share");
  if (share && share !== "100" && share !== "100%") {
    const shareBp = readShare(share);
    if (shareBp === null) back(path, "error", "Give the share sold as a percentage above 0 and below 100, like 25.");
    const p = await attempt(path, () => disposePart(ctx, id, { ...read, shareBp, bankAccountId: text(form, "bank") || null, gainLossAccountId: text(form, "gainLoss") }));
    back(path, "done", `${share.replace(/%$/, "")}% taken off the books as ${je(p.entryNumber)}; the rest carries on.`);
  }
  const r = await attempt(path, () => disposeAsset(ctx, id, { ...read, bankAccountId: text(form, "bank") || null, gainLossAccountId: text(form, "gainLoss") }));
  back(path, "done", `Taken off the books as ${je(r.entryNumber)}.`);
}

/** Moves an asset to another shop (admins): cost and accumulated depreciation follow. */
export async function transferAssetAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "asset");
  const path = `/assets/${encodeURIComponent(id)}`;
  const r = await attempt(path, () => transferAsset(ctx, id, { date: text(form, "date"), toLocationId: text(form, "to") || null }, today()));
  back(path, "done", `Moved, recorded as ${je(r.entryNumber)}. Depreciation from that month on is charged to the new shop.`);
}

export async function undoTransferAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "asset");
  const path = `/assets/${encodeURIComponent(id)}`;
  await attempt(path, () => undoTransfer(ctx, id, today()));
  back(path, "done", "The move is undone.");
}

export async function undoDisposalAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "asset");
  const path = `/assets/${encodeURIComponent(id)}`;
  const r = await attempt(path, () => undoDisposal(ctx, id, today()));
  if (r.assetId !== id) back(`/assets/${encodeURIComponent(r.assetId)}`, "done", "The sale is undone: that part is back in this asset.");
  back(path, "done", "The sale is undone: the asset is back on the books.");
}

export async function deleteAssetAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "asset");
  const r = await deleteAsset(ctx, id);
  if ("error" in r) back(`/assets/${encodeURIComponent(id)}`, "error", r.error);
  back(`/assets?entity=${encodeURIComponent(r.entityId)}`, "done", "Asset deleted.");
}

/** Tax depreciation (MACRS) settings of an asset: admins and owners. Never touches the books. */
export async function saveAssetTaxAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "id");
  const asset = await db.fixedAsset.findFirst({ where: { id, entity: { organizationId: ctx.organization.id } }, select: { cost: true, entity: { select: { currency: true } } } });
  if (!asset) back(`/assets/${id}`, "error", "That asset wasn't found.");
  const cents = (t: string) => {
    try {
      return parseMoney(t.replace(/^\$/, ""), asset.entity.currency).amount;
    } catch {
      return null;
    }
  };
  const read = readTaxDepreciation({ taxClass: text(form, "taxClass"), convention: text(form, "convention"), section179: text(form, "section179"), bonus: text(form, "bonus") }, asset.cost, cents);
  if (read && "error" in read) back(`/assets/${id}`, "error", read.error);
  const r = await saveAssetTax(ctx, id, read);
  if ("error" in r) back(`/assets/${id}`, "error", r.error);
  back(`/assets/${id}`, "done", read ? "Tax depreciation saved." : "Tax depreciation no longer tracked for this asset.");
}
