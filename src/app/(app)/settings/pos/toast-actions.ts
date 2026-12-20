"use server";

import { refresh } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { readToastConnection, readToastGuid } from "@/modules/finance/toast-api";
import { ToastApiError, ToastClient } from "@/modules/finance/toast-client";
import {
  removeToastConnection,
  saveToastConnection,
  syncSummary,
  syncToast,
  toastConnectionInfo,
  toastSettingsFor,
  type SyncDayResult,
} from "@/modules/finance/toast-sync";

export type ToastState = { error?: string; done?: string; days?: SyncDayResult[] };

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Saves each shop's Toast restaurant ID (admins and owners). */
export async function saveToastShops(_prev: ToastState, form: FormData): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id },
    include: { locations: { where: { archivedAt: null }, select: { id: true, name: true, toastGuid: true } } },
  });
  if (!entity) return { error: "Company not found." };
  const changes: { id: string; name: string; before: string | null; after: string | null }[] = [];
  for (const shop of entity.locations) {
    const value = readToastGuid(String(form.get(`guid_${shop.id}`) ?? ""));
    if (value === "invalid") {
      return { error: `${shop.name}: a Toast restaurant ID looks like 3f2504e0-4f89-11d3-9a0c-0305e82c3301.` };
    }
    if (value !== shop.toastGuid) changes.push({ id: shop.id, name: shop.name, before: shop.toastGuid, after: value });
  }
  const values = changes.map((c) => c.after).filter(Boolean);
  if (new Set(values).size !== values.length) return { error: "Two shops have the same Toast restaurant ID." };
  if (changes.length === 0) return { done: "Nothing changed." };
  const taken = await db.location.findFirst({
    where: { toastGuid: { in: values as string[] }, id: { notIn: changes.map((c) => c.id) } },
    select: { id: true },
  });
  if (taken) return { error: "One of those Toast restaurant IDs is already linked to another shop." };
  await db.$transaction(async (tx) => {
    for (const c of changes) {
      await tx.location.update({ where: { id: c.id }, data: { toastGuid: c.after } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "update",
        objectType: "Location",
        objectId: c.id,
        before: { toastGuid: c.before },
        after: { toastGuid: c.after },
      });
    }
  });
  refresh();
  return { done: `Saved ${changes.length} shop${changes.length === 1 ? "" : "s"}.` };
}

/**
 * Saves this organization's Toast API details (admins and owners). The client ID and secret
 * are encrypted and never shown again; leaving them empty keeps the saved ones.
 */
export async function saveToastSettings(_prev: ToastState, form: FormData): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const text = (k: string) => String(form.get(k) ?? "");
  const existing = await toastConnectionInfo(ctx.organization.id);
  const read = readToastConnection(
    { apiHost: text("apiHost"), clientId: text("clientId"), clientSecret: text("clientSecret"), timeZone: text("timeZone") },
    { hasCredentials: existing !== null },
    // A test Toast on this computer (http://127.0.0.1) only in development, never online.
    { allowLocal: process.env.NODE_ENV !== "production" },
  );
  if ("error" in read) return { error: read.error };
  const result = await saveToastConnection({ organizationId: ctx.organization.id, actorId: ctx.user.id, values: read.values });
  if ("error" in result) return { error: result.error };
  refresh();
  return { done: "Saved. Click Test connection to check Toast accepts them." };
}

/** Deletes this organization's Toast API details (admins and owners). */
export async function removeToastSettings(): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const removed = await removeToastConnection(ctx.organization.id, ctx.user.id);
  refresh();
  return removed ? { done: "Removed. Augustan no longer fetches from Toast." } : { done: "Nothing was saved." };
}

/** Signs in to Toast with the saved details, to check they work (admins and owners). */
export async function testToastConnection(): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const settings = await toastSettingsFor(ctx.organization.id);
  if ("problem" in settings) return { error: settings.problem };
  try {
    await new ToastClient(settings).check();
  } catch (error) {
    if (error instanceof ToastApiError) return { error: error.message };
    throw error;
  }
  return { done: "Connected: Toast accepted the credentials." };
}

/** Fetches and records the linked shops' sales for the chosen days (or every missing day). */
export async function fetchFromToast(_prev: ToastState, form: FormData): Promise<ToastState> {
  const ctx = await requireRole("MEMBER");
  const from = String(form.get("from") ?? "").trim();
  const to = String(form.get("to") ?? "").trim();
  if ((from && !isDate(from)) || (to && !isDate(to))) return { error: "Choose the dates with the date boxes." };
  if (from && to && to < from) return { error: "The last day is before the first day." };
  const result = await syncToast({
    organizationId: ctx.organization.id,
    entityId: String(form.get("entityId") ?? ""),
    actorId: ctx.user.id,
    from: from || undefined,
    to: to || undefined,
  });
  if (result.days.some((d) => d.status === "recorded")) refresh();
  if (result.days.length === 0 && !result.error) return { done: "Nothing to fetch: every day up to yesterday is in." };
  return { ...(result.error ? { error: syncSummary(result) } : { done: syncSummary(result) }), days: result.days };
}
