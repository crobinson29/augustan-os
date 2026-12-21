import { describe, expect, test } from "vitest";
import {
  SQUARE_HOST,
  SQUARE_VERSION,
  squareCents,
  squareDayRange,
  squareDayTotals,
  squareTenderField,
  startOfDayIn,
  type SquareOrder,
  type SquareRefund,
} from "@/modules/finance/square-api";
import { SquareClient } from "@/modules/finance/square-client";
import { readToastConnection, readToastGuid } from "@/modules/finance/toast-api";
import { ToastApiError } from "@/modules/finance/toast-client";

const usd = (amount: number) => ({ amount, currency: "USD" });

describe("Square money", () => {
  test("cents as sent (numbers or text)", () => {
    expect(squareCents(usd(1234))).toBe(1234n);
    expect(squareCents({ amount: "-9" })).toBe(-9n);
    expect(squareCents(null)).toBe(0n);
    expect(squareCents({ amount: 1.5 })).toBe(0n);
  });

  test("tender types", () => {
    expect(squareTenderField("CARD")).toBe("card");
    expect(squareTenderField("WALLET")).toBe("card");
    expect(squareTenderField("CASH")).toBe("cash");
    expect(squareTenderField("SQUARE_GIFT_CARD")).toBe("giftRedeemed");
    expect(squareTenderField("THIRD_PARTY_CARD")).toBe("otherPayments");
    expect(squareTenderField("NO_SALE")).toBeNull();
  });
});

describe("squareDayTotals", () => {
  const orders: SquareOrder[] = [
    {
      state: "COMPLETED",
      line_items: [{ item_type: "ITEM", gross_sales_money: usd(1000), total_discount_money: usd(100) }],
      total_tax_money: usd(72),
      tenders: [{ type: "CARD", amount_money: usd(1172), tip_money: usd(200), processing_fee_money: usd(40) }],
    },
    {
      state: "COMPLETED",
      line_items: [{ item_type: "GIFT_CARD", gross_sales_money: usd(2500) }],
      tenders: [{ type: "CASH", amount_money: usd(2500) }],
    },
    {
      state: "COMPLETED",
      line_items: [{ item_type: "CUSTOM_AMOUNT", gross_sales_money: usd(500) }],
      service_charges: [
        { type: "AUTO_GRATUITY", applied_money: usd(150) },
        { type: "CUSTOM", applied_money: usd(50) },
      ],
      total_tax_money: usd(40),
      tenders: [{ type: "SQUARE_GIFT_CARD", amount_money: usd(740) }],
    },
    // A return order (no line items) only counts through the refunds list.
    { state: "COMPLETED", line_items: [], tenders: [] },
    // Not finished: left out.
    { state: "OPEN", line_items: [{ gross_sales_money: usd(999) }], tenders: [{ type: "CASH", amount_money: usd(999) }] },
  ];
  const refunds: SquareRefund[] = [
    { status: "COMPLETED", amount_money: usd(300), destination_type: "CARD", processing_fee: [{ amount_money: usd(-9) }] },
    { status: "PENDING", amount_money: usd(5000), destination_type: "CARD" },
  ];

  test("adds a day up by kind, balanced", () => {
    const day = squareDayTotals(orders, refunds);
    expect(day).toMatchObject({
      netSales: 1400n,
      giftCardSales: 2500n,
      serviceCharges: 50n,
      tips: 350n,
      tax: 112n,
      refunds: 300n,
      card: 872n,
      cash: 2500n,
      giftRedeemed: 740n,
      otherPayments: 0n,
      fees: 31n,
      orders: 3,
    });
    expect(day.difference).toBe(0n);
  });

  test("an empty day", () => {
    const day = squareDayTotals([], []);
    expect(day.orders).toBe(0);
    expect(day.refunds).toBe(0n);
    expect(day.difference).toBe(0n);
  });

  test("an unpaid order shows as a difference", () => {
    const day = squareDayTotals([{ state: "COMPLETED", line_items: [{ gross_sales_money: usd(500) }], tenders: [] }]);
    expect(day.difference).toBe(-500n);
  });
});

describe("days where the shops are", () => {
  test("midnight in the shops' time zone", () => {
    expect(startOfDayIn("2026-07-01", "America/Chicago").toISOString()).toBe("2026-07-01T05:00:00.000Z");
    expect(startOfDayIn("2026-01-15", "America/Chicago").toISOString()).toBe("2026-01-15T06:00:00.000Z");
    expect(startOfDayIn("2026-01-15", "Pacific/Honolulu").toISOString()).toBe("2026-01-15T10:00:00.000Z");
  });

  test("a day as Square's inclusive range, 23 hours when the clocks go forward", () => {
    expect(squareDayRange("2026-03-08", "America/Chicago")).toEqual({
      start: "2026-03-08T06:00:00.000Z",
      end: "2026-03-09T04:59:59.999Z",
    });
    expect(squareDayRange("2026-11-01", "America/New_York")).toEqual({
      start: "2026-11-01T04:00:00.000Z",
      end: "2026-11-02T04:59:59.999Z",
    });
  });
});

describe("Square connection", () => {
  test("location IDs", () => {
    expect(readToastGuid(" L8GBZ6QJ8B7A1 ")).toBe("L8GBZ6QJ8B7A1");
    expect(readToastGuid("3F2504E0-4F89-11D3-9A0C-0305E82C3301")).toBe("3f2504e0-4f89-11d3-9a0c-0305e82c3301");
    expect(readToastGuid("shop-1")).toBe("invalid");
    expect(readToastGuid("ABC")).toBe("invalid");
  });

  const text = { provider: "SQUARE", apiHost: "", clientId: "", clientSecret: "", timeZone: "America/Chicago" };
  const token = "EAAAl0ngT0kenValue1234567890abcdef";

  test("an access token, always for Square's own address", () => {
    expect(readToastConnection({ ...text, accessToken: token }, { hasCredentials: false })).toEqual({
      values: { provider: "SQUARE", apiHost: SQUARE_HOST, accessToken: token, timeZone: "America/Chicago" },
    });
    // A hostname typed for the other kind of POS is ignored.
    expect(readToastConnection({ ...text, apiHost: "https://evil.example", accessToken: token }, { hasCredentials: false })).toMatchObject({
      values: { apiHost: SQUARE_HOST },
    });
  });

  test("required the first time, kept after", () => {
    expect(readToastConnection({ ...text, accessToken: "" }, { hasCredentials: false })).toHaveProperty("error");
    expect(readToastConnection({ ...text, accessToken: "" }, { hasCredentials: true })).toMatchObject({ values: { accessToken: null } });
    expect(readToastConnection({ ...text, accessToken: "EAAA with spaces in it 123" }, { hasCredentials: false })).toHaveProperty("error");
    expect(readToastConnection({ ...text, accessToken: "short" }, { hasCredentials: false })).toHaveProperty("error");
    expect(readToastConnection({ ...text, accessToken: token, timeZone: "" }, { hasCredentials: false })).toEqual({
      error: "Choose the shops' time zone.",
    });
  });

  test("the other kind of POS by default", () => {
    const read = readToastConnection(
      { apiHost: "ws-api.toasttab.com", clientId: "id", clientSecret: "secret", timeZone: "America/Chicago" },
      { hasCredentials: false },
    );
    expect(read).toMatchObject({ values: { provider: "TOAST", apiHost: "https://ws-api.toasttab.com" } });
  });
});

describe("SquareClient", () => {
  type Call = { url: string; init: RequestInit };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fake = (answers: Response[]) => {
    const calls: Call[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = answers.shift();
      if (!next) throw new Error("no more answers");
      return next;
    };
    return { calls, fetchFn };
  };
  const settings = { host: SQUARE_HOST, accessToken: "tok-123", timeZone: "America/Chicago" };

  test("searches a day's completed orders, page by page", async () => {
    const { calls, fetchFn } = fake([
      json({ orders: [{ id: "a" }], cursor: "next" }),
      json({ orders: [{ id: "b" }] }),
    ]);
    const orders = await new SquareClient(settings, fetchFn, async () => {}).ordersForDay("L1", "2026-07-01");
    expect(orders.map((o) => o.id)).toEqual(["a", "b"]);
    expect(calls[0].url).toBe(`${SQUARE_HOST}/v2/orders/search`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok-123");
    expect(headers["Square-Version"]).toBe(SQUARE_VERSION);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      location_ids: ["L1"],
      query: {
        filter: {
          state_filter: { states: ["COMPLETED"] },
          date_time_filter: { closed_at: { start_at: "2026-07-01T05:00:00.000Z", end_at: "2026-07-02T04:59:59.999Z" } },
        },
        sort: { sort_field: "CLOSED_AT" },
      },
    });
    expect(body.cursor).toBeUndefined();
    expect(JSON.parse(String(calls[1].init.body)).cursor).toBe("next");
  });

  test("lists the day's completed refunds for the location", async () => {
    const { calls, fetchFn } = fake([json({ refunds: [{ status: "COMPLETED", amount_money: usd(5) }] })]);
    const refunds = await new SquareClient(settings, fetchFn).refundsForDay("L1", "2026-07-01");
    expect(refunds).toHaveLength(1);
    const url = new URL(calls[0].url);
    expect(url.pathname).toBe("/v2/refunds");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      location_id: "L1",
      status: "COMPLETED",
      begin_time: "2026-07-01T05:00:00.000Z",
      end_time: "2026-07-02T04:59:59.999Z",
    });
  });

  test("a day added up from both", async () => {
    const { fetchFn } = fake([
      json({ orders: [{ state: "COMPLETED", line_items: [{ gross_sales_money: usd(500) }], tenders: [{ type: "CASH", amount_money: usd(500) }] }] }),
      json({}),
    ]);
    const day = await new SquareClient(settings, fetchFn).dayTotals("L1", "2026-07-01");
    expect(day).toMatchObject({ netSales: 500n, cash: 500n, orders: 1, difference: 0n });
  });

  test("a refused token says what to do", async () => {
    const { fetchFn } = fake([json({ errors: [{ code: "UNAUTHORIZED" }] }, 401)]);
    await expect(new SquareClient(settings, fetchFn).locations()).rejects.toThrow(ToastApiError);
    const again = fake([json({}, 401)]);
    await expect(new SquareClient(settings, again.fetchFn).locations()).rejects.toThrow(/access token/);
  });

  test("locations", async () => {
    const { fetchFn } = fake([json({ locations: [{ id: "L1", name: "Main", status: "ACTIVE" }] })]);
    expect(await new SquareClient(settings, fetchFn).check()).toEqual([{ id: "L1", name: "Main", status: "ACTIVE" }]);
  });
});
