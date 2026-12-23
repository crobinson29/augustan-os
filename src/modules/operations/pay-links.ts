/**
 * Invoices paid online: each company connects its own Stripe account (a secret or restricted key),
 * each open invoice can get a "Pay online" link (/pay/<code>), and the customer pays on Stripe's
 * own Checkout page. Augustan then asks Stripe whether it was paid (when the customer comes back,
 * from "Check for payment", and nightly) and records the payment on the invoice, plus Stripe's fee.
 * No webhook to set up. Pure parts (no database); tested in tests/pay-links.test.ts.
 */
import { randomBytes } from "node:crypto";

/** The cash account payments go into unless another is chosen: Stripe pays out to the bank later. */
export const CLEARING_ACCOUNT = { code: "1090", name: "Online payments clearing" } as const;
/** Stripe's fee goes here when the company has it (as in the POS imports). */
export const CARD_FEES_CODE = "6300";
/** Stripe Checkout pages expire after this many hours unpaid. */
export const CHECKOUT_HOURS = 24;

/** A new pay link code: 32 URL-safe characters (192 bits). */
export function newPayToken(): string {
  return randomBytes(24).toString("base64url");
}

export const isPayToken = (s: string) => /^[A-Za-z0-9_-]{32}$/.test(s);

/** A Stripe secret (sk_) or restricted (rk_) key, test or live; publishable keys (pk_) are refused. */
export function readStripeKey(text: string): { key: string; live: boolean; hint: string } | { error: string } {
  const key = text.trim();
  if (/^pk_/.test(key)) return { error: "That's a publishable key (pk_…). Paste the secret key (sk_…) or a restricted key (rk_…)." };
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]{10,250}$/.test(key)) {
    return { error: "That doesn't look like a Stripe key. It starts with sk_live_, sk_test_, rk_live_ or rk_test_." };
  }
  return { key, live: /_live_/.test(key), hint: key.slice(-4) };
}

/** The pay link shown to staff and put on the invoice. */
export const payUrl = (origin: string, token: string) => `${origin}/pay/${token}`;

/**
 * What Stripe's Checkout page is asked for: the balance due as one line ("Invoice INV-0007 from
 * Demo Creamery LLC"), the customer's email when known, and the invoice and organization in its
 * metadata. Returning to /pay/<code>?paid=<session id> lets the page check at once.
 */
export function checkoutParams(input: {
  origin: string;
  token: string;
  invoiceId: string;
  organizationId: string;
  number: string;
  companyName: string;
  currency: string;
  amount: bigint;
  email: string | null;
  now: Date;
}): Record<string, unknown> {
  const metadata = { invoiceId: input.invoiceId, organizationId: input.organizationId, augustan: "invoice" };
  return {
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: input.currency.toLowerCase(),
          unit_amount: input.amount.toString(),
          product_data: { name: `Invoice ${input.number} from ${input.companyName}`.slice(0, 250) },
        },
      },
    ],
    customer_email: input.email ?? undefined,
    client_reference_id: input.invoiceId,
    success_url: `${payUrl(input.origin, input.token)}?paid={CHECKOUT_SESSION_ID}`,
    cancel_url: `${payUrl(input.origin, input.token)}?canceled=1`,
    expires_at: Math.floor(input.now.getTime() / 1000) + CHECKOUT_HOURS * 3600,
    metadata,
    payment_intent_data: { metadata, description: `Invoice ${input.number}` },
  };
}

export type CheckoutResult =
  | { state: "paid"; amount: bigint; paymentIntentId: string | null; paidOn: string | null }
  | { state: "open" }
  | { state: "expired" };

/** Reads a Checkout Session from Stripe: paid (with the amount), still open, or expired. */
export function readCheckout(session: Record<string, unknown>, expectInvoiceId: string): CheckoutResult | { error: string } {
  const meta = (session.metadata ?? {}) as Record<string, unknown>;
  if (meta.invoiceId !== expectInvoiceId) return { error: "That payment page belongs to another invoice." };
  if (session.payment_status === "paid" && session.status === "complete") {
    const total = session.amount_total;
    if (typeof total !== "number" || !Number.isInteger(total) || total <= 0) return { error: "Stripe didn't say how much was paid." };
    const pi = session.payment_intent;
    const paymentIntentId = typeof pi === "string" ? pi : pi && typeof pi === "object" && typeof (pi as { id?: unknown }).id === "string" ? (pi as { id: string }).id : null;
    const created = typeof session.created === "number" ? new Date(session.created * 1000).toISOString().slice(0, 10) : null;
    return { state: "paid", amount: BigInt(total), paymentIntentId, paidOn: created };
  }
  if (session.status === "expired") return { state: "expired" };
  return { state: "open" };
}

/** Stripe's fee on a payment, from the PaymentIntent with latest_charge.balance_transaction expanded. */
export function stripeFee(paymentIntent: Record<string, unknown>): bigint | null {
  const charge = paymentIntent.latest_charge as Record<string, unknown> | undefined;
  const bt = charge && typeof charge === "object" ? (charge.balance_transaction as Record<string, unknown> | undefined) : undefined;
  const fee = bt && typeof bt === "object" ? bt.fee : undefined;
  return typeof fee === "number" && Number.isInteger(fee) && fee >= 0 ? BigInt(fee) : null;
}

/** The day a payment is recorded on: the day Stripe took it, never before the invoice or after today. */
export function paymentDay(paidOn: string | null, issueDate: string, today: string): string {
  const d = paidOn ?? today;
  if (d < issueDate) return issueDate;
  return d > today ? today : d;
}
