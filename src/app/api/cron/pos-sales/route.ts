import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { currentMaintenance } from "@/lib/maintenance-data";
import { organizationHas } from "@/modules/billing/billing-data";
import { processPriceMoves } from "@/modules/billing/pricing-data";
import { stripeClient } from "@/modules/billing/stripe-client";
import { connectedOrganizations, syncSummary, syncToast } from "@/modules/finance/toast-sync";
import { runSummary } from "@/modules/operations/bills";
import { runRecurringBills } from "@/modules/operations/recurring-bills";
import { checkOpenCheckouts } from "@/modules/operations/pay-link-data";
import { fetchAllBankFeeds } from "@/modules/bookkeeping/bank-feed-data";
import { fetchSquarePayouts, hasSquare, payoutSummary } from "@/modules/finance/square-payout-data";

/**
 * The nightly POS sales fetch (skipped while the site shows "Updating"). Vercel's scheduler (vercel.json "crons") calls this address with
 * "Authorization: Bearer <CRON_SECRET>"; anything else gets 401. There's no signed-in person:
 * it fetches for every organization that saved a Toast connection on its Toast tab, each one
 * recorded as done by that organization's first owner, and only with its own credentials.
 * It also makes the recurring bills that have come due (acting as the first owner too).
 */
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) return false; // switched off until a long secret is set
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  if ((await currentMaintenance()) === "updating") {
    return Response.json({ skipped: "The site is updating; the next nightly run will catch up." });
  }
  const started = Date.now();
  const results: { organization: string; results: string[] }[] = [];
  for (const organizationId of await connectedOrganizations()) {
    const org = await db.organization.findUnique({ where: { id: organizationId }, select: { id: true, slug: true } });
    if (!org) continue;
    if (!(await organizationHas(org.id, "finance"))) {
      results.push({ organization: org.slug, results: ["Skipped: Finance is locked (no active subscription)."] });
      continue;
    }
    const owner = await db.membership.findFirst({
      where: { organizationId: org.id, role: "OWNER" },
      orderBy: { createdAt: "asc" },
      select: { userId: true },
    });
    if (!owner) {
      results.push({ organization: org.slug, results: ["The organization has no owner."] });
      continue;
    }
    const entities = await db.entity.findMany({
      where: { organizationId: org.id, archivedAt: null, locations: { some: { toastGuid: { not: null }, archivedAt: null } } },
      select: { id: true },
    });
    const done: string[] = [];
    const square = await hasSquare(org.id);
    for (const e of entities) {
      const r = await syncToast({ organizationId: org.id, entityId: e.id, actorId: owner.userId });
      done.push(syncSummary(r));
      // Square's deposits too (read-only), within what's left of the run's time.
      const left = started + 50_000 - Date.now();
      if (square && left > 5_000) {
        const p = await fetchSquarePayouts(org.id, e.id, { deadline: Date.now() + Math.min(left, 20_000), actorId: null });
        done.push(`Deposits: ${payoutSummary(p)}`);
      }
    }
    results.push({ organization: org.slug, results: done });
  }
  // Recurring bills that have come due, for every organization that has any.
  const today = new Date();
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const withRecurring = await db.organization.findMany({
    where: { entities: { some: { recurringBills: { some: { pausedAt: null, nextDate: { lte: day } } } } } },
    select: { id: true, slug: true },
  });
  for (const org of withRecurring) {
    if (!(await organizationHas(org.id, "finance"))) continue;
    const owner = await db.membership.findFirst({
      where: { organizationId: org.id, role: "OWNER" },
      orderBy: { createdAt: "asc" },
      select: { userId: true },
    });
    if (!owner) continue;
    results.push({ organization: org.slug, results: [runSummary(await runRecurringBills(org.id, owner.userId, day))] });
  }
  // Bank feeds (SimpleFIN): new transactions into each company's Review queue, while time allows.
  const feeds = await fetchAllBankFeeds(today.toISOString().slice(0, 10), started + 45_000, (id) => organizationHas(id, "finance")).catch((e) => [
    e instanceof Error ? e.message : "failed",
  ]);
  if (feeds.length) results.push({ organization: "all", results: feeds.map((f) => `Bank feed: ${f}`) });
  // Invoice pay links: payments customers made without coming back to the pay page.
  const pay = await checkOpenCheckouts(new Date()).catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
  results.push({ organization: "all", results: [`Online invoice payments: ${JSON.stringify(pay)}`] });
  // Division price changes the platform admin applied: notices, then the move at renewal.
  const stripe = stripeClient();
  if (stripe) {
    const p = await processPriceMoves(stripe).catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
    results.push({ organization: "platform", results: [`Price moves: ${JSON.stringify(p)}`] });
  }
  return Response.json({ ok: true, results });
}
