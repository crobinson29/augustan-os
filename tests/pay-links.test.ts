import { describe, expect, it } from "vitest";
import { formEncode } from "@/modules/billing/billing";
import { checkoutParams, isPayToken, newPayToken, paymentDay, payUrl, readCheckout, readStripeKey, stripeFee } from "@/modules/operations/pay-links";

describe("pay links", () => {
  it("makes long random codes", () => {
    const a = newPayToken();
    expect(isPayToken(a)).toBe(true);
    expect(a).not.toBe(newPayToken());
    expect(isPayToken("short")).toBe(false);
    expect(isPayToken("../../etc/passwd/aaaaaaaaaaaaaaaa")).toBe(false);
    expect(payUrl("https://x.test", a)).toBe(`https://x.test/pay/${a}`);
  });

  it("reads Stripe keys, refusing publishable ones", () => {
    expect(readStripeKey(" sk_test_abcdefghij1234 ")).toEqual({ key: "sk_test_abcdefghij1234", live: false, hint: "1234" });
    expect(readStripeKey("rk_live_ABCDEFGHIJ9876")).toMatchObject({ live: true, hint: "9876" });
    expect(readStripeKey("pk_live_ABCDEFGHIJ9876")).toHaveProperty("error");
    expect(readStripeKey("hello")).toHaveProperty("error");
    expect(readStripeKey("sk_test_has spaces in it")).toHaveProperty("error");
  });

  it("asks Stripe for the balance due with the invoice in the metadata", () => {
    const p = checkoutParams({
      origin: "https://app.test",
      token: "T".repeat(32),
      invoiceId: "inv-1",
      organizationId: "org-1",
      number: "INV-0007",
      companyName: "Sample Co",
      currency: "USD",
      amount: 12345n,
      email: "pay@example.com",
      now: new Date("2026-12-23T12:00:00Z"),
    });
    const body = decodeURIComponent(formEncode(p));
    expect(body).toContain("mode=payment");
    expect(body).toContain("line_items[0][price_data][unit_amount]=12345");
    expect(body).toContain("line_items[0][price_data][currency]=usd");
    expect(body).toContain("line_items[0][price_data][product_data][name]=Invoice INV-0007 from Sample Co");
    expect(body).toContain("metadata[invoiceId]=inv-1");
    expect(body).toContain("payment_intent_data[metadata][organizationId]=org-1");
    expect(body).toContain(`success_url=https://app.test/pay/${"T".repeat(32)}?paid={CHECKOUT_SESSION_ID}`);
    expect(body).toContain("customer_email=pay@example.com");
    expect(p.expires_at).toBe(Date.parse("2026-12-24T12:00:00Z") / 1000);
    // No email: left out.
    const noEmail = checkoutParams({ origin: "o", token: "t", invoiceId: "i", organizationId: "o", number: "n", companyName: "c", currency: "usd", amount: 1n, email: null, now: new Date() });
    expect(formEncode(noEmail)).not.toContain("customer_email");
  });

  it("reads what Stripe says about a payment page", () => {
    const meta = { invoiceId: "inv-1" };
    expect(readCheckout({ metadata: meta, status: "complete", payment_status: "paid", amount_total: 12345, payment_intent: "pi_1", created: Date.parse("2026-12-22T15:00:00Z") / 1000 }, "inv-1")).toEqual({
      state: "paid",
      amount: 12345n,
      paymentIntentId: "pi_1",
      paidOn: "2026-12-22",
    });
    expect(readCheckout({ metadata: meta, status: "open", payment_status: "unpaid" }, "inv-1")).toEqual({ state: "open" });
    expect(readCheckout({ metadata: meta, status: "expired", payment_status: "unpaid" }, "inv-1")).toEqual({ state: "expired" });
    // Another invoice's session never counts.
    expect(readCheckout({ metadata: { invoiceId: "inv-2" }, status: "complete", payment_status: "paid", amount_total: 1 }, "inv-1")).toHaveProperty("error");
    expect(readCheckout({ metadata: meta, status: "complete", payment_status: "paid", amount_total: 0 }, "inv-1")).toHaveProperty("error");
  });

  it("finds Stripe's fee", () => {
    expect(stripeFee({ latest_charge: { balance_transaction: { fee: 388 } } })).toBe(388n);
    expect(stripeFee({ latest_charge: "ch_1" })).toBeNull();
    expect(stripeFee({})).toBeNull();
  });

  it("dates the payment the day it was paid, within the invoice and today", () => {
    expect(paymentDay("2026-12-20", "2026-12-01", "2026-12-23")).toBe("2026-12-20");
    expect(paymentDay("2026-11-20", "2026-12-01", "2026-12-23")).toBe("2026-12-01");
    expect(paymentDay(null, "2026-12-01", "2026-12-23")).toBe("2026-12-23");
    expect(paymentDay("2026-12-30", "2026-12-01", "2026-12-23")).toBe("2026-12-23");
  });
});
