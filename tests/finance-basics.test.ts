import { describe, expect, it } from "vitest";
import { conversationTitle, financeBasics, isDefinitionQuestion, isFinanceTopic, matchBasic, readDocDetails, readDollars } from "@/modules/os/finance-basics";

describe("finance basics", () => {
  it("finds the explanation for a term", () => {
    expect(matchBasic("What is EBITDA?")?.title).toBe("EBITDA");
    expect(matchBasic("explain prime cost to me")?.title).toBe("Prime cost");
    expect(matchBasic("what's the difference between markup and margin")?.title).toBe("Markup vs margin");
    expect(matchBasic("How do I read a P&L?")?.title).toBe("Profit and loss (P&L)");
    expect(matchBasic("what is net margin")?.title).toBe("Net profit");
  });
  it("finds nothing for other questions", () => {
    expect(matchBasic("what's the weather tomorrow")).toBeNull();
    expect(matchBasic("partner")).toBeNull();
  });
  it("has no duplicate terms", () => {
    const all = financeBasics.flatMap((b) => b.terms);
    expect(new Set(all).size).toBe(all.length);
  });
  it("tells finance and business questions from others", () => {
    expect(isFinanceTopic("How much cash do we have?")).toBe(true);
    expect(isFinanceTopic("should I raise prices 5%")).toBe(true);
    expect(isFinanceTopic("which shop is busiest")).toBe(true);
    expect(isFinanceTopic("write me a poem about the ocean")).toBe(false);
    expect(isFinanceTopic("who won the game last night")).toBe(false);
  });
});

describe("reading a document photo", () => {
  it("reads dollars as cents", () => {
    expect(readDollars("$1,234.5")).toBe(123450n);
    expect(readDollars("12")).toBe(1200n);
    expect(readDollars("12.345")).toBeNull();
    expect(readDollars("abc")).toBeNull();
  });
  it("checks the AI's answer", () => {
    expect(readDocDetails(JSON.stringify({ kind: "BILL", vendor: " Dairy Co ", date: "2026-12-01", total: "1,050.20", reference: "INV-9" }))).toEqual({
      kind: "BILL",
      vendor: "Dairy Co",
      date: "2026-12-01",
      total: 105020n,
      reference: "INV-9",
    });
    expect(readDocDetails(JSON.stringify({ kind: "RECEIPT", vendor: "", date: "2026-02-30", total: "-5", reference: "" }))).toEqual({ kind: "RECEIPT", vendor: "", date: null, total: null, reference: "" });
    expect(readDocDetails(JSON.stringify({ kind: "PAY_ME", vendor: "x" }))).toBeNull();
    expect(readDocDetails("not json")).toBeNull();
  });
});

describe("previous conversation titles", () => {
  it("uses the first question, shortened at a word", () => {
    expect(conversationTitle("  What needs   attention? ")).toBe("What needs attention?");
    expect(conversationTitle("")).toBe("Conversation");
    const long = conversationTitle("How did labor at Lakeside compare with the other shops over the last three months, and why?");
    expect(long.length).toBeLessThanOrEqual(61);
    expect(long.endsWith("…")).toBe(true);
    expect(long).toBe("How did labor at Lakeside compare with the other shops over…");
  });
});

describe("definition questions", () => {
  const shops = ["Lakeside", "Mall"];
  it("asks what a term means", () => {
    expect(isDefinitionQuestion("What is prime cost?", shops)).toBe(true);
    expect(isDefinitionQuestion("what's EBITDA", shops)).toBe(true);
    expect(isDefinitionQuestion("Define gross margin", shops)).toBe(true);
    expect(isDefinitionQuestion("Explain break-even", shops)).toBe(true);
    expect(isDefinitionQuestion("What does markup mean?", shops)).toBe(true);
  });
  it("is about the books when a shop, period or number is named", () => {
    expect(isDefinitionQuestion("What is prime cost at Lakeside?", shops)).toBe(false);
    expect(isDefinitionQuestion("What is prime cost in July?", shops)).toBe(false);
    expect(isDefinitionQuestion("What was our food cost last month?", shops)).toBe(false);
    expect(isDefinitionQuestion("What is break-even if prices go up 5%?", shops)).toBe(false);
    expect(isDefinitionQuestion("Prime cost at the Mall", shops)).toBe(false);
  });
});
