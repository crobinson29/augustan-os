import { describe, expect, test } from "vitest";
import {
  addMonths,
  disposalLines,
  lifeAmounts,
  methodLabel,
  readShare,
  splitAsset,
  transferLines,
  dueForRun,
  monthAmount,
  monthEnd,
  nextRunMonth,
  readAsset,
  readDisposal,
  runLines,
  runMatches,
  scheduledThrough,
  usualMonthly,
  type AssetTerms,
} from "@/modules/finance/assets";

const freezer: AssetTerms = { cost: 1_000_000n, salvage: 0n, lifeMonths: 3, inServiceMonth: "2026-01", startMonth: "2026-01", before: 0n, disposedMonth: null };

describe("the schedule", () => {
  test("months share the depreciable amount to the cent and add up exactly", () => {
    // $10,000 over 3 months: 3,333.33, 3,333.33, 3,333.34
    expect(["2026-01", "2026-02", "2026-03", "2026-04"].map((m) => monthAmount(freezer, m))).toEqual([333_333n, 333_333n, 333_334n, 0n]);
    expect(monthAmount(freezer, "2025-12")).toBe(0n);
    expect(scheduledThrough(freezer, "2030-01")).toBe(1_000_000n);
    expect(usualMonthly({ cost: 4_500_000n, salvage: 220_000n, lifeMonths: 80 })).toBe(53_500n);
  });

  test("salvage is never depreciated", () => {
    expect(scheduledThrough({ ...freezer, salvage: 100_000n }, "2030-01")).toBe(900_000n);
  });

  test("depreciation taken before tracking: the schedule starts later and never passes the depreciable amount", () => {
    const t: AssetTerms = { ...freezer, lifeMonths: 10, startMonth: "2026-04", before: 500_000n };
    // From April: 100,000 a month, but only 500,000 is left, so it stops after 5 months.
    expect(scheduledThrough(t, "2026-04")).toBe(100_000n);
    expect(scheduledThrough(t, "2026-08")).toBe(500_000n);
    expect(scheduledThrough(t, "2026-12")).toBe(500_000n);
  });

  test("selling stops depreciation from that month on", () => {
    const t: AssetTerms = { ...freezer, lifeMonths: 10, disposedMonth: "2026-03" };
    expect(scheduledThrough(t, "2026-12")).toBe(200_000n);
  });

  test("a run records what's due less what's recorded: assets added late catch up", () => {
    const t: AssetTerms = { ...freezer, lifeMonths: 10 };
    expect(dueForRun(t, "2026-03", 0n)).toBe(300_000n);
    expect(dueForRun(t, "2026-03", 200_000n)).toBe(100_000n);
    expect(dueForRun(t, "2026-03", 400_000n)).toBe(0n);
  });

  test("runs go month by month, finished months only", () => {
    expect(nextRunMonth("2026-01", null, "2026-11")).toBe("2026-01");
    expect(nextRunMonth("2026-01", "2026-10", "2026-11")).toBe("2026-11");
    expect(nextRunMonth("2026-01", "2026-11", "2026-11")).toBeNull();
    expect(nextRunMonth(null, null, "2026-11")).toBeNull();
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
  });
});

describe("entries", () => {
  test("a run groups by account and shop", () => {
    const lines = runLines([
      { assetId: "a", amount: 100n, expenseAccountId: "6900", accumAccountId: "1590", locationId: "S1" },
      { assetId: "b", amount: 50n, expenseAccountId: "6900", accumAccountId: "1590", locationId: "S1" },
      { assetId: "c", amount: 70n, expenseAccountId: "6900", accumAccountId: "1590", locationId: null },
      { assetId: "d", amount: 0n, expenseAccountId: "6900", accumAccountId: "1590", locationId: "S2" },
    ]);
    expect(lines).toEqual([
      { accountId: "6900", locationId: "S1", debit: 150n, credit: 0n },
      { accountId: "6900", locationId: null, debit: 70n, credit: 0n },
      { accountId: "1590", locationId: "S1", debit: 0n, credit: 150n },
      { accountId: "1590", locationId: null, debit: 0n, credit: 70n },
    ]);
  });

  const accounts = { asset: "1500", accum: "1590", bank: "1010", gainLoss: "7900" };
  test("selling for more than book value is a gain", () => {
    expect(disposalLines({ cost: 1_000n, accumulated: 600n, proceeds: 500n, locationId: "S1" }, accounts)).toEqual([
      { accountId: "1590", locationId: "S1", debit: 600n, credit: 0n },
      { accountId: "1010", locationId: "S1", debit: 500n, credit: 0n },
      { accountId: "1500", locationId: "S1", debit: 0n, credit: 1_000n },
      { accountId: "7900", locationId: "S1", debit: 0n, credit: 100n, memo: "Gain on sale" },
    ]);
  });

  test("scrapping with book value left is a loss", () => {
    expect(disposalLines({ cost: 1_000n, accumulated: 600n, proceeds: 0n, locationId: null }, { ...accounts, bank: null })).toContainEqual({ accountId: "7900", locationId: null, debit: 400n, credit: 0n, memo: "Loss on disposal" });
    expect(disposalLines({ cost: 1_000n, accumulated: 0n, proceeds: 5n, locationId: null }, { ...accounts, bank: null })).toHaveProperty("error");
  });

  test("entries already in the books: in the month or 10 days after, exact first", () => {
    const m = runMatches("2026-11", 214_000n, [
      { id: "a", date: "2026-10-31", amount: 214_000n },
      { id: "b", date: "2026-11-30", amount: 200_000n },
      { id: "c", date: "2026-12-05", amount: 214_000n },
      { id: "d", date: "2026-12-15", amount: 214_000n },
    ]);
    expect(m.map((x) => [x.id, x.exact])).toEqual([
      ["c", true],
      ["b", false],
    ]);
  });
});

describe("reading forms", () => {
  const form = { name: "Walk-in freezer", cost: "12,000", salvage: "", lifeYears: "7", lifeMonths: "", inService: "2026-03-15", start: "", before: "" };
  test("a new asset", () => {
    expect(readAsset(form, "USD")).toEqual({
      name: "Walk-in freezer",
      terms: { cost: 1_200_000n, salvage: 0n, lifeMonths: 84, inServiceMonth: "2026-03", startMonth: "2026-03", before: 0n, method: "STRAIGHT_LINE", factorBp: 20000 },
    });
  });

  test("an older asset with depreciation already taken", () => {
    expect(readAsset({ ...form, inService: "2023-01", start: "2026-01", before: "5000" }, "USD")).toMatchObject({ terms: { startMonth: "2026-01", before: 500_000n } });
    expect(readAsset({ ...form, before: "5000" }, "USD")).toHaveProperty("error");
    expect(readAsset({ ...form, start: "2025-01" }, "USD")).toHaveProperty("error");
  });

  test("refusals", () => {
    expect(readAsset({ ...form, cost: "0" }, "USD")).toHaveProperty("error");
    expect(readAsset({ ...form, salvage: "20000" }, "USD")).toHaveProperty("error");
    expect(readAsset({ ...form, lifeYears: "" }, "USD")).toHaveProperty("error");
    expect(readAsset({ ...form, lifeYears: "51" }, "USD")).toHaveProperty("error");
    expect(readDisposal({ date: "2026-12-30", proceeds: "100" }, "USD", "2026-12-21")).toHaveProperty("error");
    expect(readDisposal({ date: "2026-12-01", proceeds: "" }, "USD", "2026-12-21")).toEqual({ date: "2026-12-01", proceeds: 0n });
  });
});

describe("declining balance", () => {
  const oven: AssetTerms = { cost: 1_000_000n, salvage: 100_000n, lifeMonths: 60, inServiceMonth: "2026-01", startMonth: "2026-01", before: 0n, disposedMonth: null, method: "DECLINING_BALANCE", factorBp: 20000 };
  test("double declining: book value × 2 / life, adding up to cost less salvage", () => {
    const a = lifeAmounts(oven);
    expect(a).toHaveLength(60);
    expect(a[0]).toBe(33_333n); // $10,000 × 2 / 60
    expect(a[1]).toBe(32_222n); // ($10,000 − $333.33) × 2 / 60, rounded
    expect(a.reduce((s, x) => s + x, 0n)).toBe(900_000n);
    expect(a.every((x) => x >= 0n)).toBe(true);
    expect(scheduledThrough(oven, "2040-01")).toBe(900_000n);
  });
  test("front-loads, then switches to straight line so it ends on salvage", () => {
    const a = lifeAmounts(oven);
    expect(a[0] > a[30]).toBe(true);
    const tail = a.slice(50, 59);
    expect(new Set(tail.map(String)).size <= 2).toBe(true); // straight line at the end (cents rounding)
    expect(lifeAmounts({ ...oven, factorBp: 15000 })[0]).toBe(25_000n);
  });
  test("labels and the form", () => {
    expect(methodLabel(oven)).toBe("Double declining balance");
    expect(methodLabel({ method: "DECLINING_BALANCE", factorBp: 15000 })).toBe("150% declining balance");
    expect(methodLabel({})).toBe("Straight line");
    const r = readAsset({ name: "Oven", cost: "10000", salvage: "1000", lifeYears: "5", lifeMonths: "", inService: "2026-01", start: "", before: "", method: "DB150" }, "USD");
    expect("terms" in r && r.terms.method === "DECLINING_BALANCE" && r.terms.factorBp === 15000).toBe(true);
    expect(readAsset({ name: "Oven", cost: "10000", salvage: "", lifeYears: "5", lifeMonths: "", inService: "2026-01", start: "", before: "", method: "MACRS" }, "USD")).toEqual({ error: "Choose how it depreciates." });
  });
});

describe("moving between shops", () => {
  test("cost and accumulated depreciation move; nothing hits profit", () => {
    const lines = transferLines({ cost: 500_000n, accumulated: 120_000n, from: "S1", to: "S2" }, { asset: "1500", accum: "1590" });
    expect(lines).toEqual([
      { accountId: "1500", locationId: "S2", debit: 500_000n, credit: 0n },
      { accountId: "1500", locationId: "S1", debit: 0n, credit: 500_000n },
      { accountId: "1590", locationId: "S1", debit: 120_000n, credit: 0n },
      { accountId: "1590", locationId: "S2", debit: 0n, credit: 120_000n },
    ]);
    expect(transferLines({ cost: 1n, accumulated: 0n, from: "S1", to: "S1" }, { asset: "a", accum: "b" })).toEqual({ error: "Choose a different shop to move it to." });
  });
});

describe("selling part of an asset", () => {
  test("shares read as percentages", () => {
    expect(readShare("25")).toBe(2500);
    expect(readShare("12.5%")).toBe(1250);
    expect(readShare("0")).toBeNull();
    expect(readShare("100")).toBeNull();
  });
  test("the part and the rest add back up to the whole", () => {
    const { part, rest } = splitAsset({ cost: 1_000_001n, salvage: 100_001n, before: 33_333n }, 250_001n, 2500);
    expect(part).toEqual({ cost: 250_000n, salvage: 25_000n, before: 8_333n, carried: 62_500n });
    expect(part.cost + rest.cost).toBe(1_000_001n);
    expect(part.salvage + rest.salvage).toBe(100_001n);
    expect(part.before + rest.before).toBe(33_333n);
    expect(part.carried + rest.carried).toBe(0n);
  });
});
