import { describe, expect, test } from "vitest";
import {
  accountGroups,
  accountTypes,
  codeMatchesType,
  normalBalance,
  typeOfGroup,
  validateAccount,
} from "@/modules/finance/accounts";
import { chartTemplates } from "@/modules/finance/chart-templates";

describe("account groups", () => {
  test("every group belongs to exactly one type", () => {
    const all = accountTypes.flatMap((t) => accountGroups[t]);
    expect(new Set(all).size).toBe(all.length);
    for (const type of accountTypes) {
      for (const group of accountGroups[type]) expect(typeOfGroup(group)).toBe(type);
    }
  });

  test("assets and expenses increase with debits, the rest with credits", () => {
    expect(normalBalance("ASSET")).toBe("DEBIT");
    expect(normalBalance("EXPENSE")).toBe("DEBIT");
    expect(normalBalance("LIABILITY")).toBe("CREDIT");
    expect(normalBalance("EQUITY")).toBe("CREDIT");
    expect(normalBalance("INCOME")).toBe("CREDIT");
  });
});

describe("validateAccount", () => {
  test("accepts a valid account and tidies it", () => {
    const result = validateAccount({ code: " 6230 ", name: "  Equipment   rental ", group: "OPERATING_EXPENSE" });
    expect(result).toEqual({
      ok: true,
      account: {
        code: "6230",
        name: "Equipment rental",
        type: "EXPENSE",
        group: "OPERATING_EXPENSE",
        description: null,
      },
    });
  });

  test("rejects bad codes, names and mismatched code prefixes", () => {
    expect(validateAccount({ code: "12", name: "Cash", group: "CURRENT_ASSET" }).ok).toBe(false);
    expect(validateAccount({ code: "12ab", name: "Cash", group: "CURRENT_ASSET" }).ok).toBe(false);
    expect(validateAccount({ code: "1000", name: "C", group: "CURRENT_ASSET" }).ok).toBe(false);
    const wrongPrefix = validateAccount({ code: "1234", name: "Rent", group: "OPERATING_EXPENSE" });
    expect(wrongPrefix).toEqual({ ok: false, error: "Codes for expenses start with 5, 6 or 7." });
  });
});

describe.each(Object.values(chartTemplates))("$name template", (template) => {
  test("has unique codes", () => {
    const codes = template.accounts.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  test("every account passes validation and its code matches its type", () => {
    for (const a of template.accounts) {
      const result = validateAccount(a);
      expect(result, `${a.code} ${a.name}`).toMatchObject({ ok: true });
      expect(codeMatchesType(a.code, typeOfGroup(a.group))).toBe(true);
    }
  });

  test("covers all five account types and includes retained earnings as a system account", () => {
    const types = new Set(template.accounts.map((a) => typeOfGroup(a.group)));
    expect([...types].sort()).toEqual([...accountTypes].sort());
    expect(template.accounts.find((a) => a.code === "3900")?.system).toBe(true);
  });
});

test("the food franchise template tracks franchise fees and gift cards", () => {
  const names = chartTemplates["food-franchise"].accounts.map((a) => a.name);
  expect(names).toContain("Franchise royalties");
  expect(names).toContain("Brand marketing fund");
  expect(names).toContain("Gift cards outstanding");
});
