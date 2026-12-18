import { describe, expect, test } from "vitest";
import {
  MoneyError,
  add,
  allocate,
  compare,
  equals,
  formatMoney,
  minorDigits,
  money,
  negate,
  parseMoney,
  subtract,
  sum,
  toDecimalString,
} from "@/lib/money";

const usd = (s: string) => parseMoney(s, "USD");

describe("parseMoney", () => {
  test("reads common formats into exact cents", () => {
    expect(usd("10.50").amount).toBe(1050n);
    expect(usd("10.5").amount).toBe(1050n);
    expect(usd("10").amount).toBe(1000n);
    expect(usd("1,234,567.89").amount).toBe(123456789n);
    expect(usd("-0.05").amount).toBe(-5n);
  });

  test("refuses more decimals than the currency allows instead of rounding", () => {
    expect(() => usd("1.005")).toThrow(MoneyError);
    expect(() => parseMoney("100.5", "JPY")).toThrow(MoneyError);
  });

  test("refuses text that is not an amount", () => {
    for (const bad of ["", "abc", "1.2.3", "$10", "1e5"]) {
      expect(() => usd(bad)).toThrow(MoneyError);
    }
  });

  test("handles very large amounts exactly", () => {
    const big = usd("98765432109876543210.99");
    expect(toDecimalString(big)).toBe("98765432109876543210.99");
  });
});

describe("currencies", () => {
  test("knows each currency's decimal places", () => {
    expect(minorDigits("USD")).toBe(2);
    expect(minorDigits("JPY")).toBe(0);
    expect(minorDigits("BHD")).toBe(3);
  });

  test("normalizes and validates currency codes", () => {
    expect(money(1n, "usd").currency).toBe("USD");
    expect(() => money(1n, "DOLLARS")).toThrow(MoneyError);
  });

  test("refuses to mix currencies", () => {
    expect(() => add(usd("1"), parseMoney("1", "EUR"))).toThrow(MoneyError);
  });
});

describe("arithmetic", () => {
  test("0.10 + 0.20 is exactly 0.30 (unlike plain JavaScript numbers)", () => {
    expect(equals(add(usd("0.10"), usd("0.20")), usd("0.30"))).toBe(true);
  });

  test("subtract, negate, sum and compare", () => {
    expect(toDecimalString(subtract(usd("5"), usd("7.25")))).toBe("-2.25");
    expect(toDecimalString(negate(usd("3.10")))).toBe("-3.10");
    expect(toDecimalString(sum([usd("1.11"), usd("2.22"), usd("3.33")], "USD"))).toBe("6.66");
    expect(toDecimalString(sum([], "USD"))).toBe("0.00");
    expect(compare(usd("1"), usd("2"))).toBe(-1);
    expect(compare(usd("2"), usd("2"))).toBe(0);
  });
});

describe("allocate", () => {
  test("splits $100 three ways without losing a cent", () => {
    const parts = allocate(usd("100"), [1, 1, 1]);
    expect(parts.map(toDecimalString)).toEqual(["33.34", "33.33", "33.33"]);
    expect(equals(sum(parts, "USD"), usd("100"))).toBe(true);
  });

  test("splits by uneven ratios and negative amounts", () => {
    expect(allocate(usd("10"), [70, 30]).map(toDecimalString)).toEqual(["7.00", "3.00"]);
    const parts = allocate(usd("-0.05"), [1, 1]);
    expect(parts.map(toDecimalString)).toEqual(["-0.03", "-0.02"]);
  });

  test("never gives money to a zero ratio", () => {
    expect(allocate(usd("0.01"), [0, 1]).map(toDecimalString)).toEqual(["0.00", "0.01"]);
  });

  test("rejects invalid ratios", () => {
    expect(() => allocate(usd("1"), [])).toThrow(MoneyError);
    expect(() => allocate(usd("1"), [0, 0])).toThrow(MoneyError);
    expect(() => allocate(usd("1"), [0.5, 0.5])).toThrow(MoneyError);
  });
});

describe("formatting", () => {
  test("formats for display", () => {
    expect(formatMoney(usd("1234.5"))).toBe("$1,234.50");
    expect(formatMoney(usd("-3"))).toBe("-$3.00");
    expect(formatMoney(parseMoney("1500", "JPY"))).toBe("¥1,500");
  });

  test("formats huge amounts without losing digits", () => {
    expect(formatMoney(usd("98765432109876543210.99"))).toBe(
      "$98,765,432,109,876,543,210.99",
    );
  });
});
