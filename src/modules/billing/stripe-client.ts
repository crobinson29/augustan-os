// The few Stripe API calls billing needs, over plain fetch (no Stripe package). The secret key comes
// only from the STRIPE_SECRET_KEY environment variable (Vercel settings online, .env locally).
// Tests pass a fake fetch (tests/billing.test.ts).
import { formEncode, isTestKey } from "./billing";

const STRIPE_API = "https://api.stripe.com/v1";

/** Stripe's address. Outside production a local fake Stripe (http://127.0.0.1…) may stand in via
 *  STRIPE_API_BASE, for trying the whole flow without a Stripe account; production always uses Stripe. */
export function stripeApiBase(env: Record<string, string | undefined> = process.env): string {
  const base = env.STRIPE_API_BASE?.trim();
  if (base && env.NODE_ENV !== "production" && /^http:\/\/(127\.0\.0\.1|localhost):\d+\/v1$/.test(base)) return base;
  return STRIPE_API;
}

export class StripeError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type Fetch = typeof fetch;
type Obj = Record<string, unknown>;

export class StripeClient {
  constructor(private readonly key: string, private readonly fetchImpl: Fetch = fetch, private readonly api: string = stripeApiBase()) {}

  /** True when the key is a live one (real money). */
  get live(): boolean {
    return !isTestKey(this.key);
  }

  private async call(method: "GET" | "POST", path: string, params?: Obj): Promise<Obj> {
    const body = params ? formEncode(params) : undefined;
    const url = method === "GET" && body ? `${this.api}${path}?${body}` : `${this.api}${path}`;
    const res = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
      body: method === "POST" ? (body ?? "") : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as Obj;
    if (!res.ok) {
      const message = (json.error as { message?: string } | undefined)?.message ?? `Stripe answered ${res.status}`;
      throw new StripeError(message, res.status);
    }
    return json;
  }

  /** A customer for an organization (Checkout asks for the email and card). */
  createCustomer(input: { name: string; organizationId: string }) {
    return this.call("POST", "/customers", { name: input.name, metadata: { organizationId: input.organizationId } });
  }

  /** A product and its monthly price, for a division. */
  createProduct(input: { name: string; divisionId: string }) {
    return this.call("POST", "/products", { name: input.name, metadata: { divisionId: input.divisionId } });
  }

  createMonthlyPrice(input: { productId: string; cents: bigint; currency?: string; divisionId: string }) {
    return this.call("POST", "/prices", {
      product: input.productId,
      unit_amount: input.cents.toString(),
      currency: input.currency ?? "usd",
      recurring: { interval: "month" },
      metadata: { divisionId: input.divisionId },
    });
  }

  /** A Checkout page for one division's subscription. The organization and division go in the
   *  subscription's metadata, which only our server can set, so the webhook knows whose it is. */
  createCheckoutSession(input: { customerId: string; priceId: string; organizationId: string; divisionId: string; successUrl: string; cancelUrl: string }) {
    const metadata = { organizationId: input.organizationId, divisionId: input.divisionId };
    return this.call("POST", "/checkout/sessions", {
      mode: "subscription",
      customer: input.customerId,
      client_reference_id: input.organizationId,
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      metadata,
      subscription_data: { metadata },
    });
  }

  retrieveCheckoutSession(id: string) {
    return this.call("GET", `/checkout/sessions/${encodeURIComponent(id)}`);
  }

  /** A one-off payment page (invoice pay links, pay-links.ts builds the params). */
  createPaymentSession(params: Obj) {
    return this.call("POST", "/checkout/sessions", params);
  }

  /** One Checkout Session, to check a key works and may make payment pages. */
  listCheckoutSessions() {
    return this.call("GET", "/checkout/sessions", { limit: 1 });
  }

  /** A payment with its charge's balance transaction (for Stripe's fee). */
  retrievePaymentIntent(id: string) {
    return this.call("GET", `/payment_intents/${encodeURIComponent(id)}`, { expand: ["latest_charge.balance_transaction"] });
  }

  retrieveSubscription(id: string) {
    return this.call("GET", `/subscriptions/${encodeURIComponent(id)}`);
  }

  /** Moves a subscription to another price from its next renewal on: no proration, so nothing is
   *  charged or credited now and the next invoice uses the new price. */
  updateSubscriptionPrice(input: { subscriptionId: string; itemId: string; priceId: string }) {
    return this.call("POST", `/subscriptions/${encodeURIComponent(input.subscriptionId)}`, {
      items: [{ id: input.itemId, price: input.priceId }],
      proration_behavior: "none",
    });
  }

  /** Stripe's own page for changing the card, seeing invoices and canceling. */
  createPortalSession(input: { customerId: string; returnUrl: string }) {
    return this.call("POST", "/billing_portal/sessions", { customer: input.customerId, return_url: input.returnUrl });
  }
}

/** The site's Stripe client, or null while billing isn't turned on (no STRIPE_SECRET_KEY). */
export function stripeClient(): StripeClient | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return key ? new StripeClient(key) : null;
}

/** Billing is on when a Stripe secret key is set. Without one every available division is open. */
export const billingOn = () => Boolean(process.env.STRIPE_SECRET_KEY?.trim());
