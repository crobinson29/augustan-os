import { describe, expect, test } from "vitest";
import { aiOffReason, aiSettings, costNano, formatNano, overCap, readCap, usageSummary } from "@/modules/finance/ai-chat";

const key = { ANTHROPIC_API_KEY: "k" };
const choice = (consented: boolean, capCents: bigint, spentNano: bigint) => ({ consented, capCents, spentNano });

describe("owner's choice and the monthly cap", () => {
  test("a real organization is on once its owner agreed", () => {
    expect(aiSettings(key, "real-shop", choice(false, 500n, 0n))).toEqual({ on: false, why: "not_allowed" });
    expect(aiSettings(key, "real-shop", choice(true, 500n, 0n))).toEqual({ on: true, model: "claude-haiku-5-5" });
  });
  test("no key beats everything; the cap pauses even the demo", () => {
    expect(aiSettings({}, "real-shop", choice(true, 500n, 0n))).toEqual({ on: false, why: "no_key" });
    expect(aiSettings(key, "demo-creamery", choice(false, 500n, 5_000_000_000n))).toEqual({ on: false, why: "over_cap" });
    expect(aiSettings(key, "demo-creamery", choice(false, 500n, 4_999_999_999n)).on).toBe(true);
  });
  test("a cap of $0 turns it off", () => {
    expect(overCap(0n, 0n)).toBe(true);
    expect(overCap(9_999_999n, 1n)).toBe(false);
    expect(overCap(10_000_000n, 1n)).toBe(true);
  });
  test("reasons in plain words", () => {
    expect(aiOffReason("over_cap")).toContain("until next month");
    expect(aiOffReason("not_allowed")).toContain("Settings → AI");
  });
});

describe("readCap", () => {
  test.each([
    ["5", 500n],
    ["$12.5", 1250n],
    ["0", 0n],
    ["100.00", 10_000n],
  ])("%s → %s cents", (t, want) => expect(readCap(t)).toBe(want));
  test.each(["", "abc", "1.234", "-5", "100.01", "2500"])("refuses %j", (t) => expect(typeof readCap(t)).toBe("object"));
});

describe("cost", () => {
  test("from the price list, exact in billionths of a dollar", () => {
    expect(costNano("claude-haiku-5-5", 10_000, 1_000)).toBe(1_500_000n);
    expect(costNano("unknown", 1, 1)).toBeNull();
    expect(formatNano(1_500_000n)).toBe("$0.0015");
    expect(formatNano(0n)).toBe("$0.0000");
    expect(formatNano(1n)).toBe("$0.0001");
    expect(formatNano(12_345_600_000n)).toBe("$12.3456");
  });
});

describe("usageSummary", () => {
  const now = new Date("2026-12-24T12:00:00Z");
  const row = (feature: string, costNano: bigint, at: string) => ({ feature, costNano, inputTokens: 1, outputTokens: 1, createdAt: new Date(at) });
  test("this month by feature (biggest first) and six months, older left out", () => {
    const s = usageSummary(
      [row("chat", 100n, "2026-12-01T00:00:00Z"), row("chat", 50n, "2026-12-20T00:00:00Z"), row("bill-reading", 400n, "2026-12-02T00:00:00Z"), row("chat", 7n, "2026-11-30T23:59:59Z"), row("chat", 9n, "2026-06-30T00:00:00Z")],
      now,
    );
    expect(s.spentNano).toBe(550n);
    expect(s.features).toEqual([{ feature: "bill-reading", costNano: 400n, calls: 1 }, { feature: "chat", costNano: 150n, calls: 2 }]);
    expect(s.months.map((m) => m.month)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
    expect(s.months[1]).toEqual({ month: "2026-11", costNano: 7n, calls: 1 });
  });
});
