// Platform admin → pricing: the database side. Pure rules in pricing.ts. Only platform admins
// reach these (src/lib/platform-admin.ts); they work across organizations on purpose.
import "server-only";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { parseMoney } from "@/lib/money";
import type { CurrentUser } from "@/lib/session";
import type { DivisionStatus, PriceMoveStatus } from "@/generated/prisma/enums";
import { OPEN_STATUSES } from "./billing";
import { newStripePrice } from "./billing-data";
import { effectiveRenewal, moveDueNow, priceFromCosts, priceNotice, profitAt, readCostLine, type PriceCalc } from "./pricing";
import { stripeClient, type StripeClient } from "./stripe-client";

const parseCents = (s: string) => parseMoney(s.replace(/[$,\s]/g, ""), "USD").amount;

export type DivisionPricing = {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: DivisionStatus;
  homePath: string;
  sortOrder: number;
  currentCents: bigint | null;
  stripePriceId: string | null;
  costLines: { id: string; kind: string; label: string; monthlyCents: bigint }[];
  pilots: number;
  calc: PriceCalc;
  atCurrent: ReturnType<typeof profitAt> | null;
  atCalculated: ReturnType<typeof profitAt>;
  history: { id: string; appliedAt: Date; oldCents: bigint | null; newCents: bigint; costCents: bigint; subscribers: number; stripePriceId: string | null; by: string; moves: Partial<Record<PriceMoveStatus, number>> }[];
};

/** Every division with its costs, paying subscribers, the rule's price and the price history. */
export async function loadPricing(): Promise<DivisionPricing[]> {
  const [divisions, pilots] = await Promise.all([
    db.division.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        costLines: { orderBy: { createdAt: "asc" } },
        subscriptions: { where: { status: { in: [...OPEN_STATUSES] }, organization: { pilot: false } }, select: { id: true } },
        prices: { orderBy: { appliedAt: "desc" }, take: 20, include: { moves: { select: { status: true } } } },
      },
    }),
    db.organization.count({ where: { pilot: true } }),
  ]);
  const adminIds = [...new Set(divisions.flatMap((d) => d.prices.map((p) => p.appliedById)))];
  const admins = new Map((await db.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return divisions.map((d) => {
    const total = d.costLines.reduce((s, l) => s + l.monthlyCents, 0n);
    const subscribers = d.subscriptions.length;
    const calc = priceFromCosts(total, subscribers);
    return {
      id: d.id,
      slug: d.slug,
      name: d.name,
      description: d.description,
      status: d.status,
      homePath: d.homePath,
      sortOrder: d.sortOrder,
      currentCents: d.priceCents,
      stripePriceId: d.stripePriceId,
      costLines: d.costLines.map((l) => ({ id: l.id, kind: l.kind, label: l.label, monthlyCents: l.monthlyCents })),
      pilots: d.status === "AVAILABLE" ? pilots : 0,
      calc,
      atCurrent: d.priceCents === null ? null : profitAt(d.priceCents, subscribers, total),
      atCalculated: profitAt(calc.priceCents, subscribers, total),
      history: d.prices.map((p) => {
        const moves: Partial<Record<PriceMoveStatus, number>> = {};
        for (const m of p.moves) moves[m.status] = (moves[m.status] ?? 0) + 1;
        return { id: p.id, appliedAt: p.appliedAt, oldCents: p.oldCents, newCents: p.newCents, costCents: p.costCents, subscribers: p.subscribers, stripePriceId: p.stripePriceId, by: admins.get(p.appliedById) ?? "Unknown", moves };
      }),
    };
  });
}

export async function saveCostLine(admin: CurrentUser, form: { id?: string; divisionId: string; kind: string; label: string; amount: string }): Promise<string | null> {
  const line = readCostLine(form, parseCents);
  if ("error" in line) return line.error;
  if (form.id) {
    const done = await db.divisionCostLine.updateMany({ where: { id: form.id, divisionId: form.divisionId }, data: { ...line, updatedById: admin.id } });
    return done.count ? null : "That cost line doesn't exist any more.";
  }
  if (!(await db.division.findUnique({ where: { id: form.divisionId } }))) return "That division doesn't exist.";
  await db.divisionCostLine.create({ data: { divisionId: form.divisionId, ...line, updatedById: admin.id } });
  return null;
}

export async function deleteCostLine(id: string): Promise<void> {
  await db.divisionCostLine.deleteMany({ where: { id } });
}

/** Adds or edits a division (name, description, status, where it opens, order). The slug is set
 *  once, when it's added. */
export async function saveDivision(form: { id?: string; slug?: string; name: string; description: string; status: string; homePath: string; sortOrder: string }): Promise<string | null> {
  const name = form.name.trim();
  const description = form.description.trim();
  const status = form.status === "AVAILABLE" ? "AVAILABLE" : "COMING_SOON";
  const homePath = form.homePath.trim() || "/";
  const sortOrder = Number.parseInt(form.sortOrder, 10);
  if (name.length < 2 || name.length > 60) return "Give the division a name (2 to 60 characters).";
  if (description.length > 160) return "Keep the description to 160 characters.";
  if (!/^\/[A-Za-z0-9/_-]*$/.test(homePath)) return "Where it opens must be an address on this site, like /.";
  if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) return "Order must be a number from 0 to 999.";
  if (form.id) {
    const done = await db.division.updateMany({ where: { id: form.id }, data: { name, description, status, homePath, sortOrder } });
    return done.count ? null : "That division doesn't exist.";
  }
  const slug = (form.slug ?? "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{1,29}$/.test(slug)) return "The short name must be 2 to 30 lowercase letters, numbers or dashes, starting with a letter.";
  if (await db.division.findUnique({ where: { slug } })) return `There is already a division called "${slug}".`;
  await db.division.create({ data: { slug, name, description, status, homePath, sortOrder } });
  return null;
}

/**
 * Apply new price (the platform admin's click; prices never change otherwise). The price is worked
 * out again here and must match what the page showed. A new Stripe price is made (prices can't be
 * edited in Stripe) and used for new signups straight away; each paying subscription gets a price
 * move: an email notice to its owners, then the new price at the first renewal at least 30 days later.
 */
export async function applyNewPrice(admin: CurrentUser, divisionId: string, shownCents: string, now = new Date()): Promise<{ error: string } | { done: string }> {
  const d = (await loadPricing()).find((x) => x.id === divisionId);
  if (!d) return { error: "That division doesn't exist." };
  if (String(d.calc.priceCents) !== shownCents) return { error: "The costs or subscribers changed since the page was opened: check the new figure and click again." };
  if (d.currentCents === d.calc.priceCents) return { error: `${d.name} already costs that.` };
  const client = stripeClient();
  const stripe = client ? await newStripePrice(client, d.id, d.calc.priceCents) : null;
  const subs = await db.divisionSubscription.findMany({ where: { divisionId: d.id, status: { in: [...OPEN_STATUSES] }, organization: { pilot: false } }, select: { id: true } });
  await db.$transaction(async (tx) => {
    const price = await tx.divisionPrice.create({
      data: { divisionId: d.id, oldCents: d.currentCents, newCents: d.calc.priceCents, costCents: d.calc.totalCostCents, subscribers: d.calc.subscribers, stripePriceId: stripe?.priceId ?? null, stripeLive: client?.live ?? false, appliedById: admin.id },
    });
    await tx.division.update({
      where: { id: d.id },
      // Without Stripe the price is made at the first Checkout (billing-data.ts priceFor).
      data: { priceCents: d.calc.priceCents, stripePriceId: stripe?.priceId ?? null, stripeProductId: stripe?.productId ?? undefined, stripeLive: client?.live ?? false },
    });
    // A newer price replaces moves not made yet.
    await tx.priceMove.updateMany({ where: { subscriptionId: { in: subs.map((s) => s.id) }, status: { in: ["WAITING_NOTICE", "NOTICE_SENT"] } }, data: { status: "CANCELED", error: "Replaced by a newer price" } });
    if (stripe) await tx.priceMove.createMany({ data: subs.map((s) => ({ divisionPriceId: price.id, subscriptionId: s.id })) });
  });
  const moved = client ? await processPriceMoves(client, now) : null;
  const usd = (c: bigint) => `$${(Number(c) / 100).toFixed(2)}`;
  return {
    done:
      `${d.name} now costs ${usd(d.calc.priceCents)}/month for new signups.` +
      (subs.length === 0 ? "" : !stripe ? "" : emailConfigured() ? ` ${moved?.noticed ?? 0} of ${subs.length} subscriber notices sent.` : ` ${subs.length === 1 ? "1 subscriber waits" : `${subs.length} subscribers wait`} for their notice: no email service is set up yet, so their price won't change until one is.`),
  };
}

/**
 * The nightly part of price moves (and right after Apply new price):
 * 1. Moves waiting for their notice get it, when email is set up. The renewal that brings the new
 *    price is worked out from the moment the email went out.
 * 2. Noticed moves whose renewal is the end of the current period (within 3 days) are made in
 *    Stripe, with no proration. Canceled subscriptions drop out.
 */
export async function processPriceMoves(client: StripeClient, now = new Date()): Promise<{ noticed: number; moved: number; failed: number }> {
  let noticed = 0, moved = 0, failed = 0;
  const waiting = await db.priceMove.findMany({
    where: { status: { in: ["WAITING_NOTICE", "NOTICE_SENT"] } },
    include: { price: { include: { division: { select: { name: true } } } }, subscription: { include: { organization: { select: { id: true, name: true, memberships: { where: { role: "OWNER" }, select: { user: { select: { email: true } } } } } } } } },
  });
  for (const m of waiting) {
    const sub = m.subscription;
    if (!OPEN_STATUSES.includes(sub.status)) {
      await db.priceMove.update({ where: { id: m.id }, data: { status: "CANCELED", error: "The subscription isn't active" } });
      continue;
    }
    if (m.status === "WAITING_NOTICE") {
      if (!emailConfigured()) continue;
      const to = sub.organization.memberships.map((x) => x.user.email);
      if (to.length === 0) continue;
      const effectiveAt = effectiveRenewal(sub.currentPeriodEnd ?? now, now);
      const notice = priceNotice({ organizationName: sub.organization.name, divisionName: m.price.division.name, oldCents: m.price.oldCents, newCents: m.price.newCents, firstRenewalAfter: new Date(now.getTime() + 30 * 86_400_000) });
      const email = await sendEmail({ organizationId: sub.organization.id, kind: "price-notice", to, ...notice });
      if (!email.sent) {
        await db.priceMove.update({ where: { id: m.id }, data: { emailId: email.id } });
        continue;
      }
      await db.priceMove.update({ where: { id: m.id }, data: { status: "NOTICE_SENT", emailId: email.id, noticeSentAt: now, effectiveAt } });
      noticed++;
      continue;
    }
    if (m.effectiveAt && m.price.stripePriceId && moveDueNow(m.effectiveAt, sub.currentPeriodEnd, now)) {
      try {
        const live = await client.retrieveSubscription(sub.stripeSubscriptionId);
        const itemId = ((live.items as { data?: { id?: string }[] } | undefined)?.data ?? [])[0]?.id;
        if (!itemId) throw new Error("The subscription has no item to change.");
        await client.updateSubscriptionPrice({ subscriptionId: sub.stripeSubscriptionId, itemId, priceId: m.price.stripePriceId });
        await db.priceMove.update({ where: { id: m.id }, data: { status: "MOVED", movedAt: now, error: null } });
        moved++;
      } catch (e) {
        await db.priceMove.update({ where: { id: m.id }, data: { error: e instanceof Error ? e.message.slice(0, 300) : "Failed" } });
        failed++;
      }
    }
  }
  return { noticed, moved, failed };
}
