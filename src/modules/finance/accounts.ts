/**
 * Chart of accounts rules: the five account types, the report groups inside each type,
 * and validation for account codes and names. No database code here, so it is easy to test.
 */
import type { AccountGroup, AccountType } from "@/generated/prisma/enums";

export const accountTypes: readonly AccountType[] = [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "INCOME",
  "EXPENSE",
];

export const accountTypeLabels: Record<AccountType, string> = {
  ASSET: "Assets",
  LIABILITY: "Liabilities",
  EQUITY: "Equity",
  INCOME: "Income",
  EXPENSE: "Expenses",
};

/** What each type means, in plain words. */
export const accountTypeDescriptions: Record<AccountType, string> = {
  ASSET: "What the business owns: cash, bank accounts, inventory, equipment.",
  LIABILITY: "What the business owes: bills, loans, sales tax, gift cards not yet used.",
  EQUITY: "The owners' stake: money put in, taken out, and profits kept over time.",
  INCOME: "Money earned from sales and other sources.",
  EXPENSE: "Costs of running the business: ingredients, wages, rent, fees.",
};

/** Report groups, so reports can show e.g. gross profit and current assets. */
export const accountGroups: Record<AccountType, readonly AccountGroup[]> = {
  ASSET: ["CURRENT_ASSET", "FIXED_ASSET", "OTHER_ASSET"],
  LIABILITY: ["CURRENT_LIABILITY", "LONG_TERM_LIABILITY"],
  EQUITY: ["EQUITY"],
  INCOME: ["REVENUE", "CONTRA_REVENUE", "OTHER_INCOME"],
  EXPENSE: ["COST_OF_SALES", "OPERATING_EXPENSE", "OTHER_EXPENSE"],
};

export const accountGroupLabels: Record<AccountGroup, string> = {
  CURRENT_ASSET: "Current assets",
  FIXED_ASSET: "Fixed assets",
  OTHER_ASSET: "Other assets",
  CURRENT_LIABILITY: "Current liabilities",
  LONG_TERM_LIABILITY: "Long-term liabilities",
  EQUITY: "Equity",
  REVENUE: "Sales",
  CONTRA_REVENUE: "Discounts & refunds",
  OTHER_INCOME: "Other income",
  COST_OF_SALES: "Cost of goods sold",
  OPERATING_EXPENSE: "Operating expenses",
  OTHER_EXPENSE: "Other expenses",
};

/** The type a group belongs to. */
export function typeOfGroup(group: AccountGroup): AccountType {
  const type = accountTypes.find((t) => accountGroups[t].includes(group));
  if (!type) throw new Error(`Unknown account group ${group}`);
  return type;
}

/**
 * Which side increases the account. Assets and expenses go up with a debit;
 * liabilities, equity and income go up with a credit. (Used from M2 on.)
 */
export function normalBalance(type: AccountType): "DEBIT" | "CREDIT" {
  return type === "ASSET" || type === "EXPENSE" ? "DEBIT" : "CREDIT";
}

/**
 * Conventional first digit of the account code for each type, so codes line up across
 * companies and in combined reports: 1 assets, 2 liabilities, 3 equity, 4 income,
 * 5–7 expenses.
 */
export function codeMatchesType(code: string, type: AccountType): boolean {
  const first = code[0];
  switch (type) {
    case "ASSET":
      return first === "1";
    case "LIABILITY":
      return first === "2";
    case "EQUITY":
      return first === "3";
    case "INCOME":
      return first === "4";
    case "EXPENSE":
      return first === "5" || first === "6" || first === "7";
  }
}

export type AccountInput = {
  code: string;
  name: string;
  group: AccountGroup;
  description?: string;
};

export type ValidAccount = {
  code: string;
  name: string;
  type: AccountType;
  group: AccountGroup;
  description: string | null;
};

/** Checks and tidies an account the user typed in. Returns an error message or the account. */
export function validateAccount(
  input: AccountInput,
): { ok: true; account: ValidAccount } | { ok: false; error: string } {
  const code = input.code.trim();
  const name = input.name.trim().replace(/\s+/g, " ");
  const description = input.description?.trim() || null;

  if (!/^\d{4,6}$/.test(code)) {
    return { ok: false, error: "The account code must be 4 to 6 digits, e.g. 1010." };
  }
  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: "The account name must be between 2 and 80 characters." };
  }
  if (description && description.length > 300) {
    return { ok: false, error: "The description must be 300 characters or fewer." };
  }
  let type: AccountType;
  try {
    type = typeOfGroup(input.group);
  } catch {
    return { ok: false, error: "Choose a valid account group." };
  }
  if (!codeMatchesType(code, type)) {
    return {
      ok: false,
      error: `Codes for ${accountTypeLabels[type].toLowerCase()} start with ${expectedPrefix(type)}.`,
    };
  }
  return { ok: true, account: { code, name, type, group: input.group, description } };
}

function expectedPrefix(type: AccountType): string {
  return { ASSET: "1", LIABILITY: "2", EQUITY: "3", INCOME: "4", EXPENSE: "5, 6 or 7" }[type];
}
