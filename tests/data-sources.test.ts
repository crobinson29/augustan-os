// "What's connected" and the coverage every period answer carries.
import { describe, expect, test } from "vitest";
import { applyCoverage, describeSources, type SourceFacts } from "@/modules/finance/data-sources";

const facts: SourceFacts = {
  today: "2026-12-23",
  pos: { provider: "TOAST", shopsLinked: 4, shops: 4, lastSuccess: "2026-12-23", through: "2026-12-22", lastError: null },
  bankFeed: null,
  onlinePayments: false,
  books: { from: "2024-12-01", to: "2026-12-22" },
  lastBankImport: null,
  lastTimecards: { week: "2026-12-14", approved: false },
  lastPayRun: null,
};

describe("what's connected", () => {
  test("working, missing and partly set up", () => {
    const d = describeSources(facts);
    expect(d.rows.find((r) => r.name === "POS")).toMatchObject({ value: "Connected", status: "ok" });
    expect(d.rows.find((r) => r.name === "POS")?.detail).toContain("daily sales and time entries");
    expect(d.answer).toBe("Working: POS, Books. Missing or partly set up: Bank feed, Online invoice payments, Timecards, Pay runs.");
  });
  test("stale and broken connections", () => {
    const stale = describeSources({ ...facts, pos: { ...facts.pos!, through: "2026-12-10" } });
    expect(stale.rows[0]).toMatchObject({ value: "Stale", status: "partial" });
    const broken = describeSources({ ...facts, pos: { ...facts.pos!, lastError: "The POS refused the credentials." } });
    expect(broken.rows[0].status).toBe("error");
    expect(broken.answer.startsWith("Needs attention: POS.")).toBe(true);
    expect(describeSources({ ...facts, pos: { ...facts.pos!, provider: "SQUARE" } }).rows[0].detail).toContain("time cards not supported yet");
  });
});

describe("coverage on period answers", () => {
  const result: Parameters<typeof applyCoverage>[0] = { answer: "Net sales were $10,000.", figures: [{ label: "Net sales", value: "$10,000" }], table: { columns: [], rows: [] } };
  test("nothing recorded: unavailable, figures removed, never $0", () => {
    const r = applyCoverage(result, { label: "March 2024", entries: 0, books: { from: "2024-12-01", to: "2026-12-22" }, missing: [] });
    expect(r.status).toBe("unavailable");
    expect(r.figures).toEqual([]);
    expect(r.table).toBeUndefined();
    expect(r.answer).toBe("Nothing is recorded in the books for March 2024, so there's no figure to show: that's missing data, not $0. The books run from Dec 1, 2024 to Dec 22, 2026.");
    expect(r.nextStep).toContain("Ask about a period the books cover");
  });
  test("gaps: incomplete, said before the answer", () => {
    const r = applyCoverage(result, { label: "November 2026", entries: 410, books: null, missing: ["No POS sales recorded Nov 3 to 5 for Riverside"] });
    expect(r.status).toBe("incomplete");
    expect(r.answer).toBe("Incomplete data for November 2026: No POS sales recorded Nov 3 to 5 for Riverside. Figures below leave that out.\nNet sales were $10,000.");
    expect(r.dataUsed?.[0]).toEqual({ name: "Books", detail: "November 2026: 410 entries", status: "partial" });
    expect(r.figures).toHaveLength(1);
  });
  test("all there: unchanged answer, the books listed", () => {
    const r = applyCoverage(result, { label: "November 2026", entries: 410, books: null, missing: [] });
    expect(r.answer).toBe(result.answer);
    expect(r.status).toBeUndefined();
    expect(r.dataUsed).toEqual([{ name: "Books", detail: "November 2026: 410 entries", status: "ok" }]);
  });
});
