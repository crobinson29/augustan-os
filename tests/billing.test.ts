import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  divisionAccess,
  divisionForPath,
  formEncode,
  isTestKey,
  monthlyPrice,
  needsStripePrice,
  readStripeStatus,
  readSubscription,
  replacesRow,
  subscriptionIdOf,
  verifyStripeSignature,
} from "@/modules/billing/billing";
import { StripeClient, StripeError } from "@/modules/billing/stripe-client";

describe("divisionForPath", () => {
  it("puts business pages in Finance", () => {
    for (const p of ["/", "/transactions", "/reports/budget", "/settings", "/settings/connections", "/bookkeeping/review", "/payroll/runs/x"]) {
      expect(divisionForPath(p)).toBe("finance");
    }
  });
  it("leaves plan, billing, password and sign-in pages open", () => {
    for (const p of ["/os", "/divisions", "/plans", "/settings/billing", "/billing/return", "/account", "/onboarding", "/sign-in", "/clock/abc", "/api/stripe/webhook", "/record-not-found"]) {
      expect(divisionForPath(p)).toBeNull();
    }
  });
  it("doesn't let a look-alike address through", () => {
    expect(divisionForPath("/plansx")).toBe("finance");
    expect(divisionForPath("/settings/billingx")).toBe("finance");
  });
});

describe("divisionAccess", () => {
  const base = { billingOn: true, pilot: false, divisionStatus: "AVAILABLE" as const, subscription: null };
  it("coming soon is closed to everyone, pilots too", () => {
    expect(divisionAccess({ ...base, divisionStatus: "COMING_SOON", pilot: true }).state).toBe("coming_soon");
  });
  it("everything available is open while billing is off", () => {
    expect(divisionAccess({ ...base, billingOn: false })).toEqual({ state: "open", why: "billing_off" });
  });
  it("pilots are free", () => {
    expect(divisionAccess({ ...base, pilot: true })).toEqual({ state: "open", why: "pilot" });
  });
  it("needs a subscription otherwise", () => {
    expect(divisionAccess(base).state).toBe("subscribe");
    expect(divisionAccess({ ...base, subscription: { status: "ACTIVE" } }).state).toBe("open");
    expect(divisionAccess({ ...base, subscription: { status: "TRIALING" } }).state).toBe("open");
  });
  it("locks past due, unpaid, canceled and unfinished subscriptions", () => {
    for (const status of ["PAST_DUE", "UNPAID", "CANCELED", "INCOMPLETE", "INCOMPLETE_EXPIRED", "PAUSED"] as const) {
      expect(divisionAccess({ ...base, subscription: { status } })).toEqual({ state: "locked", status });
    }
  });
});

describe("Stripe statuses and subscriptions", () => {
  it("maps Stripe's words, unknown ones to unpaid", () => {
    expect(readStripeStatus("past_due")).toBe("PAST_DUE");
    expect(readStripeStatus("canceled")).toBe("CANCELED");
    expect(readStripeStatus("something_new")).toBe("UNPAID");
  });
  const sub = {
    id: "sub_123",
    customer: "cus_9",
    status: "active",
    cancel_at_period_end: true,
    metadata: { organizationId: "org-1", divisionId: "div-1" },
    items: { data: [{ price: { id: "price_7" }, current_period_end: 1_800_000_000 }] },
  };
  it("reads the period end from the item (newer Stripe) or the subscription (older)", () => {
    expect(readSubscription(sub)).toEqual({
      id: "sub_123",
      customerId: "cus_9",
      status: "ACTIVE",
      priceId: "price_7",
      currentPeriodEnd: new Date(1_800_000_000_000),
      cancelAtPeriodEnd: true,
      organizationId: "org-1",
      divisionId: "div-1",
    });
    const older = { ...sub, current_period_end: 1_700_000_000, items: { data: [{ price: { id: "price_7" } }] } };
    expect(readSubscription(older)?.currentPeriodEnd).toEqual(new Date(1_700_000_000_000));
  });
  it("refuses things that aren't subscriptions", () => {
    expect(readSubscription(null)).toBeNull();
    expect(readSubscription({ id: "cus_1", customer: "cus_1" })).toBeNull();
    expect(readSubscription({ id: "sub_1" })).toBeNull();
  });
  it("finds the subscription each event is about", () => {
    const ev = (type: string, object: Record<string, unknown>) => ({ type, data: { object } });
    expect(subscriptionIdOf(ev("checkout.session.completed", { subscription: "sub_1" }))).toBe("sub_1");
    expect(subscriptionIdOf(ev("customer.subscription.deleted", { id: "sub_2" }))).toBe("sub_2");
    expect(subscriptionIdOf(ev("invoice.payment_failed", { subscription: "sub_3" }))).toBe("sub_3");
    expect(subscriptionIdOf(ev("invoice.paid", { parent: { subscription_details: { subscription: "sub_4" } } }))).toBe("sub_4");
    expect(subscriptionIdOf(ev("charge.refunded", { id: "ch_1" }))).toBeNull();
  });
  it("never lets an old closed subscription replace an open one", () => {
    expect(replacesRow(null, { id: "sub_1", status: "ACTIVE" })).toBe(true);
    expect(replacesRow({ stripeSubscriptionId: "sub_1", status: "ACTIVE" }, { id: "sub_1", status: "CANCELED" })).toBe(true);
    expect(replacesRow({ stripeSubscriptionId: "sub_2", status: "ACTIVE" }, { id: "sub_1", status: "CANCELED" })).toBe(false);
    expect(replacesRow({ stripeSubscriptionId: "sub_1", status: "CANCELED" }, { id: "sub_2", status: "ACTIVE" })).toBe(true);
    expect(replacesRow({ stripeSubscriptionId: "sub_1", status: "CANCELED" }, { id: "sub_2", status: "INCOMPLETE" })).toBe(true);
  });
});

describe("verifyStripeSignature", () => {
  const secret = "whsec_test_secret";
  const body = '{"id":"evt_1","type":"invoice.paid"}';
  const sign = (t: number, b = body, s = secret) => createHmac("sha256", s).update(`${t}.${b}`).digest("hex");
  const now = 1_800_000_000;
  it("accepts Stripe's signature", () => {
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, secret, now)).toBe(true);
    // Several v1 signatures (while a secret is being rolled): any one may match.
    expect(verifyStripeSignature(body, `t=${now},v1=${"0".repeat(64)},v1=${sign(now)}`, secret, now + 10)).toBe(true);
  });
  it("refuses a changed body, another secret, no header or an old timestamp", () => {
    expect(verifyStripeSignature(body.replace("paid", "void"), `t=${now},v1=${sign(now)}`, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now, body, "whsec_other")}`, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, null, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, secret, now + 301)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now},v1=nothex`, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, "", now)).toBe(false);
  });
});

describe("helpers", () => {
  it("form-encodes nested values the way Stripe reads them", () => {
    expect(formEncode({ mode: "subscription", line_items: [{ price: "price_1", quantity: 1 }], metadata: { a: "x y" }, skip: undefined })).toBe(
      "mode=subscription&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1&metadata%5Ba%5D=x%20y",
    );
  });
  it("tells test keys from live ones", () => {
    expect(isTestKey("sk_test_abc")).toBe(true);
    expect(isTestKey("sk_live_abc")).toBe(false);
  });
  it("makes a new Stripe price when there is none or the key mode changed", () => {
    expect(needsStripePrice({ stripePriceId: null, stripeLive: false }, false)).toBe(true);
    expect(needsStripePrice({ stripePriceId: "price_1", stripeLive: false }, false)).toBe(false);
    expect(needsStripePrice({ stripePriceId: "price_1", stripeLive: false }, true)).toBe(true);
  });
  it("shows monthly prices", () => {
    expect(monthlyPrice(2500n)).toBe("$25/month");
    expect(monthlyPrice(123456n)).toBe("$1,234.56/month");
    expect(monthlyPrice(null)).toBe("Price to come");
  });
});

describe("StripeClient", () => {
  const fake = (reply: unknown, status = 200) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(reply), { status });
    }) as unknown as typeof fetch;
    return { calls, f };
  };
  it("starts Checkout with the organization and division in the subscription's metadata", async () => {
    const { calls, f } = fake({ id: "cs_test_1", url: "https://checkout.stripe.com/x" });
    const c = new StripeClient("sk_test_key", f);
    const s = await c.createCheckoutSession({ customerId: "cus_1", priceId: "price_1", organizationId: "org-1", divisionId: "div-1", successUrl: "https://a/s?session_id={CHECKOUT_SESSION_ID}", cancelUrl: "https://a/c" });
    expect(s.url).toBe("https://checkout.stripe.com/x");
    expect(calls[0].url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk_test_key");
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get("mode")).toBe("subscription");
    expect(body.get("customer")).toBe("cus_1");
    expect(body.get("line_items[0][price]")).toBe("price_1");
    expect(body.get("subscription_data[metadata][organizationId]")).toBe("org-1");
    expect(body.get("subscription_data[metadata][divisionId]")).toBe("div-1");
    expect(body.get("success_url")).toBe("https://a/s?session_id={CHECKOUT_SESSION_ID}");
    expect(c.live).toBe(false);
  });
  it("makes monthly prices in cents", async () => {
    const { calls, f } = fake({ id: "price_9" });
    await new StripeClient("sk_live_key", f).createMonthlyPrice({ productId: "prod_1", cents: 2500n, divisionId: "div-1" });
    const body = new URLSearchParams(String(calls[0].init.body));
    expect(body.get("unit_amount")).toBe("2500");
    expect(body.get("recurring[interval]")).toBe("month");
    expect(body.get("currency")).toBe("usd");
  });
  it("turns Stripe's errors into StripeError with its message", async () => {
    const { f } = fake({ error: { message: "No such customer: 'cus_x'" } }, 400);
    await expect(new StripeClient("sk_test_key", f).createPortalSession({ customerId: "cus_x", returnUrl: "https://a" })).rejects.toThrow(StripeError);
    await expect(new StripeClient("sk_test_key", f).retrieveSubscription("sub_1")).rejects.toThrow("No such customer");
  });
});

describe("stripeApiBase", () => {
  it("uses Stripe, or a local fake only outside production", async () => {
    const { stripeApiBase } = await import("@/modules/billing/stripe-client");
    expect(stripeApiBase({})).toBe("https://api.stripe.com/v1");
    expect(stripeApiBase({ STRIPE_API_BASE: "http://127.0.0.1:12111/v1", NODE_ENV: "development" })).toBe("http://127.0.0.1:12111/v1");
    expect(stripeApiBase({ STRIPE_API_BASE: "http://127.0.0.1:12111/v1", NODE_ENV: "production" })).toBe("https://api.stripe.com/v1");
    expect(stripeApiBase({ STRIPE_API_BASE: "http://evil.example:80/v1", NODE_ENV: "development" })).toBe("https://api.stripe.com/v1");
  });
});
