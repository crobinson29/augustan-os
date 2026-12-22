// Subscriptions by division: the database side. Pure rules are in billing.ts, Stripe calls in
// stripe-client.ts. Webhook events, the Checkout return and the portal all come through here.
import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import type { SubscriptionStatus } from "@/generated/prisma/enums";
import { divisionAccess, needsStripePrice, readSubscription, replacesRow, subscriptionIdOf, type DivisionAccess } from "./billing";
import { billingOn, stripeClient, type StripeClient } from "./stripe-client";

export type DivisionCard = {
  id: string;
  slug: string;
  name: string;
  description: string;
  homePath: string;
  priceCents: bigint | null;
  access: DivisionAccess;
  subscription: { status: SubscriptionStatus; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean } | null;
};

/** Every division with what this organization may do with it, in display order. */
export async function divisionCards(organizationId: string): Promise<{ pilot: boolean; billingOn: boolean; hasCustomer: boolean; cards: DivisionCard[] }> {
  const [org, divisions, subs] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { pilot: true, stripeCustomerId: true } }),
    db.division.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] }),
    db.divisionSubscription.findMany({ where: { organizationId } }),
  ]);
  const on = billingOn();
  return {
    pilot: org.pilot,
    billingOn: on,
    hasCustomer: Boolean(org.stripeCustomerId),
    cards: divisions.map((d) => {
      const sub = subs.find((s) => s.divisionId === d.id) ?? null;
      return {
        id: d.id,
        slug: d.slug,
        name: d.name,
        description: d.description,
        homePath: d.homePath,
        priceCents: d.priceCents,
        access: divisionAccess({ billingOn: on, pilot: org.pilot, divisionStatus: d.status, subscription: sub }),
        subscription: sub ? { status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd } : null,
      };
    }),
  };
}

/** Whether a user's organization may open a division: used by the proxy on every page while
 *  billing is on. Open answers are kept for 15 seconds per sign-in; locked ones are always
 *  checked again, so a payment that just went through opens the division straight away. */
const openCache = new Map<string, number>();
const CACHE_MS = 15_000;
export async function canOpenDivision(cacheKey: string, userId: string, slug: string): Promise<boolean> {
  if (!billingOn()) return true;
  const key = `${cacheKey}:${slug}`;
  const seen = openCache.get(key);
  if (seen && Date.now() - seen < CACHE_MS) return true;
  const membership = await db.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { organization: { select: { pilot: true, subscriptions: { where: { division: { slug } }, select: { status: true } } } } },
  });
  // No organization yet: the page sends them to set one up.
  if (!membership) return true;
  const division = await db.division.findUnique({ where: { slug }, select: { status: true } });
  if (!division) return true;
  const access = divisionAccess({ billingOn: true, pilot: membership.organization.pilot, divisionStatus: division.status, subscription: membership.organization.subscriptions[0] ?? null });
  if (access.state !== "open") return false;
  if (openCache.size > 5000) openCache.clear();
  openCache.set(key, Date.now());
  return true;
}

/** Brings one Stripe subscription into the database (the webhook and the Checkout return). The
 *  organization and division come from the subscription's metadata, which only our server sets. */
export async function syncSubscription(client: StripeClient, subscriptionId: string): Promise<{ organizationId: string; divisionId: string; status: SubscriptionStatus } | null> {
  const sub = readSubscription(await client.retrieveSubscription(subscriptionId));
  if (!sub?.organizationId || !sub.divisionId) return null;
  const [org, division] = await Promise.all([
    db.organization.findUnique({ where: { id: sub.organizationId }, select: { id: true, stripeCustomerId: true } }),
    db.division.findUnique({ where: { id: sub.divisionId }, select: { id: true } }),
  ]);
  if (!org || !division) return null;
  const { organizationId, divisionId } = { organizationId: org.id, divisionId: division.id };
  await db.$transaction(async (tx) => {
    if (!org.stripeCustomerId) {
      await tx.organization.updateMany({ where: { id: organizationId, stripeCustomerId: null }, data: { stripeCustomerId: sub.customerId } });
    }
    const existing = await tx.divisionSubscription.findUnique({ where: { organizationId_divisionId: { organizationId, divisionId } } });
    if (!replacesRow(existing, sub)) return;
    const data = { stripeSubscriptionId: sub.id, status: sub.status, stripePriceId: sub.priceId, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd };
    const row = existing
      ? await tx.divisionSubscription.update({ where: { id: existing.id }, data })
      : await tx.divisionSubscription.create({ data: { organizationId, divisionId, ...data } });
    if (!existing || existing.status !== sub.status || existing.stripeSubscriptionId !== sub.id || existing.cancelAtPeriodEnd !== sub.cancelAtPeriodEnd) {
      await recordAudit(tx, {
        organizationId,
        actorId: null,
        action: existing ? "update" : "create",
        objectType: "DivisionSubscription",
        objectId: row.id,
        before: existing ? { status: existing.status, cancelAtPeriodEnd: existing.cancelAtPeriodEnd } : undefined,
        after: { status: sub.status, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, source: "stripe" },
      });
    }
  });
  return { organizationId, divisionId, status: sub.status };
}

/** One webhook event (already signature-checked). A repeated delivery does nothing. */
export async function handleStripeEvent(client: StripeClient, event: { id: string; type: string; data: { object: Record<string, unknown> } }): Promise<"done" | "repeat" | "ignored"> {
  if (await db.stripeEvent.findUnique({ where: { id: event.id } })) return "repeat";
  const subscriptionId = subscriptionIdOf(event);
  if (subscriptionId) await syncSubscription(client, subscriptionId);
  // Recorded after the work, so a failure makes Stripe send it again.
  await db.stripeEvent.createMany({ data: [{ id: event.id, type: event.type }], skipDuplicates: true });
  return subscriptionId ? "done" : "ignored";
}

/** The division's Stripe price, made (product and monthly price) the first time it is needed with
 *  this kind of key. Two people starting Checkout at once could both make one; the first saved wins. */
async function priceFor(client: StripeClient, divisionId: string): Promise<string> {
  const d = await db.division.findUniqueOrThrow({ where: { id: divisionId } });
  if (!needsStripePrice(d, client.live)) return d.stripePriceId!;
  if (d.priceCents === null || d.priceCents <= 0n) throw new Error(`${d.name} has no price yet.`);
  const productId = d.stripeProductId && d.stripeLive === client.live ? d.stripeProductId : String((await client.createProduct({ name: d.name, divisionId: d.id })).id);
  const price = await client.createMonthlyPrice({ productId, cents: d.priceCents, divisionId: d.id });
  const priceId = String(price.id);
  const claimed = await db.division.updateMany({
    where: { id: d.id, OR: [{ stripePriceId: d.stripePriceId }, { stripePriceId: null }] },
    data: { stripePriceId: priceId, stripeProductId: productId, stripeLive: client.live },
  });
  if (claimed.count === 0) return (await db.division.findUniqueOrThrow({ where: { id: d.id } })).stripePriceId ?? priceId;
  return priceId;
}

/** The organization's Stripe customer, made the first time. */
async function customerFor(client: StripeClient, ctx: MemberContext): Promise<string> {
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { stripeCustomerId: true } });
  if (org.stripeCustomerId) return org.stripeCustomerId;
  const customer = await client.createCustomer({ name: ctx.organization.name, organizationId: ctx.organization.id });
  await db.organization.updateMany({ where: { id: ctx.organization.id, stripeCustomerId: null }, data: { stripeCustomerId: String(customer.id) } });
  return (await db.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { stripeCustomerId: true } })).stripeCustomerId!;
}

/** Starts Stripe Checkout for one division (owners). Returns the Checkout address, or why not. */
export async function startCheckout(ctx: MemberContext, divisionId: string, origin: string): Promise<{ url: string } | { error: string }> {
  const client = stripeClient();
  if (!client) return { error: "Billing isn't turned on for this site, so every division is already open." };
  const { pilot, cards } = await divisionCards(ctx.organization.id);
  if (pilot) return { error: "Your organization is a pilot: every division is free." };
  const card = cards.find((c) => c.id === divisionId);
  if (!card) return { error: "That division doesn't exist." };
  if (card.access.state === "coming_soon") return { error: `${card.name} is coming soon.` };
  if (card.access.state === "open") return { error: `You already have ${card.name}.` };
  if (card.access.state === "locked" && (card.access.status === "PAST_DUE" || card.access.status === "UNPAID" || card.access.status === "PAUSED")) {
    return { error: "This subscription still exists: update the card or resume it from Settings → Billing → Manage billing." };
  }
  const [customerId, priceId] = [await customerFor(client, ctx), await priceFor(client, divisionId)];
  const session = await client.createCheckoutSession({
    customerId,
    priceId,
    organizationId: ctx.organization.id,
    divisionId,
    successUrl: `${origin}/billing/return?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${origin}/plans?canceled=1`,
  });
  await recordAudit(db, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "Organization", objectId: ctx.organization.id, after: { checkoutStarted: card.slug, checkoutSession: String(session.id) } });
  return { url: String(session.url) };
}

/** After Checkout: brings the new subscription in without waiting for the webhook. Only a session
 *  started by this organization is used. */
export async function finishCheckout(ctx: MemberContext, sessionId: string): Promise<string | null> {
  const client = stripeClient();
  if (!client || !/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return null;
  const session = await client.retrieveCheckoutSession(sessionId);
  const meta = (session.metadata ?? {}) as Record<string, unknown>;
  if (meta.organizationId !== ctx.organization.id || typeof session.subscription !== "string") return null;
  const synced = await syncSubscription(client, session.subscription);
  if (!synced) return null;
  return (await db.division.findUnique({ where: { id: synced.divisionId }, select: { name: true } }))?.name ?? null;
}

/** Stripe's customer portal for this organization (owners). */
export async function portalUrl(ctx: MemberContext, returnUrl: string): Promise<{ url: string } | { error: string }> {
  const client = stripeClient();
  if (!client) return { error: "Billing isn't turned on for this site." };
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { stripeCustomerId: true } });
  if (!org.stripeCustomerId) return { error: "No billing yet: subscribe to a division first." };
  const session = await client.createPortalSession({ customerId: org.stripeCustomerId, returnUrl });
  return { url: String(session.url) };
}

/** Whether an organization has a division open now (nightly jobs: a locked organization's
 *  POS fetch and recurring bills wait until it pays again). */
export async function organizationHas(organizationId: string, slug: string): Promise<boolean> {
  if (!billingOn()) return true;
  const card = (await divisionCards(organizationId)).cards.find((c) => c.slug === slug);
  return !card || card.access.state === "open";
}

/** A new monthly Stripe price for a division (Platform admin → Apply new price), on its product
 *  (made if this kind of key has none yet). */
export async function newStripePrice(client: StripeClient, divisionId: string, cents: bigint): Promise<{ priceId: string; productId: string }> {
  const d = await db.division.findUniqueOrThrow({ where: { id: divisionId } });
  const productId = d.stripeProductId && d.stripeLive === client.live ? d.stripeProductId : String((await client.createProduct({ name: d.name, divisionId: d.id })).id);
  const price = await client.createMonthlyPrice({ productId, cents, divisionId: d.id });
  return { priceId: String(price.id), productId };
}
