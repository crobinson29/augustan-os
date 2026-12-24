import "server-only";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { parseEntryDate } from "./journal";
import { posAccounts, posDayLines, type PosDay } from "./pos-import";
import { postEntry, PostingError } from "./post-entry";
import { typeOfGroup } from "./accounts";
import { salesCoverage } from "./sales-coverage";
import { appKey, open, seal } from "@/lib/secret-box";
import {
  addDays,
  datesFrom,
  pairsToDo,
  todayIn,
  toastDayProblem,
  type PosProviderName,
  type PosSettings,
  type ToastConnectionValues,
} from "./toast-api";
import { SquareClient } from "./square-client";
import { ToastApiError, ToastClient, ToastTimeUp, type PosSource } from "./toast-client";

/**
 * Fetches each linked shop's sales from Toast, one business day at a time, and records each
 * shop-day as one entry, exactly like a POS Daily Summary file (same accounts, same ref
 * "pos:<shop>:<date>"), so a day is never in twice whichever way it came in.
 */

/** At most this many days per run (a month); the nightly run fetches only what's missing. */
export const MAX_SYNC_DAYS = 31;

/**
 * Without dates, look back at most this many days: days missing since then (a closed season,
 * a day left out) don't pile up night after night. Older days: choose the dates.
 */
export const AUTO_SYNC_DAYS = 14;

export type SyncDayResult = {
  shop: string;
  date: string;
  /** closed: Toast has no sales that day; skipped: left out, with the reason. */
  status: "recorded" | "already" | "closed" | "skipped";
  detail?: string;
};
export type SyncResult = {
  days: SyncDayResult[];
  error?: string;
  /** Set when the time ran out: "<locationId>:<date>" to carry on from in a new request. */
  resume?: string;
};

// ─── The organization's connection, typed in on its Toast tab ───────────────

/** What sealed credentials are for (each purpose gets its own key). */
const CREDENTIALS_PURPOSE = "toast-credentials";

/** Encrypts the client ID and secret for one organization (only it can open them). */
export function sealToastCredentials(organizationId: string, c: { clientId: string; clientSecret: string }): string {
  return seal(JSON.stringify(c), appKey(CREDENTIALS_PURPOSE), organizationId);
}

/** Encrypts a Square access token for one organization. */
function sealSquareToken(organizationId: string, accessToken: string): string {
  return seal(JSON.stringify({ accessToken }), appKey(CREDENTIALS_PURPOSE), organizationId);
}

type Credentials = { clientId: string; clientSecret: string } | { accessToken: string };

function openCredentials(organizationId: string, sealed: string): Credentials | null {
  const plain = open(sealed, appKey(CREDENTIALS_PURPOSE), organizationId);
  if (!plain) return null;
  const c = JSON.parse(plain) as { clientId?: unknown; clientSecret?: unknown; accessToken?: unknown };
  if (typeof c.accessToken === "string") return { accessToken: c.accessToken };
  return typeof c.clientId === "string" && typeof c.clientSecret === "string"
    ? { clientId: c.clientId, clientSecret: c.clientSecret }
    : null;
}

/** What Settings → POS Connection shows about the saved connection (never the credentials themselves). */
export type ToastConnectionInfo = {
  provider: PosProviderName;
  apiHost: string;
  clientIdHint: string;
  timeZone: string;
  updatedAt: Date;
};

export async function toastConnectionInfo(organizationId: string): Promise<ToastConnectionInfo | null> {
  return db.toastConnection.findUnique({
    where: { organizationId },
    select: { provider: true, apiHost: true, clientIdHint: true, timeZone: true, updatedAt: true },
  });
}

/** The organization's POS settings, or why they can't be used. */
export async function toastSettingsFor(organizationId: string): Promise<PosSettings | { problem: string }> {
  const row = await db.toastConnection.findUnique({ where: { organizationId } });
  if (!row) return { problem: "Not connected yet: enter the POS details under 1. Connection." };
  const credentials = openCredentials(organizationId, row.credentials);
  const unreadable = "The saved POS credentials can't be read (the app's secret was changed): enter them again.";
  if (row.provider === "SQUARE") {
    if (!credentials || !("accessToken" in credentials)) return { problem: unreadable };
    return { provider: "SQUARE", host: row.apiHost, timeZone: row.timeZone, accessToken: credentials.accessToken };
  }
  if (!credentials || !("clientId" in credentials)) return { problem: unreadable };
  return { provider: "TOAST", host: row.apiHost, timeZone: row.timeZone, ...credentials };
}

/** The client for the organization's kind of POS. */
export function posClientFor(settings: PosSettings): ToastClient | SquareClient {
  return settings.provider === "SQUARE" ? new SquareClient(settings) : new ToastClient(settings);
}

/**
 * Saves the connection typed in on the Toast tab (checked by readToastConnection). A null
 * client ID or secret keeps the saved one. Audited without the ID or secret.
 */
export async function saveToastConnection(input: {
  organizationId: string;
  actorId: string;
  values: ToastConnectionValues;
}): Promise<{ error: string } | { saved: true }> {
  const { organizationId, actorId, values } = input;
  const row = await db.toastConnection.findUnique({ where: { organizationId } });
  // Saved credentials are kept only for the same kind of POS.
  const old = row && row.provider === values.provider ? openCredentials(organizationId, row.credentials) : null;
  let credentials: string;
  let hint: string;
  let changed: Record<string, boolean>;
  if (values.provider === "SQUARE") {
    const accessToken = values.accessToken ?? (old && "accessToken" in old ? old.accessToken : null);
    if (!accessToken) return { error: "Paste the production access token from Square's Developer Console." };
    credentials = sealSquareToken(organizationId, accessToken);
    hint = accessToken.slice(-4);
    changed = { tokenChanged: values.accessToken !== null && !(old && "accessToken" in old && old.accessToken === values.accessToken) };
  } else {
    const before = old && "clientId" in old ? old : null;
    const clientId = values.clientId ?? before?.clientId;
    const clientSecret = values.clientSecret ?? before?.clientSecret;
    if (!clientId || !clientSecret) return { error: "Type both the client ID and the client secret." };
    credentials = sealToastCredentials(organizationId, { clientId, clientSecret });
    hint = clientId.slice(-4);
    changed = {
      clientIdChanged: values.clientId !== null && values.clientId !== before?.clientId,
      secretChanged: values.clientSecret !== null && values.clientSecret !== before?.clientSecret,
    };
  }
  const data = {
    provider: values.provider,
    apiHost: values.apiHost,
    timeZone: values.timeZone,
    credentials,
    clientIdHint: hint,
    updatedById: actorId,
  };
  await db.$transaction(async (tx) => {
    const saved = await tx.toastConnection.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: row ? "update" : "create",
      objectType: "PosConnection",
      objectId: saved.id,
      before: row
        ? { kind: posKind(row.provider), apiHost: row.apiHost, timeZone: row.timeZone, credentialsEnding: row.clientIdHint }
        : undefined,
      after: {
        kind: posKind(data.provider),
        apiHost: data.apiHost,
        timeZone: data.timeZone,
        credentialsEnding: data.clientIdHint,
        ...changed,
      },
    });
  });
  return { saved: true };
}

/** How audits name the kind of POS (the client-ID kind is never named). */
const posKind = (p: PosProviderName) => (p === "SQUARE" ? "Square" : "Client ID and secret");

/** Deletes the organization's Toast connection (the shops keep their restaurant IDs). */
export async function removeToastConnection(organizationId: string, actorId: string): Promise<boolean> {
  const row = await db.toastConnection.findUnique({ where: { organizationId } });
  if (!row) return false;
  await db.$transaction(async (tx) => {
    await tx.toastConnection.delete({ where: { id: row.id } });
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: "delete",
      objectType: "PosConnection",
      objectId: row.id,
      before: { kind: posKind(row.provider), apiHost: row.apiHost, timeZone: row.timeZone, credentialsEnding: row.clientIdHint },
    });
  });
  return true;
}

/** Organizations with a saved Toast connection (for the nightly fetch). */
export async function connectedOrganizations(): Promise<string[]> {
  const rows = await db.toastConnection.findMany({ select: { organizationId: true } });
  return rows.map((r) => r.organizationId);
}

/** The day after the newest day with sales in the books for any linked shop, or yesterday. */
async function firstMissingDay(entityId: string, locationIds: string[], yesterday: string): Promise<string> {
  const newest = await db.journalEntry.findFirst({
    where: {
      entityId,
      OR: locationIds.flatMap((id) => [
        { externalRef: { startsWith: `pos:${id}:` } },
        { externalRef: { startsWith: `toast:${id}:` } },
        { externalRef: { startsWith: `toast-month:${id}:` } },
        { externalRef: { startsWith: `toast-sum:${id}:` } },
      ]),
    },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  if (!newest) return yesterday;
  const next = addDays(newest.date.toISOString().slice(0, 10), 1);
  return next > yesterday ? yesterday : next;
}

type SyncInput = Parameters<typeof syncToastOnce>[0];

/**
 * Fetches the POS sales (see syncToastOnce) and keeps the company's sync status for
 * Settings → Connections: when a fetch last worked, the newest day it covered, the last error.
 */
export async function syncToast(input: SyncInput): Promise<SyncResult> {
  const result = await syncToastOnce(input);
  const entity = await db.entity.findFirst({ where: { id: input.entityId, organizationId: input.organizationId }, select: { id: true } });
  if (!entity) return result;
  const now = new Date();
  if (result.error) {
    const error = result.error.slice(0, 500);
    await db.posSyncStatus.upsert({ where: { entityId: entity.id }, create: { entityId: entity.id, lastErrorAt: now, lastError: error }, update: { lastErrorAt: now, lastError: error } });
    return result;
  }
  const newest = result.days.reduce<string | null>((m, d) => (m === null || d.date > m ? d.date : m), null);
  const before = await db.posSyncStatus.findUnique({ where: { entityId: entity.id }, select: { lastSuccessThrough: true } });
  const kept = before?.lastSuccessThrough ?? null;
  const through = newest && (!kept || newest > kept.toISOString().slice(0, 10)) ? new Date(`${newest}T00:00:00Z`) : kept;
  await db.posSyncStatus.upsert({ where: { entityId: entity.id }, create: { entityId: entity.id, lastSuccessAt: now, lastSuccessThrough: through }, update: { lastSuccessAt: now, lastSuccessThrough: through } });
  return result;
}

async function syncToastOnce(input: {
  organizationId: string;
  entityId: string;
  actorId: string;
  /** Leave out to fetch from the first missing day. */
  from?: string;
  /** Leave out for yesterday (where the shops are). Never today or later: the day isn't over. */
  to?: string;
  /** Injected in tests. */
  client?: PosSource;
  /** Epoch ms: stop before this and say where to carry on (see SyncResult.resume). */
  deadline?: number;
  /** Carry on from here (an earlier result's `resume`). */
  resume?: string;
}): Promise<SyncResult> {
  const settings = await toastSettingsFor(input.organizationId);
  if ("problem" in settings) return { days: [], error: settings.problem };
  const entity = await db.entity.findFirst({
    where: { id: input.entityId, organizationId: input.organizationId, archivedAt: null },
    include: {
      accounts: { where: { archivedAt: null }, select: { id: true, code: true } },
      locations: { where: { archivedAt: null, toastGuid: { not: null } }, select: { id: true, name: true, toastGuid: true } },
    },
  });
  if (!entity) return { days: [], error: "Company not found." };
  if (entity.locations.length === 0) return { days: [], error: "No location is linked yet: add each location's POS location ID under 2. Locations." };
  const needed = [posAccounts.card, posAccounts.cash, posAccounts.giftCards, posAccounts.sales, posAccounts.tax, posAccounts.tips];
  const missing = needed.filter((c) => !entity.accounts.some((a) => a.code === c));
  if (missing.length > 0) return { days: [], error: `The POS connection needs accounts ${needed.join(", ")}. Missing: ${missing.join(", ")}.` };

  const yesterday = addDays(todayIn(settings.timeZone), -1);
  const to = input.to && input.to < yesterday ? input.to : yesterday;
  const earliestAuto = addDays(yesterday, -(AUTO_SYNC_DAYS - 1));
  const from =
    input.from ??
    ((d) => (d < earliestAuto ? earliestAuto : d))(await firstMissingDay(entity.id, entity.locations.map((l) => l.id), yesterday));
  const dates = datesFrom(from, to);
  if (dates.length === 0) return { days: [] };
  if (dates.length > MAX_SYNC_DAYS) {
    return { days: [], error: `That's ${dates.length} days; fetch at most ${MAX_SYNC_DAYS} at a time.` };
  }

  const client = input.client ?? posClientFor(settings);
  if (input.deadline !== undefined) client.deadline = input.deadline;
  const covered = await salesCoverage(
    entity.id,
    entity.locations.flatMap((l) => dates.map((date) => ({ locationId: l.id, date }))),
  );
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  const days: SyncDayResult[] = [];
  let current = "";
  try {
    for (const { shop, date } of pairsToDo(entity.locations, dates, input.resume)) {
      {
        current = `${shop.id}:${date}`;
        if (covered(shop.id, date)) {
          days.push({ shop: shop.name, date, status: "already" });
          continue;
        }
        const total = await client.dayTotals(shop.toastGuid!, date);
        if (total.orders === 0 && total.refunds === 0n) {
          days.push({ shop: shop.name, date, status: "closed" });
          continue;
        }
        const problem = toastDayProblem(total);
        if (problem) {
          days.push({ shop: shop.name, date, status: "skipped", detail: problem });
          continue;
        }
        const day: PosDay = { ...total, date, locationName: shop.name, rows: total.orders, overShort: total.difference };
        await db.$transaction(async (tx) => {
          if (day.overShort !== 0n && !byCode.has(posAccounts.overShort)) {
            byCode.set(posAccounts.overShort, await addOverShort(tx, input.organizationId, entity.id, input.actorId));
          }
          await postEntry(tx, {
            organizationId: input.organizationId,
            entityId: entity.id,
            date: parseEntryDate(date)!,
            memo: `POS sales (automatic), ${shop.name} (${total.orders} orders)`,
            kind: "MONEY_IN",
            source: "POS_IMPORT",
            lines: posDayLines(day).map((l) => ({
              accountId: byCode.get(l.code)!,
              locationId: shop.id,
              debit: l.debit,
              credit: l.credit,
            })),
            actorId: input.actorId,
            externalRef: `pos:${shop.id}:${date}`,
          });
          // The order count isn't money, so it isn't in the books: kept for the Daily flash.
          const day0 = parseEntryDate(date)!;
          await tx.salesDayStat.upsert({
            where: { locationId_date: { locationId: shop.id, date: day0 } },
            create: { locationId: shop.id, date: day0, orders: total.orders, source: "pos-link" },
            update: { orders: total.orders, source: "pos-link" },
          });
          // Menu item sales, for theoretical usage (Inventory → Menu items). Not money: never in the books.
          if (total.items?.length) {
            await tx.posItemSale.deleteMany({ where: { locationId: shop.id, date: day0 } });
            await tx.posItemSale.createMany({
              data: total.items.map((i) => ({ locationId: shop.id, date: day0, posItemId: i.posItemId, name: i.name.slice(0, 200), quantityMilli: i.quantityMilli, netCents: i.netCents, source: "pos-link" })),
            });
          }
        });
        days.push({ shop: shop.name, date, status: "recorded", detail: `${total.orders} orders` });
      }
    }
  } catch (error) {
    // Out of time before this shop-day was recorded: the next request starts with it.
    if (error instanceof ToastTimeUp) return { days, resume: current };
    // A failed shop-day was not recorded: `resume` lets a retry start with it.
    if (error instanceof ToastApiError || error instanceof PostingError) return { days, error: error.message, ...(current ? { resume: current } : {}) };
    throw error;
  }
  return { days };
}

async function addOverShort(
  tx: Parameters<Parameters<typeof db.$transaction>[0]>[0],
  organizationId: string,
  entityId: string,
  actorId: string,
) {
  const group = "OPERATING_EXPENSE" as const;
  const account = await tx.ledgerAccount.create({
    data: {
      entityId,
      code: posAccounts.overShort,
      name: "Cash over/short",
      group,
      type: typeOfGroup(group),
      description: "Small differences between what customers paid and what they owed.",
    },
  });
  await recordAudit(tx, {
    organizationId,
    actorId,
    action: "create",
    objectType: "LedgerAccount",
    objectId: account.id,
    after: auditJson(account),
  });
  return account.id;
}

/** One line for the screen or the nightly log. */
export function syncSummary(r: SyncResult): string {
  const n = (s: SyncDayResult["status"]) => r.days.filter((d) => d.status === s).length;
  const parts = [`${n("recorded")} shop-days recorded`];
  if (n("already")) parts.push(`${n("already")} already in`);
  if (n("closed")) parts.push(`${n("closed")} with no sales (closed)`);
  if (n("skipped")) parts.push(`${n("skipped")} left out (see why below)`);
  return parts.join(", ") + "." + (r.error ? ` Stopped: ${r.error}` : "");
}
