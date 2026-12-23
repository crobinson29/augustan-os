// Subscriptions by division: pure rules (no database, no network), tested in tests/billing.test.ts.
// The flow: create an account → set up the organization as its Owner → Choose plan (/plans) →
// Stripe Checkout → Select a division. Stripe's webhook keeps each subscription's status here.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { DivisionStatus, SubscriptionStatus } from "@/generated/prisma/enums";

/** Addresses anyone signed in may open whatever their subscriptions: choosing and paying for a
 *  plan, billing, their password, and the pages around signing in. */
const OPEN_PATHS = ["/os", "/divisions", "/plans", "/platform", "/settings/billing", "/billing", "/account", "/onboarding", "/sign-in", "/sign-up", "/clock", "/staff", "/pay", "/record-not-found", "/api/"];

/** The division a signed-in page belongs to, or null when it needs none. Every other signed-in
 *  page is Finance for now; later divisions add their own prefixes here. */
export function divisionForPath(pathname: string): string | null {
  if (OPEN_PATHS.some((p) => (p.endsWith("/") ? pathname.startsWith(p) : pathname === p || pathname.startsWith(`${p}/`)))) return null;
  return "finance";
}

export type DivisionAccess =
  | { state: "open"; why: "pilot" | "billing_off" | "subscribed" }
  | { state: "subscribe" }
  | { state: "coming_soon" }
  | { state: "locked"; status: SubscriptionStatus };

/** Stripe states that keep a division open. */
export const OPEN_STATUSES: readonly SubscriptionStatus[] = ["ACTIVE", "TRIALING"];

/**
 * Whether an organization can open a division:
 * - coming soon: nobody (pilots included);
 * - billing not turned on for this site (no Stripe key): everyone, as before billing existed;
 * - pilot organizations: free;
 * - otherwise an active (or trial) subscription; past due, unpaid, canceled… lock it.
 */
export function divisionAccess(input: {
  billingOn: boolean;
  pilot: boolean;
  divisionStatus: DivisionStatus;
  subscription: { status: SubscriptionStatus } | null;
}): DivisionAccess {
  if (input.divisionStatus === "COMING_SOON") return { state: "coming_soon" };
  if (!input.billingOn) return { state: "open", why: "billing_off" };
  if (input.pilot) return { state: "open", why: "pilot" };
  if (!input.subscription) return { state: "subscribe" };
  if (OPEN_STATUSES.includes(input.subscription.status)) return { state: "open", why: "subscribed" };
  return { state: "locked", status: input.subscription.status };
}

/** Stripe's status text → ours (unknown states count as unpaid, which locks). */
export function readStripeStatus(status: unknown): SubscriptionStatus {
  const map: Record<string, SubscriptionStatus> = {
    active: "ACTIVE",
    trialing: "TRIALING",
    past_due: "PAST_DUE",
    unpaid: "UNPAID",
    canceled: "CANCELED",
    incomplete: "INCOMPLETE",
    incomplete_expired: "INCOMPLETE_EXPIRED",
    paused: "PAUSED",
  };
  return map[String(status)] ?? "UNPAID";
}

export const statusLabels: Record<SubscriptionStatus, string> = {
  ACTIVE: "Active",
  TRIALING: "Trial",
  PAST_DUE: "Payment failed",
  UNPAID: "Unpaid",
  CANCELED: "Canceled",
  INCOMPLETE: "Payment not finished",
  INCOMPLETE_EXPIRED: "Payment not finished",
  PAUSED: "Paused",
};

/** What a locked division's card says. */
export function lockedReason(status: SubscriptionStatus): string {
  if (status === "PAST_DUE" || status === "UNPAID") return "The last payment failed. Update the card in Settings → Billing to open it again.";
  if (status === "CANCELED") return "The subscription was canceled. Subscribe again to open it.";
  if (status === "PAUSED") return "The subscription is paused. Resume it in Settings → Billing.";
  return "The payment wasn't finished. Subscribe again to open it.";
}

/** The parts of a Stripe subscription object we keep. Newer Stripe API versions keep the period
 *  end on each subscription item instead of the subscription, so both places are read. */
export type SubscriptionFields = {
  id: string;
  customerId: string;
  status: SubscriptionStatus;
  priceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  organizationId: string | null;
  divisionId: string | null;
};

export function readSubscription(sub: unknown): SubscriptionFields | null {
  if (!sub || typeof sub !== "object") return null;
  const o = sub as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id.startsWith("sub_")) return null;
  const customer = typeof o.customer === "string" ? o.customer : (o.customer as { id?: string } | null)?.id;
  if (!customer) return null;
  const items = ((o.items as { data?: unknown[] } | undefined)?.data ?? []) as Record<string, unknown>[];
  const first = items[0];
  const price = first?.price as { id?: string } | undefined;
  const periodEnd = typeof o.current_period_end === "number" ? o.current_period_end : typeof first?.current_period_end === "number" ? first.current_period_end : null;
  const meta = (o.metadata ?? {}) as Record<string, unknown>;
  return {
    id: o.id,
    customerId: customer,
    status: readStripeStatus(o.status),
    priceId: price?.id ?? null,
    currentPeriodEnd: periodEnd === null ? null : new Date(periodEnd * 1000),
    cancelAtPeriodEnd: o.cancel_at_period_end === true,
    organizationId: typeof meta.organizationId === "string" ? meta.organizationId : null,
    divisionId: typeof meta.divisionId === "string" ? meta.divisionId : null,
  };
}

/** The subscription a webhook event is about, or null for events we don't use. */
export function subscriptionIdOf(event: { type: string; data: { object: Record<string, unknown> } }): string | null {
  const o = event.data.object;
  const idOf = (v: unknown) => (typeof v === "string" ? v : typeof v === "object" && v && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") return idOf(o.subscription);
  if (event.type.startsWith("customer.subscription.")) return idOf(o.id);
  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
    // Older API versions: invoice.subscription; newer: invoice.parent.subscription_details.subscription.
    const parent = o.parent as { subscription_details?: { subscription?: unknown } } | undefined;
    return idOf(o.subscription) ?? idOf(parent?.subscription_details?.subscription);
  }
  return null;
}

/** How old a webhook's signed timestamp may be (Stripe's own default tolerance). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Checks a Stripe-Signature header ("t=…,v1=…[,v1=…]") against the raw request body: HMAC-SHA256
 * of "<t>.<body>" with the endpoint's signing secret, compared in constant time, and not older
 * than five minutes (so a captured request can't be replayed later).
 */
export function verifyStripeSignature(body: string, header: string | null, secret: string, nowSeconds: number): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - t) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${body}`, "utf8").digest();
  return signatures.some((s) => {
    if (!/^[0-9a-f]{64}$/.test(s)) return false;
    return timingSafeEqual(Buffer.from(s, "hex"), expected);
  });
}

/** Stripe takes form-encoded bodies with nested keys: {line_items: [{price: "p"}]} →
 *  "line_items[0][price]=p". Undefined and null values are left out. */
export function formEncode(params: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (key: string, value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((v, i) => walk(`${key}[${i}]`, v));
    else if (typeof value === "object") for (const [k, v] of Object.entries(value)) walk(`${key}[${k}]`, v);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return out.join("&");
}

/** A Stripe secret key made for testing (no real money). */
export const isTestKey = (key: string) => key.startsWith("sk_test_") || key.startsWith("rk_test_");

/** A division's Stripe price must be made again when there is none, or it was made with the other
 *  kind of key (test prices don't exist in live mode and the other way round). */
export function needsStripePrice(division: { stripePriceId: string | null; stripeLive: boolean }, live: boolean): boolean {
  return !division.stripePriceId || division.stripeLive !== live;
}

/** "$25/month" from cents. */
export function monthlyPrice(cents: bigint | null): string {
  if (cents === null) return "Price to come";
  const dollars = cents / 100n;
  const rest = cents % 100n;
  return `$${dollars.toLocaleString("en-US")}${rest ? `.${String(rest).padStart(2, "0")}` : ""}/month`;
}

/** Each organization keeps one subscription row per division. A different Stripe subscription
 *  replaces the row unless that would put a closed one over an open one (a late event about an
 *  old, canceled subscription must not lock a division that was subscribed again). */
export function replacesRow(existing: { stripeSubscriptionId: string; status: SubscriptionStatus } | null, incoming: { id: string; status: SubscriptionStatus }): boolean {
  if (!existing || existing.stripeSubscriptionId === incoming.id) return true;
  return OPEN_STATUSES.includes(incoming.status) || !OPEN_STATUSES.includes(existing.status);
}
