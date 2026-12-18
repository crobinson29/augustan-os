import { describe, expect, test } from "vitest";
import { exampleQuestions, interpretCommand } from "@/modules/finance/command";

const today = new Date(Date.UTC(2026, 11, 18)); // Dec 18, 2026
const shops = [
  { id: "1", name: "Downtown", code: "S1" },
  { id: "2", name: "Riverside", code: "S2" },
  { id: "3", name: "Mall", code: "S3" },
  { id: "4", name: "Lakeside", code: "S4" },
];
const ask = (q: string) => interpretCommand(q, shops, today);

describe("picking the tool, period and shop", () => {
  test("profit questions", () => {
    expect(ask("How did we do last month?")).toEqual({
      tool: "profit_and_loss",
      input: { period: "2026-11-01 to 2026-11-30" },
      understood: "Profit & loss · All shops · November 2026",
    });
    expect(ask("sales at the Mall this year")).toMatchObject({
      tool: "profit_and_loss",
      input: { shop: "S3", period: "2026-01-01 to 2026-12-18" },
    });
  });

  test("cost ratio questions, with shop names or codes", () => {
    expect(ask("Labor at Lakeside in July")).toEqual({
      tool: "cost_ratios",
      input: { shop: "S4", period: "2026-07-01 to 2026-07-31" },
      understood: "Cost ratios · Lakeside · July 2026",
    });
    expect(ask("food cost % for s2 in Q3")).toMatchObject({ tool: "cost_ratios", input: { shop: "S2", period: "2026-07-01 to 2026-09-30" } });
    expect(ask("what's our prime cost over the last 3 months")).toMatchObject({ input: { period: "2026-09-01 to 2026-11-30" } });
  });

  test("break-even, franchise fees, cash and forecast", () => {
    expect(ask("Break-even for the Mall in January")).toMatchObject({ tool: "break_even", input: { shop: "S3", period: "2026-01-01 to 2026-01-31" } });
    expect(ask("Did we pay all the royalties in July?")).toEqual({
      tool: "franchise_fees",
      input: { period: "2026-07-01 to 2026-07-31" },
      understood: "Franchise fee check · July 2026",
    });
    expect(ask("How long will our cash last?")).toEqual({ tool: "cash_runway", input: {}, understood: "Cash runway" });
    expect(ask("forecast sales")).toEqual({ tool: "sales_forecast", input: {}, understood: "Sales forecast" });
  });

  test("no period means last month, and says so", () => {
    expect(ask("labor at Riverside")).toMatchObject({ input: { shop: "S2" }, understood: "Cost ratios · Riverside · last month (no period given)" });
  });

  test("months are only read as whole words", () => {
    // "dec" inside "decrease", "mar" inside "margin", "may" as an everyday word.
    expect(ask("what if prices decrease 5%")).toMatchObject({ input: { price: "-5%" } });
    expect(ask("margin at the mall")).not.toHaveProperty("input.period");
    expect(ask("profit in may")).toMatchObject({ input: { period: "2026-05-01 to 2026-05-31" } });
    expect(ask("which shop may be losing money")).toEqual({
      tool: "profit_and_loss",
      input: {},
      understood: "Profit & loss · All shops · last month (no period given)",
    });
  });
});

describe("what-if questions", () => {
  test("reads each change and its direction", () => {
    expect(ask("What if prices go up 5%?")).toMatchObject({ tool: "what_if", input: { price: "+5%" } });
    expect(ask("What if we had 10% fewer customers in July?")).toMatchObject({
      input: { volume: "-10%", period: "2026-07-01 to 2026-07-31" },
      understood: "What if · All shops · July 2026 · customers -10.0%",
    });
    expect(ask("what if food costs rise 8% and rent goes up 3% at Lakeside")).toMatchObject({
      input: { cost: "+8%", fixed: "+3%", shop: "S4" },
    });
    expect(ask("what if we raise prices by 5% but lose 10 percent of customers")).toMatchObject({
      input: { price: "+5%", volume: "-10%" },
    });
  });

  test("asks for a percentage when the change is missing", () => {
    expect(ask("what if prices go up")).toMatchObject({ help: expect.stringContaining("percentage") });
  });

  test("a what-if about food costs is not mistaken for a cost ratio question", () => {
    expect(ask("what if food costs rise 8%")).toMatchObject({ tool: "what_if" });
  });
});

describe("questions it can't answer", () => {
  test("unrecognised questions get help instead of a guess", () => {
    expect(ask("what's the weather like")).toMatchObject({ help: expect.stringContaining("didn't recognise") });
    expect(ask("   ")).toMatchObject({ help: expect.any(String) });
  });

  test("two shops at once is refused politely", () => {
    expect(ask("compare labor at Lakeside and Mall")).toMatchObject({ help: expect.stringContaining("one shop at a time") });
  });

  test("a period that isn't real is explained", () => {
    expect(ask("profit for 2026-02-30")).toMatchObject({ help: expect.stringContaining("real date") });
  });

  test("every example question is understood", () => {
    for (const q of exampleQuestions) expect(ask(q), q).toHaveProperty("tool");
  });
});
