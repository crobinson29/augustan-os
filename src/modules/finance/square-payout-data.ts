/**
 * Square deposits (payouts), the database side: fetching them for each linked shop and saving them
 * (read-only at Square, nothing posted to the books), and what Bank → Card deposits shows.
 * Rules in square-payouts.ts.
 */
import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { SquareClient } from "./square-client";
import {
  depositStatuses,
  expectedDay,
  LATE_DAYS,
  EARLY_DAYS,
  payoutBreakdown,
  payoutFetchRange,
  readSquarePayouts,
  type DepositStatus,
} from "./square-payouts";
import { ToastApiError, ToastTimeUp } from "./toast-client";
import { toastSettingsFor } from "./toast-sync";

/** Time spent at Square in one request (pages allow 60 s; the nightly job shares its time). */
export const PAYOUT_BUDGET_MS = 35_000;

export type PayoutFetchResult = { saved: number; updated: number; details: number; skipped: number; error?: string; timeUp?: boolean };

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Fetches one company's Square deposits for every shop linked to a Square location: new ones are
 * saved, known ones get their status and arrival date updated, and the details (sales, fees…) are
 * fetched for those that don't have them yet. Records the outcome on the company's POS status.
 */
export async function fetchSquarePayouts(
  organizationId: string,
  entityId: string,
  opts: { deadline?: number; client?: SquareClient; actorId?: string | null } = {},
): Promise<PayoutFetchResult> {
  const result: PayoutFetchResult = { saved: 0, updated: 0, details: 0, skipped: 0 };
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId },
    select: { id: true, currency: true, locations: { where: { archivedAt: null, toastGuid: { not: null } }, select: { id: true, toastGuid: true } } },
  });
  if (!entity) return { ...result, error: "That company isn't in this organization." };
  const settings = await toastSettingsFor(organizationId);
  if ("problem" in settings) return { ...result, error: settings.problem };
  if (settings.provider !== "SQUARE") return { ...result, error: "Deposits can be fetched from Square only." };
  if (entity.locations.length === 0) return { ...result, error: "No shop is linked to a Square location yet (Settings → Connections → 2. Locations)." };

  const client = opts.client ?? new SquareClient(settings);
  client.deadline = opts.deadline ?? Date.now() + PAYOUT_BUDGET_MS;
  try {
    for (const shop of entity.locations) {
      const newest = await db.posPayout.findFirst({ where: { entityId, locationId: shop.id }, orderBy: { madeAt: "desc" }, select: { madeAt: true } });
      const range = payoutFetchRange(new Date(), newest?.madeAt ?? null);
      const read = readSquarePayouts(await client.payouts(shop.toastGuid!, range.begin, range.end), entity.currency);
      result.skipped += read.skipped;
      for (const p of read.payouts) {
        const data = {
          status: p.status,
          amount: p.amount,
          arrivalDate: p.arrivalDate ? day(p.arrivalDate) : null,
          madeAt: p.createdAt,
          endToEndId: p.endToEndId,
          posLocationId: p.locationId,
          locationId: shop.id,
        };
        const before = await db.posPayout.findUnique({ where: { entityId_externalId: { entityId, externalId: p.id } }, select: { id: true } });
        await db.posPayout.upsert({ where: { entityId_externalId: { entityId, externalId: p.id } }, create: { entityId, externalId: p.id, ...data }, update: data });
        if (before) result.updated++;
        else result.saved++;
      }
    }
    // Details for deposits that don't have them yet, newest first.
    const missing = await db.posPayout.findMany({ where: { entityId, detailsAt: null }, orderBy: { madeAt: "desc" }, take: 200, select: { id: true, externalId: true } });
    for (const m of missing) {
      const b = payoutBreakdown(await client.payoutEntries(m.externalId));
      // No entries at all: the breakdown stays unknown (shown as "–"), never as zeros.
      const known = b.entries > 0;
      await db.posPayout.update({
        where: { id: m.id },
        data: known
          ? { sales: b.sales, refunds: b.refunds, fees: b.fees, disputes: b.disputes, other: b.other, entriesNet: b.net, detailsAt: new Date() }
          : { detailsAt: new Date() },
      });
      result.details++;
    }
    await db.posSyncStatus.upsert({
      where: { entityId },
      create: { entityId, payoutsFetchedAt: new Date() },
      update: { payoutsFetchedAt: new Date() },
    });
    await auditFetch(organizationId, entityId, opts.actorId ?? null, result);
    return result;
  } catch (error) {
    if (error instanceof ToastTimeUp) {
      await auditFetch(organizationId, entityId, opts.actorId ?? null, result);
      return { ...result, timeUp: true };
    }
    if (error instanceof ToastApiError) {
      await auditFetch(organizationId, entityId, opts.actorId ?? null, result);
      await db.posSyncStatus.upsert({
        where: { entityId },
        create: { entityId, payoutsErrorAt: new Date(), payoutsError: error.message },
        update: { payoutsErrorAt: new Date(), payoutsError: error.message },
      });
      return { ...result, error: error.message };
    }
    throw error;
  }
}

/** Records what a fetch saved (counts only), when it saved anything. */
async function auditFetch(organizationId: string, entityId: string, actorId: string | null, r: PayoutFetchResult) {
  if (!r.saved && !r.details) return;
  await recordAudit(db, {
    organizationId,
    actorId,
    action: "create",
    objectType: "PosPayout",
    objectId: entityId,
    after: { newDeposits: r.saved, checkedAgain: r.updated, detailsFetched: r.details, leftOut: r.skipped },
  });
}

/** One line for the screen or the nightly log. */
export function payoutSummary(r: PayoutFetchResult): string {
  const parts = [`${r.saved} new deposit${r.saved === 1 ? "" : "s"}`, `${r.updated} checked again`];
  if (r.details) parts.push(`details for ${r.details}`);
  if (r.skipped) parts.push(`${r.skipped} left out (another currency or unreadable)`);
  return parts.join(", ") + "." + (r.timeUp ? " Ran out of time: fetch again to get the rest." : "") + (r.error ? ` Stopped: ${r.error}` : "");
}

/** Whether the organization's POS is Square (deposits can be fetched). */
export async function hasSquare(organizationId: string): Promise<boolean> {
  const row = await db.toastConnection.findUnique({ where: { organizationId }, select: { provider: true } });
  return row?.provider === "SQUARE";
}

/** Bank accounts (1000–1099) a deposit can land in. */
const isBank = (code: string) => /^10\d\d$/.test(code);

export type DepositRow = {
  id: string;
  shop: string | null;
  status: string;
  amount: bigint;
  madeOn: string;
  expected: string;
  breakdown: { sales: bigint; refunds: bigint; fees: bigint; disputes: bigint; other: bigint; net: bigint } | null;
  where: DepositStatus;
};

/** Bank → Card deposits: the company's deposits made in the last `days` days, each with where it stands. */
export async function loadDeposits(organizationId: string, entityId: string, today: string, days = 60) {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId }, select: { id: true, currency: true } });
  if (!entity) return null;
  const since = new Date(day(today).getTime() - days * 86_400_000);
  const [payouts, status, square] = await Promise.all([
    db.posPayout.findMany({ where: { entityId, madeAt: { gte: since } }, orderBy: { madeAt: "desc" }, include: { location: { select: { name: true } } } }),
    db.posSyncStatus.findUnique({ where: { entityId }, select: { payoutsFetchedAt: true, payoutsError: true, payoutsErrorAt: true } }),
    hasSquare(organizationId),
  ]);
  const plain = payouts.map((p) => ({ id: p.id, amount: p.amount, status: p.status, createdAt: p.madeAt, arrivalDate: p.arrivalDate ? dayText(p.arrivalDate) : null }));
  let statuses = new Map<string, DepositStatus>();
  if (plain.length) {
    const days = plain.map((p) => expectedDay(p)).sort();
    const from = new Date(day(days[0]).getTime() - EARLY_DAYS * 86_400_000);
    const to = new Date(day(days[days.length - 1]).getTime() + LATE_DAYS * 86_400_000);
    const amounts = [...new Set(plain.map((p) => p.amount))];
    const bankAccounts = (await db.ledgerAccount.findMany({ where: { entityId }, select: { id: true, code: true } })).filter((a) => isBank(a.code)).map((a) => a.id);
    const [bookRows, queueRows] = await Promise.all([
      db.journalLine.findMany({
        where: { accountId: { in: bankAccounts }, entry: { entityId, date: { gte: from, lte: to }, reversesId: null, reversedBy: { is: null } } },
        select: { debit: true, credit: true, entry: { select: { id: true, number: true, date: true } } },
      }),
      db.importedLine.findMany({ where: { entityId, status: "PENDING", accountId: { in: bankAccounts }, date: { gte: from, lte: to }, amount: { in: amounts } }, select: { id: true, date: true, amount: true } }),
    ]);
    const booked = bookRows
      .map((r) => ({ id: `${r.entry.id}:${r.debit}:${r.credit}`, entryId: r.entry.id, number: r.entry.number, date: dayText(r.entry.date), amount: r.debit - r.credit }))
      .filter((r) => amounts.includes(r.amount));
    const queued = queueRows.map((r) => ({ id: r.id, date: dayText(r.date), amount: r.amount }));
    statuses = depositStatuses(plain, booked, queued, today);
  }
  const rows: DepositRow[] = payouts.map((p) => ({
    id: p.id,
    shop: p.location?.name ?? null,
    status: p.status,
    amount: p.amount,
    madeOn: dayText(p.madeAt),
    expected: expectedDay({ arrivalDate: p.arrivalDate ? dayText(p.arrivalDate) : null, createdAt: p.madeAt }),
    breakdown:
      p.detailsAt && p.entriesNet !== null
        ? { sales: p.sales ?? 0n, refunds: p.refunds ?? 0n, fees: p.fees ?? 0n, disputes: p.disputes ?? 0n, other: p.other ?? 0n, net: p.entriesNet }
        : null,
    where: statuses.get(p.id) ?? { kind: "on_the_way" },
  }));
  return { currency: entity.currency, rows, status, square, days };
}

/** Deposits that could match Review queue lines dated from..to (wider by the matching window). */
export async function payoutsNear(entityId: string, from: string, to: string) {
  const rows = await db.posPayout.findMany({
    where: { entityId, status: { not: "FAILED" }, madeAt: { gte: new Date(day(from).getTime() - (LATE_DAYS + 7) * 86_400_000), lte: new Date(day(to).getTime() + 86_400_000 * (EARLY_DAYS + 1)) } },
    select: { id: true, amount: true, status: true, madeAt: true, arrivalDate: true, locationId: true, location: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    amount: r.amount,
    status: r.status,
    createdAt: r.madeAt,
    arrivalDate: r.arrivalDate ? dayText(r.arrivalDate) : null,
    locationId: r.locationId,
    shopName: r.location?.name ?? null,
  }));
}
