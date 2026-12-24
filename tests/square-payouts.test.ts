import { describe, expect, test } from "vitest";
import {
  depositStatuses,
  expectedDay,
  matchPayouts,
  payoutBreakdown,
  payoutFetchRange,
  readSquarePayouts,
} from "@/modules/finance/square-payouts";
import { suggestAll, type QueueAccount, type QueueLine, type QueuePayout } from "@/modules/bookkeeping/expense-agent";
import { SquareClient } from "@/modules/finance/square-client";
import { ToastApiError } from "@/modules/finance/toast-client";

const usd = (amount: number) => ({ amount, currency: "USD" });

describe("readSquarePayouts", () => {
  test("keeps readable deposits in the books' currency", () => {
    const { payouts, skipped } = readSquarePayouts(
      [
        { id: "po_1", status: "PAID", location_id: "L1", amount_money: usd(123456), arrival_date: "2026-12-10", created_at: "2026-12-09T06:00:00Z", end_to_end_id: "E2E" },
        { id: "po_2", status: "SENT", location_id: "L1", amount_money: usd(-2500), created_at: "2026-12-11T06:00:00Z" },
        { id: "po_3", amount_money: { amount: 500, currency: "CAD" }, created_at: "2026-12-11T06:00:00Z" },
        { id: "po_4", amount_money: usd(0), created_at: "2026-12-11T06:00:00Z" },
        { amount_money: usd(10), created_at: "2026-12-11T06:00:00Z" },
        { id: "po_6", amount_money: usd(10), created_at: "not a date" },
        null,
      ],
      "USD",
    );
    expect(skipped).toBe(5);
    expect(payouts).toEqual([
      { id: "po_1", status: "PAID", locationId: "L1", amount: 123456n, arrivalDate: "2026-12-10", createdAt: new Date("2026-12-09T06:00:00Z"), endToEndId: "E2E" },
      { id: "po_2", status: "SENT", locationId: "L1", amount: -2500n, arrivalDate: null, createdAt: new Date("2026-12-11T06:00:00Z"), endToEndId: null },
    ]);
  });
});

describe("payoutBreakdown", () => {
  test("sales, refunds, fees and the rest add up to the deposit", () => {
    const b = payoutBreakdown([
      { type: "CHARGE", gross_amount_money: usd(10000), fee_amount_money: usd(-290), net_amount_money: usd(9710) },
      { type: "CHARGE", gross_amount_money: usd(5000), fee_amount_money: usd(-145), net_amount_money: usd(4855) },
      { type: "REFUND", gross_amount_money: usd(-2000), fee_amount_money: usd(58), net_amount_money: usd(-1942) },
      { type: "DISPUTE", gross_amount_money: usd(-1000), net_amount_money: usd(-1000) },
      { type: "DEPOSIT_FEE", net_amount_money: usd(-150) },
      { type: "SQUARE_CAPITAL_PAYMENT", net_amount_money: usd(-300) },
    ]);
    expect(b).toEqual({ sales: 15000n, refunds: -2000n, fees: -290n - 145n + 58n - 150n, disputes: -1000n, other: -300n, net: 9710n + 4855n - 1942n - 1000n - 150n - 300n, entries: 6 });
    expect(b.sales + b.refunds + b.fees + b.disputes + b.other).toBe(b.net);
  });

  test("nothing in it", () => {
    expect(payoutBreakdown([])).toEqual({ sales: 0n, refunds: 0n, fees: 0n, disputes: 0n, other: 0n, net: 0n, entries: 0 });
  });
});

const payout = (id: string, amount: bigint, arrivalDate: string | null, createdAt = "2026-12-01T06:00:00Z", status = "PAID") => ({
  id,
  amount,
  arrivalDate,
  createdAt: new Date(createdAt),
  status,
});

describe("matching deposits to bank lines", () => {
  test("expected day: the arrival date, else the day after it was made", () => {
    expect(expectedDay(payout("a", 1n, "2026-12-10"))).toBe("2026-12-10");
    expect(expectedDay(payout("a", 1n, null, "2026-12-31T22:00:00Z"))).toBe("2027-01-01");
  });

  test("same amount, from a day early to 4 days late; each deposit once, closest first", () => {
    const payouts = [payout("p1", 50000n, "2026-12-10"), payout("p2", 50000n, "2026-12-12"), payout("p3", 7000n, "2026-12-10"), payout("p4", 9000n, "2026-12-10", undefined, "FAILED")];
    const lines = [
      { id: "a", date: "2026-12-12", amount: 50000n },
      { id: "b", date: "2026-12-10", amount: 50000n },
      { id: "c", date: "2026-12-15", amount: 7000n }, // 5 days late: no
      { id: "d", date: "2026-12-09", amount: 7000n }, // a day early: yes
      { id: "e", date: "2026-12-10", amount: 9000n }, // failed payout: no
      { id: "f", date: "2026-12-10", amount: -50000n }, // money out: no
    ];
    const m = matchPayouts(lines, payouts);
    expect(m.get("a")?.id).toBe("p2");
    expect(m.get("b")?.id).toBe("p1");
    expect(m.get("d")?.id).toBe("p3");
    expect(m.has("c")).toBe(false);
    expect(m.has("e")).toBe(false);
    expect(m.has("f")).toBe(false);
  });

  test("withdrawals match money out", () => {
    const m = matchPayouts([{ id: "x", date: "2026-12-10", amount: -2500n }], [payout("p", -2500n, "2026-12-10")]);
    expect(m.get("x")?.id).toBe("p");
  });

  test("where each deposit stands", () => {
    const payouts = [
      payout("booked", 100n, "2026-12-10"),
      payout("queued", 200n, "2026-12-10"),
      payout("late", 300n, "2026-12-10"),
      payout("soon", 400n, "2026-12-13"),
      payout("failed", 500n, "2026-12-10", undefined, "FAILED"),
    ];
    const s = depositStatuses(
      payouts,
      [{ id: "j1", entryId: "E1", number: 12, date: "2026-12-11", amount: 100n }],
      [
        { id: "q1", date: "2026-12-11", amount: 200n },
        { id: "q2", date: "2026-12-11", amount: 100n },
      ],
      "2026-12-15",
    );
    expect(s.get("booked")).toEqual({ kind: "in_books", entryId: "E1", number: 12, date: "2026-12-11" });
    expect(s.get("queued")).toEqual({ kind: "in_queue", lineId: "q1", date: "2026-12-11" });
    expect(s.get("late")).toEqual({ kind: "not_found" });
    expect(s.get("soon")).toEqual({ kind: "on_the_way" });
    expect(s.get("failed")).toEqual({ kind: "failed" });
  });

  test("fetch window: 60 days the first time, then 10 days before the newest", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    expect(payoutFetchRange(now, null)).toEqual({ begin: "2026-10-25T12:00:00.000Z", end: "2026-12-24T12:00:00.000Z" });
    expect(payoutFetchRange(now, new Date("2026-12-20T00:00:00Z")).begin).toBe("2026-12-10T00:00:00.000Z");
    expect(payoutFetchRange(now, new Date("2026-01-01T00:00:00Z")).begin).toBe("2026-10-25T12:00:00.000Z");
  });
});

describe("the Review queue suggests deposits", () => {
  const accounts: QueueAccount[] = [
    { id: "bank", code: "1010", name: "Checking", type: "ASSET" },
    { id: "card", code: "2100", name: "Visa", type: "LIABILITY" },
    { id: "clearing", code: "1100", name: "Card deposits in transit", type: "ASSET" },
    { id: "sales", code: "4000", name: "Sales", type: "INCOME" },
  ];
  const shops = [
    { id: "s1", name: "Downtown", code: "S1" },
    { id: "s2", name: "Riverside", code: "S2" },
  ];
  const deposit: QueuePayout = { ...payout("p1", 81234n, "2026-12-10"), locationId: "s2", shopName: "Riverside" };

  test("a bank line matching a deposit: from 1100 at the deposit's shop, approvable", () => {
    const lines: QueueLine[] = [
      { id: "l1", accountId: "bank", date: "2026-12-11", description: "SQUARE INC DEPOSIT 241210", amount: 81234n },
      { id: "l2", accountId: "card", date: "2026-12-11", description: "REFUND", amount: 81234n },
    ];
    const s = suggestAll({ accounts, shops, rules: [{ id: "r", contains: "square", direction: "ANY", accountId: "sales", locationId: null, vendor: null, memo: null }], lines, book: new Map(), payouts: [deposit] });
    const one = s.get("l1")!;
    expect(one.source).toBe("payout");
    expect(one.accountId).toBe("clearing");
    expect(one.locationId).toBe("s2");
    expect(one.confidence).toBe(97);
    expect(one.memo).toBe("Square deposit for Riverside, paid 12/10");
    expect(one.flags.map((f) => f.kind)).toEqual(["transfer"]);
    // Card statement lines are never deposits.
    expect(s.get("l2")!.source).not.toBe("payout");
  });

  test("no deposit, or no 1100 account: the usual suggestions", () => {
    const lines: QueueLine[] = [{ id: "l1", accountId: "bank", date: "2026-12-20", description: "SQUARE INC DEPOSIT", amount: 81234n }];
    expect(suggestAll({ accounts, shops, rules: [], lines, book: new Map(), payouts: [deposit] }).get("l1")!.source).not.toBe("payout");
    const withoutClearing = accounts.filter((a) => a.code !== "1100");
    const near: QueueLine[] = [{ ...lines[0], date: "2026-12-10" }];
    expect(suggestAll({ accounts: withoutClearing, shops, rules: [], lines: near, book: new Map(), payouts: [deposit] }).get("l1")!.source).not.toBe("payout");
  });
});

describe("SquareClient deposits", () => {
  const settings = { host: "https://connect.squareup.com", accessToken: "tok", timeZone: "America/Chicago" };

  test("pages through payouts and their entries", async () => {
    const urls: string[] = [];
    const fake = async (url: string) => {
      urls.push(url);
      const u = new URL(url);
      const body =
        u.pathname === "/v2/payouts"
          ? u.searchParams.get("cursor")
            ? { payouts: [{ id: "po_2" }] }
            : { payouts: [{ id: "po_1" }], cursor: "next" }
          : { payout_entries: [{ id: "e1" }] };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const client = new SquareClient(settings, fake);
    expect(await client.payouts("L1", "2026-12-01T00:00:00Z", "2026-12-24T00:00:00Z")).toEqual([{ id: "po_1" }, { id: "po_2" }]);
    expect(urls[0]).toContain("location_id=L1");
    expect(urls[0]).toContain("begin_time=2026-12-01T00%3A00%3A00Z");
    expect(await client.payoutEntries("po/1")).toEqual([{ id: "e1" }]);
    expect(urls[2]).toContain("/v2/payouts/po%2F1/payout-entries");
  });

  test("a token without PAYOUTS_READ says so", async () => {
    const client = new SquareClient(settings, async () => new Response("{}", { status: 403 }));
    await expect(client.payouts("L1", "a", "b")).rejects.toThrow(ToastApiError);
    await expect(client.payouts("L1", "a", "b")).rejects.toThrow(/PAYOUTS_READ/);
  });
});
