import { describe, expect, it } from "vitest";
import { isPlatformAdmin, platformAdminEmails } from "@/lib/platform-admins";
import { parseMoney } from "@/lib/money";
import { divisionForPath } from "@/modules/billing/billing";
import { addMonths, effectiveRenewal, MIN_PRICE_CENTS, moveDueNow, priceFromCosts, priceNotice, profitAt, readCostLine } from "@/modules/billing/pricing";

describe("priceFromCosts: 2.5 × cost per subscriber, rounded up to a dollar, at least $25", () => {
  it("uses the minimum when 2.5× is lower", () => {
    // $200 a month shared by 40 subscribers = $5 each; 2.5× = $12.50 → $13, below $25.
    const c = priceFromCosts(20_000n, 40);
    expect(c.costPerSubscriberCents).toBe(500n);
    expect(c.calculatedCents).toBe(1300n);
    expect(c.priceCents).toBe(MIN_PRICE_CENTS);
    expect(c.minimumApplied).toBe(true);
  });
  it("rounds up to the next whole dollar", () => {
    // $1,000 / 30 = $33.333…; × 2.5 = $83.333… → $84.
    expect(priceFromCosts(100_000n, 30).priceCents).toBe(8400n);
    // Exactly a whole dollar stays: $400 / 10 = $40 × 2.5 = $100.
    expect(priceFromCosts(40_000n, 10).priceCents).toBe(10_000n);
    // One cent more goes to the next dollar: $400.04 / 10 × 2.5 = $100.01 → $101.
    expect(priceFromCosts(40_004n, 10).priceCents).toBe(10_100n);
  });
  it("counts nobody as one subscriber, so a division with no subscribers isn't priced at zero", () => {
    const c = priceFromCosts(5_000n, 0);
    expect(c.countedSubscribers).toBe(1);
    expect(c.priceCents).toBe(12_500n);
  });
  it("is the minimum with no costs, and refuses negative costs", () => {
    expect(priceFromCosts(0n, 5).priceCents).toBe(2500n);
    expect(() => priceFromCosts(-1n, 5)).toThrow();
  });
  it("shows cost per subscriber rounded half up", () => {
    expect(priceFromCosts(100n, 3).costPerSubscriberCents).toBe(33n);
    expect(priceFromCosts(5n, 2).costPerSubscriberCents).toBe(3n);
  });
});

describe("profitAt", () => {
  it("gives monthly profit and margin in basis points", () => {
    expect(profitAt(10_000n, 10, 40_000n)).toEqual({ revenueCents: 100_000n, profitCents: 60_000n, marginBp: 6000 });
    expect(profitAt(2500n, 0, 1000n)).toEqual({ revenueCents: 0n, profitCents: -1000n, marginBp: null });
    expect(profitAt(2500n, 2, 10_000n).marginBp).toBe(-10000);
  });
});

describe("renewal dates", () => {
  it("adds months within shorter months", () => {
    expect(addMonths(new Date("2027-01-31T10:00:00Z"), 1).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2027-11-15T00:00:00Z"), 2).toISOString()).toBe("2028-01-15T00:00:00.000Z");
  });
  it("moves at the first renewal at least 30 days after the notice", () => {
    const notice = new Date("2027-01-10T12:00:00Z");
    // Renews Jan 20: too soon (10 days) → Feb 20 is 41 days later.
    expect(effectiveRenewal(new Date("2027-01-20T12:00:00Z"), notice).toISOString()).toBe("2027-02-20T12:00:00.000Z");
    // Renews Feb 15 (36 days) → that one.
    expect(effectiveRenewal(new Date("2027-02-15T12:00:00Z"), notice).toISOString()).toBe("2027-02-15T12:00:00.000Z");
    // Exactly 30 days counts.
    expect(effectiveRenewal(new Date("2027-02-09T12:00:00Z"), notice).toISOString()).toBe("2027-02-09T12:00:00.000Z");
  });
  it("makes the move in Stripe only during the period that ends at that renewal", () => {
    const at = new Date("2027-02-20T12:00:00Z");
    expect(moveDueNow(at, new Date("2027-01-20T12:00:00Z"), new Date("2027-01-25T00:00:00Z"))).toBe(false);
    expect(moveDueNow(at, at, new Date("2027-02-10T00:00:00Z"))).toBe(false);
    expect(moveDueNow(at, at, new Date("2027-02-18T00:00:00Z"))).toBe(true);
    expect(moveDueNow(at, null, new Date("2027-02-20T00:00:00Z"))).toBe(false);
  });
});

describe("cost lines and notices", () => {
  const cents = (s: string) => parseMoney(s.replace(/[$,\s]/g, ""), "USD").amount;
  it("reads a cost line", () => {
    expect(readCostLine({ kind: "HOSTING", label: " Vercel Pro ", amount: "$20.00" }, cents)).toEqual({ kind: "HOSTING", label: "Vercel Pro", monthlyCents: 2000n });
    expect(readCostLine({ kind: "AI", label: "", amount: "1,250.5" }, cents)).toEqual({ kind: "AI", label: "AI usage", monthlyCents: 125_050n });
    expect(readCostLine({ kind: "NOPE", label: "", amount: "1" }, cents)).toHaveProperty("error");
    expect(readCostLine({ kind: "OTHER", label: "", amount: "abc" }, cents)).toHaveProperty("error");
    expect(readCostLine({ kind: "OTHER", label: "", amount: "-5" }, cents)).toHaveProperty("error");
  });
  it("tells owners the old and new price and the earliest date", () => {
    const n = priceNotice({ organizationName: "Sunny Scoops", divisionName: "Augustan OS Finance", oldCents: 2500n, newCents: 3100n, firstRenewalAfter: new Date("2027-02-09T00:00:00Z") });
    expect(n.subject).toBe("Augustan OS Finance: new monthly price");
    expect(n.text).toContain("from $25.00 to $31.00");
    expect(n.text).toContain("on or after February 9, 2027");
  });
});

describe("platform admin", () => {
  it("is named only by the PLATFORM_ADMIN_EMAILS setting, case ignored", () => {
    const env = { PLATFORM_ADMIN_EMAILS: " Admin@Example.test , second@example.test,not-an-email " };
    expect(platformAdminEmails(env)).toEqual(["admin@example.test", "second@example.test"]);
    expect(isPlatformAdmin("admin@example.TEST", env)).toBe(true);
    expect(isPlatformAdmin("customer@example.test", env)).toBe(false);
    expect(isPlatformAdmin(null, env)).toBe(false);
    expect(isPlatformAdmin("admin@example.test", {})).toBe(false);
  });
  it("its page isn't locked behind a division", () => {
    expect(divisionForPath("/platform")).toBeNull();
  });
});
