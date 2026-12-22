"use server";

import { refresh } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { planLocations } from "@/modules/finance/pos-locations";
import { backfillChunks, readToastConnection, todayIn, type ChunkAnswer } from "@/modules/finance/toast-api";
import { SquareClient } from "@/modules/finance/square-client";
import { ToastApiError } from "@/modules/finance/toast-client";
import {
  posClientFor,
  removeToastConnection,
  saveToastConnection,
  syncSummary,
  syncToast,
  toastConnectionInfo,
  toastSettingsFor,
  type SyncDayResult,
} from "@/modules/finance/toast-sync";

export type ToastState = {
  error?: string;
  done?: string;
  days?: SyncDayResult[];
  /** Square's locations, listed after a test, so their IDs can be copied into 2. Locations. */
  locations?: { id: string; name: string; active: boolean }[];
};

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * Saves 2. Locations (admins and owners): each row's location name and POS location ID.
 * New names create locations; a removed row only unlinks its location (see pos-locations.ts).
 */
export async function saveToastShops(_prev: ToastState, form: FormData): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id },
    include: { locations: { where: { archivedAt: null }, select: { id: true, name: true, toastGuid: true } } },
  });
  if (!entity) return { error: "Company not found." };
  const all = (k: string) => form.getAll(k).map(String);
  const ids = all("locationId");
  const names = all("locationName");
  const posIds = all("posId");
  if (names.length !== ids.length || posIds.length !== ids.length || ids.length > 200) return { error: "Reload the page and try again." };
  const plan = planLocations(
    ids.map((id, i) => ({ id, name: names[i], posId: posIds[i] })),
    entity.locations,
  );
  if ("error" in plan) return { error: plan.error };
  if (plan.updates.length === 0 && plan.creates.length === 0) return { done: "Nothing changed." };

  // A POS location ID can belong to one location only within this organization (any of its
  // companies). Other organizations are never looked at: each fetches with its own credentials.
  const touched = plan.updates.map((u) => u.id);
  const wanted = [...plan.updates, ...plan.creates].map((c) => c.toastGuid).filter((g): g is string => g !== null);
  const taken = wanted.length
    ? await db.location.findFirst({
        where: { toastGuid: { in: wanted }, id: { notIn: touched }, entity: { organizationId: ctx.organization.id } },
        select: { entityId: true },
      })
    : null;
  if (taken) return { error: "One of those POS location IDs is already linked to another location." };
  // Location names are unique within a company, archived ones included.
  const newNames = [...plan.creates.map((c) => c.name), ...plan.updates.filter((u) => u.name !== u.before.name).map((u) => u.name)];
  if (newNames.length) {
    const archived = await db.location.findFirst({
      where: { entityId: entity.id, archivedAt: { not: null }, name: { in: newNames, mode: "insensitive" } },
      select: { name: true },
    });
    if (archived) return { error: `There is an archived location called ${archived.name}. Pick another name.` };
  }
  // Unlink first, so an ID can move from one location to another in one save.
  const order = [...plan.updates].sort((a, b) => Number(a.toastGuid !== null) - Number(b.toastGuid !== null));
  await db.$transaction(async (tx) => {
    for (const u of order) {
      await tx.location.update({ where: { id: u.id }, data: { name: u.name, toastGuid: u.toastGuid } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "update",
        objectType: "Location",
        objectId: u.id,
        before: u.before,
        after: { name: u.name, toastGuid: u.toastGuid },
      });
    }
    for (const c of plan.creates) {
      const made = await tx.location.create({ data: { entityId: entity.id, name: c.name, toastGuid: c.toastGuid } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "create",
        objectType: "Location",
        objectId: made.id,
        after: { name: c.name, toastGuid: c.toastGuid },
      });
    }
  });
  refresh();
  const parts = [
    plan.creates.length ? `added ${plan.creates.length}` : "",
    plan.updates.length ? `updated ${plan.updates.length}` : "",
  ].filter(Boolean);
  const text = parts.join(", ");
  return { done: `Saved: ${text} location${plan.creates.length + plan.updates.length === 1 ? "" : "s"}.` };
}

/**
 * Saves this organization's Toast API details (admins and owners). The client ID and secret
 * are encrypted and never shown again; leaving them empty keeps the saved ones.
 */
export async function saveToastSettings(_prev: ToastState, form: FormData): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const text = (k: string) => String(form.get(k) ?? "");
  const existing = await toastConnectionInfo(ctx.organization.id);
  const provider = text("provider") === "SQUARE" ? "SQUARE" : "TOAST";
  const read = readToastConnection(
    {
      provider,
      apiHost: text("apiHost"),
      clientId: text("clientId"),
      clientSecret: text("clientSecret"),
      accessToken: text("accessToken"),
      timeZone: text("timeZone"),
    },
    // Saved credentials count only for the same kind of POS.
    { hasCredentials: existing !== null && existing.provider === provider },
    // A test Toast on this computer (http://127.0.0.1) only in development, never online.
    { allowLocal: process.env.NODE_ENV !== "production" },
  );
  if ("error" in read) return { error: read.error };
  const result = await saveToastConnection({ organizationId: ctx.organization.id, actorId: ctx.user.id, values: read.values });
  if ("error" in result) return { error: result.error };
  refresh();
  return { done: "Saved. Click Test connection to check the POS accepts them." };

}

/** Deletes this organization's Toast API details (admins and owners). */
export async function removeToastSettings(): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const removed = await removeToastConnection(ctx.organization.id, ctx.user.id);
  refresh();
  return removed ? { done: "Removed. Augustan no longer fetches from the POS." } : { done: "Nothing was saved." };
}

/**
 * Signs in to the POS with the saved details, to check they work (admins and owners). For Square
 * it also lists the locations, so their IDs can be copied into 2. Locations.
 */
export async function testToastConnection(): Promise<ToastState> {
  const ctx = await requireRole("ADMIN");
  const settings = await toastSettingsFor(ctx.organization.id);
  if ("problem" in settings) return { error: settings.problem };
  const client = posClientFor(settings);
  try {
    if (client instanceof SquareClient) {
      const found = await client.locations();
      const locations = found
        .filter((l): l is typeof l & { id: string } => typeof l.id === "string")
        .map((l) => ({ id: l.id, name: String(l.name ?? "(no name)"), active: l.status !== "INACTIVE" }));
      return {
        done: `Connected: Square accepted the access token and has ${locations.length} location${locations.length === 1 ? "" : "s"}.`,
        locations,
      };
    }
    await client.check();
  } catch (error) {
    if (error instanceof ToastApiError) return { error: error.message };
    throw error;
  }
  return { done: "Connected: the POS accepted the credentials." };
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

/**
 * Seconds one backfill request may spend on Toast. The page allows 60 (maxDuration, within
 * Vercel Hobby's limit); the rest is margin for signing in, the books and the answer.
 */
const BACKFILL_BUDGET_MS = 40_000;

/** The chunks for "Backfill last 2 years", where the shops are (newest first). */
export async function planToastBackfill(): Promise<{ chunks: { from: string; to: string }[] } | { error: string }> {
  const ctx = await requireRole("MEMBER");
  const settings = await toastSettingsFor(ctx.organization.id);
  if ("problem" in settings) return { error: settings.problem };
  return { chunks: backfillChunks(todayIn(settings.timeZone)) };
}

/** Fetches one backfill chunk (or the rest of it, from `resume`), within the time budget. */
export async function backfillToastChunk(input: {
  entityId: string;
  from: string;
  to: string;
  resume?: string;
}): Promise<ChunkAnswer> {
  const ctx = await requireRole("MEMBER");
  const empty = { recorded: 0, already: 0, closed: 0, skipped: 0 };
  if (!isDate(input.from) || !isDate(input.to) || input.to < input.from) return { ...empty, error: "Those dates can't be read." };
  if (input.resume !== undefined && !/^[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}$/.test(input.resume)) {
    return { ...empty, error: "Start the backfill again." };
  }
  const result = await syncToast({
    organizationId: ctx.organization.id,
    entityId: input.entityId,
    actorId: ctx.user.id,
    from: input.from,
    to: input.to,
    deadline: Date.now() + BACKFILL_BUDGET_MS,
    resume: input.resume,
  });
  const n = (s: string) => result.days.filter((d) => d.status === s).length;
  return {
    recorded: n("recorded"),
    already: n("already"),
    closed: n("closed"),
    skipped: n("skipped"),
    leftOut: result.days.filter((d) => d.status === "skipped").map((d) => ({ shop: d.shop, date: d.date, detail: d.detail ?? "" })),
    ...(result.resume ? { resume: result.resume } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
}
