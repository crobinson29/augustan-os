import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { parseEntryDate } from "./journal";
import { posAccounts, posDayLines, type PosDay } from "./pos-import";
import { postEntry, PostingError } from "./post-entry";
import { typeOfGroup } from "./accounts";
import { salesCoverage } from "./sales-coverage";
import { addDays, datesFrom, todayIn, toastDayProblem, toastDayTotals, toastSettings, type ToastSettings } from "./toast-api";
import { ToastApiError, ToastClient } from "./toast-client";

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
export type SyncResult = { days: SyncDayResult[]; error?: string };

/** The Toast settings, if they're filled in and belong to this organization. */
export function toastSettingsFor(organizationSlug: string): ToastSettings | { problem: string } {
  const s = toastSettings(process.env);
  if ("missing" in s) return { problem: `Not set up: add ${s.missing.join(", ")} to the .env file, then restart.` };
  if (s.organizationSlug !== organizationSlug) {
    return { problem: "The Toast credentials on this computer belong to another organization." };
  }
  return s;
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

export async function syncToast(input: {
  organizationId: string;
  organizationSlug: string;
  entityId: string;
  actorId: string;
  /** Leave out to fetch from the first missing day. */
  from?: string;
  /** Leave out for yesterday (where the shops are). Never today or later: the day isn't over. */
  to?: string;
  /** Injected in tests. */
  client?: ToastClient;
}): Promise<SyncResult> {
  const settings = toastSettingsFor(input.organizationSlug);
  if ("problem" in settings) return { days: [], error: settings.problem };
  const entity = await db.entity.findFirst({
    where: { id: input.entityId, organizationId: input.organizationId, archivedAt: null },
    include: {
      accounts: { where: { archivedAt: null }, select: { id: true, code: true } },
      locations: { where: { archivedAt: null, toastGuid: { not: null } }, select: { id: true, name: true, toastGuid: true } },
    },
  });
  if (!entity) return { days: [], error: "Company not found." };
  if (entity.locations.length === 0) return { days: [], error: "No shop is linked to Toast yet: add each shop's Toast restaurant ID." };
  const needed = [posAccounts.card, posAccounts.cash, posAccounts.giftCards, posAccounts.sales, posAccounts.tax, posAccounts.tips];
  const missing = needed.filter((c) => !entity.accounts.some((a) => a.code === c));
  if (missing.length > 0) return { days: [], error: `The Toast link needs accounts ${needed.join(", ")}. Missing: ${missing.join(", ")}.` };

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

  const client = input.client ?? new ToastClient(settings);
  const covered = await salesCoverage(
    entity.id,
    entity.locations.flatMap((l) => dates.map((date) => ({ locationId: l.id, date }))),
  );
  const byCode = new Map(entity.accounts.map((a) => [a.code, a.id]));
  const days: SyncDayResult[] = [];
  try {
    for (const shop of entity.locations) {
      for (const date of dates) {
        if (covered(shop.id, date)) {
          days.push({ shop: shop.name, date, status: "already" });
          continue;
        }
        const orders = await client.ordersForDay(shop.toastGuid!, date);
        const refunds = await client.refundsForDay(shop.toastGuid!, date);
        const total = toastDayTotals(orders, refunds);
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
            memo: `Toast sales (from Toast), ${shop.name} (${total.orders} orders)`,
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
        });
        days.push({ shop: shop.name, date, status: "recorded", detail: `${total.orders} orders` });
      }
    }
  } catch (error) {
    if (error instanceof ToastApiError || error instanceof PostingError) return { days, error: error.message };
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
    after: JSON.parse(JSON.stringify(account)),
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
