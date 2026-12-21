import { describe, expect, it } from "vitest";
import { owed, paid, posDayLines, type PosDay } from "@/modules/finance/pos-import";
import {
  addDays,
  businessDateParam,
  datesFrom,
  isTimeZone,
  readToastConnection,
  readToastGuid,
  readToastHost,
  toCents,
  todayIn,
  toastDayProblem,
  toastDayTotals,
  type ToastOrder,
} from "@/modules/finance/toast-api";
import { ToastApiError, ToastClient } from "@/modules/finance/toast-client";

// All orders and amounts here are made up.
const order = (o: Partial<ToastOrder> = {}): ToastOrder => ({
  guid: "o1",
  businessDate: 20261214,
  checks: [
    {
      taxAmount: 0.9,
      selections: [
        { price: 6.5 },
        { price: 3.5 },
        { price: 2, voided: true },
      ],
      payments: [{ type: "CREDIT", amount: 10.9, tipAmount: 1.5, paymentStatus: "CAPTURED" }],
    },
  ],
  ...o,
});

describe("toastDayTotals", () => {
  it("adds up sales, tax, tips and payments, leaving out voided items", () => {
    const d = toastDayTotals([order()]);
    expect(d.netSales).toBe(1000n);
    expect(d.tax).toBe(90n);
    expect(d.tips).toBe(150n);
    expect(d.card).toBe(1240n); // Toast's amount excludes the tip; the guest paid both
    expect(d.orders).toBe(1);
    expect(paid(d)).toBe(owed(d));
    expect(d.difference).toBe(0n);
  });

  it("leaves out voided and deleted orders and checks, and failed card payments", () => {
    const d = toastDayTotals([
      order({ voided: true }),
      order({ deleted: true }),
      order({ checks: [{ voided: true, selections: [{ price: 5 }] }] }),
      order({
        checks: [
          {
            selections: [{ price: 5 }],
            payments: [
              { type: "CREDIT", amount: 5, paymentStatus: "DENIED" },
              { type: "CREDIT", amount: 5, paymentStatus: "VOIDED" },
              { type: "CASH", amount: 5, voidInfo: { voidUser: {} } },
              { type: "CASH", amount: 5 },
            ],
          },
        ],
      }),
    ]);
    expect(d.orders).toBe(2);
    expect(d.netSales).toBe(500n);
    expect(d.card).toBe(0n);
    expect(d.cash).toBe(500n);
  });

  it("sorts gift cards, service charges, gratuities and payment types", () => {
    const d = toastDayTotals([
      order({
        checks: [
          {
            taxAmount: 0,
            selections: [{ price: 25, deferred: true }, { price: 4 }],
            appliedServiceCharges: [
              { chargeAmount: 2, gratuity: true },
              { chargeAmount: 1 },
              { chargeAmount: 0.02, serviceChargeCategory: "CASH_ROUNDING" },
            ],
            payments: [
              { type: "GIFTCARD", amount: 4 },
              { type: "TOAST_SV", amount: 1 },
              { type: "OTHER", amount: 27 },
            ],
          },
        ],
      }),
    ]);
    expect(d.giftCardSales).toBe(2500n);
    expect(d.netSales).toBe(400n);
    expect(d.tips).toBe(200n);
    expect(d.serviceCharges).toBe(100n);
    expect(d.giftRedeemed).toBe(500n);
    expect(d.otherPayments).toBe(2700n);
    expect(d.difference).toBe(0n);
  });

  it("takes refunds made that day off sales, tips and the payment type", () => {
    const d = toastDayTotals([], [{ type: "CREDIT", refund: { refundAmount: 4.25, tipRefundAmount: 0.5 } }]);
    expect(d.refunds).toBe(425n);
    expect(d.tips).toBe(-50n);
    expect(d.card).toBe(-475n);
    expect(d.difference).toBe(0n);
  });
});

describe("a Toast day becomes a balanced entry", () => {
  it("balances, with a few cents to over/short", () => {
    const t = toastDayTotals([
      order({
        checks: [
          {
            taxAmount: 0.9,
            selections: [{ price: 10 }],
            payments: [{ type: "CREDIT", amount: 10.9, tipAmount: 1.5 }, { type: "CASH", amount: 0.03 }],
          },
        ],
      }),
    ]);
    expect(toastDayProblem(t)).toBeNull();
    const day: PosDay = { ...t, date: "2026-12-14", locationName: "Shop", rows: t.orders, overShort: t.difference };
    const lines = posDayLines(day);
    const sum = (k: "debit" | "credit") => lines.reduce((s, l) => s + l[k], 0n);
    expect(sum("debit")).toBe(sum("credit"));
    expect(lines.find((l) => l.code === "6950")).toEqual({ code: "6950", debit: 0n, credit: 3n });
  });

  it("refuses a day that's more than $1.00 off", () => {
    const t = toastDayTotals([order({ checks: [{ selections: [{ price: 10 }], payments: [] }] })]);
    expect(toastDayProblem(t)).toMatch(/differ by \$10\.00/);
  });
});

describe("Toast helpers", () => {
  it("turns dollars into cents exactly", () => {
    expect(toCents(8.5)).toBe(850n);
    expect(toCents(0.1 + 0.2)).toBe(30n);
    expect(toCents(19.99)).toBe(1999n);
    expect(toCents(null)).toBe(0n);
    expect(toCents(Number.NaN)).toBe(0n);
  });

  it("handles dates", () => {
    expect(businessDateParam("2026-12-14")).toBe("20261214");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(datesFrom("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(datesFrom("2026-12-02", "2026-12-01")).toEqual([]);
    // 03:00 UTC on Dec 15 is still Dec 14 in Chicago.
    expect(todayIn("America/Chicago", new Date("2026-12-15T03:00:00Z"))).toBe("2026-12-14");
  });

  it("reads restaurant IDs", () => {
    expect(readToastGuid(" 3F2504E0-4F89-11D3-9A0C-0305E82C3301 ")).toBe("3f2504e0-4f89-11d3-9a0c-0305e82c3301");
    expect(readToastGuid("")).toBeNull();
    expect(readToastGuid("shop-1")).toBe("invalid");
  });

  it("reads Toast's API address: only Toast's own https servers (a local test one in development)", () => {
    expect(readToastHost("ws-api.toasttab.com/")).toBe("https://ws-api.toasttab.com");
    expect(readToastHost(" https://WS-sandbox-api.eng.toasttab.com ")).toBe("https://ws-sandbox-api.eng.toasttab.com");
    expect(readToastHost("http://ws-api.toasttab.com")).toBeNull();
    expect(readToastHost("api.example.test")).toBeNull();
    expect(readToastHost("https://toasttab.com.evil.test")).toBeNull();
    expect(readToastHost("https://eviltoasttab.com")).toBeNull();
    expect(readToastHost("https://ws-api.toasttab.com/path?x=1")).toBeNull();
    expect(readToastHost("https://ws-api.toasttab.com:8443")).toBeNull();
    expect(readToastHost("http://127.0.0.1:4555")).toBeNull();
    expect(readToastHost("http://127.0.0.1:4555", { allowLocal: true })).toBe("http://127.0.0.1:4555");
    expect(readToastHost("")).toBeNull();
    expect(isTimeZone("America/Chicago")).toBe(true);
    expect(isTimeZone("Mars/Base")).toBe(false);
  });
});

describe("readToastConnection (typed in on the Toast tab)", () => {
  const text = { apiHost: "ws-api.toasttab.com", clientId: "client-123", clientSecret: "s3cret", timeZone: "" };
  const first = { hasCredentials: false };

  it("the first time, needs the address, client ID, secret and time zone (none is assumed)", () => {
    expect(readToastConnection({ ...text, timeZone: "America/New_York" }, first)).toEqual({
      values: { provider: "TOAST", apiHost: "https://ws-api.toasttab.com", clientId: "client-123", clientSecret: "s3cret", timeZone: "America/New_York" },
    });
    expect(readToastConnection(text, first)).toEqual({ error: "Choose the shops' time zone." });
    expect(readToastConnection({ ...text, timeZone: "America/New_York", clientId: "" }, first)).toEqual({ error: "Type the client ID from your POS." });
    expect(readToastConnection({ ...text, timeZone: "America/New_York", clientSecret: " " }, first)).toEqual({ error: "Type the client secret from your POS." });
    expect(readToastConnection({ ...text, apiHost: "http://ws-api.toasttab.com" }, first)).toHaveProperty("error");
  });

  it("once saved, an empty ID or secret keeps the saved one (null)", () => {
    const r = readToastConnection({ ...text, clientId: "", clientSecret: "", timeZone: "America/Denver" }, { hasCredentials: true });
    expect(r).toEqual({ values: { provider: "TOAST", apiHost: "https://ws-api.toasttab.com", clientId: null, clientSecret: null, timeZone: "America/Denver" } });
  });

  it("refuses pasted spaces, very long values and unknown time zones", () => {
    expect(readToastConnection({ ...text, timeZone: "America/New_York", clientSecret: "s3 cret" }, first)).toMatchObject({ error: expect.stringMatching(/spaces/) });
    expect(readToastConnection({ ...text, timeZone: "America/New_York", clientId: "x".repeat(201) }, first)).toMatchObject({ error: expect.stringMatching(/too long/) });
    expect(readToastConnection({ ...text, timeZone: "Mars/Base" }, first)).toEqual({ error: `"Mars/Base" isn't a time zone, e.g. America/Chicago.` });
  });
});

describe("ToastClient (a fake Toast)", () => {
  const settings = { host: "https://api.example.test", clientId: "id", clientSecret: "secret" };
  type Call = { url: string; init: RequestInit };
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  function fake(handler: (url: string, n: number) => Response) {
    const calls: Call[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return handler(url, calls.length);
    };
    return { calls, client: new ToastClient(settings, fetchFn, async () => {}) };
  }
  const login = () => json({ token: { accessToken: "tok", expiresIn: 3600 }, status: "SUCCESS" });

  it("signs in once and reads every page of a day's orders", async () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ guid: `o${i}` }));
    const { calls, client } = fake((url) => {
      if (url.endsWith("/authentication/v1/authentication/login")) return login();
      if (url.includes("page=1")) return json(page(100));
      return json(page(7));
    });
    const orders = await client.ordersForDay("guid-1", "2026-12-14");
    expect(orders).toHaveLength(107);
    expect(calls.filter((c) => c.url.includes("login"))).toHaveLength(1);
    const login0 = JSON.parse(String(calls[0].init.body));
    expect(login0).toEqual({ clientId: "id", clientSecret: "secret", userAccessType: "TOAST_MACHINE_CLIENT" });
    const get = calls[1];
    expect(get.url).toBe("https://api.example.test/orders/v2/ordersBulk?businessDate=20261214&pageSize=100&page=1");
    expect((get.init.headers as Record<string, string>)["Toast-Restaurant-External-ID"]).toBe("guid-1");
    expect((get.init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(get.init.method).toBe("GET");
  });

  it("waits and tries again when Toast says too many requests", async () => {
    let tries = 0;
    const { client } = fake((url) => {
      if (url.includes("login")) return login();
      tries++;
      return tries === 1 ? json({}, 429, { "retry-after": "1" }) : json([]);
    });
    expect(await client.ordersForDay("g", "2026-12-14")).toEqual([]);
    expect(tries).toBe(2);
  });

  it("explains refused credentials", async () => {
    const { client } = fake(() => json({ message: "no" }, 401));
    await expect(client.check()).rejects.toThrow(ToastApiError);
    await expect(client.check()).rejects.toThrow(/client ID and secret/);
  });

  it("reads the payments refunded on a day", async () => {
    const guid = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
    const { calls, client } = fake((url) => {
      if (url.includes("login")) return login();
      if (url.includes("refundBusinessDate=20261214")) return json([guid, "not-a-guid"]);
      return json({ guid, type: "CASH", refund: { refundAmount: 3 } });
    });
    const refunds = await client.refundsForDay("g", "2026-12-14");
    expect(refunds).toHaveLength(1);
    expect(calls.at(-1)!.url).toContain(`/orders/v2/payments/${guid}`);
  });
});
