/**
 * Ready-made charts of accounts. A new company starts with one of these and can then
 * rename, add or archive accounts.
 *
 * Codes are kept the same across companies on purpose, so reports for several
 * companies (e.g. four LLCs) can be combined account by account.
 */
import type { AccountGroup } from "@/generated/prisma/enums";

export type TemplateAccount = {
  code: string;
  name: string;
  group: AccountGroup;
  description?: string;
  /** Needed by Augustan itself (e.g. for year-end close); cannot be archived. */
  system?: boolean;
};

export type ChartTemplate = {
  id: ChartTemplateId;
  name: string;
  description: string;
  accounts: readonly TemplateAccount[];
};

export type ChartTemplateId = "general" | "food-franchise";

const shared = {
  bank: { code: "1010", name: "Operating bank account", group: "CURRENT_ASSET" },
  receivable: { code: "1200", name: "Accounts receivable", group: "CURRENT_ASSET", description: "Money customers owe you." },
  prepaid: { code: "1400", name: "Prepaid expenses", group: "CURRENT_ASSET" },
  equipment: { code: "1500", name: "Equipment", group: "FIXED_ASSET" },
  accumDep: { code: "1590", name: "Accumulated depreciation", group: "FIXED_ASSET", description: "Reduces the value of fixed assets as they wear out." },
  payable: { code: "2000", name: "Accounts payable", group: "CURRENT_LIABILITY", description: "Bills you owe suppliers." },
  card: { code: "2100", name: "Business credit card", group: "CURRENT_LIABILITY" },
  salesTax: { code: "2200", name: "Sales tax payable", group: "CURRENT_LIABILITY" },
  payroll: { code: "2300", name: "Payroll liabilities", group: "CURRENT_LIABILITY", description: "Withheld taxes and benefits not yet paid over." },
  loans: { code: "2700", name: "Loans payable", group: "LONG_TERM_LIABILITY" },
  capital: { code: "3000", name: "Owner's capital", group: "EQUITY", description: "Money the owners put into the business." },
  draws: { code: "3100", name: "Owner's draws", group: "EQUITY", description: "Money the owners took out of the business." },
  retained: { code: "3900", name: "Retained earnings", group: "EQUITY", description: "Profits kept in the business from earlier years.", system: true },
  otherIncome: { code: "4950", name: "Other income", group: "OTHER_INCOME" },
  wages: { code: "6000", name: "Wages", group: "OPERATING_EXPENSE" },
  payrollTax: { code: "6050", name: "Payroll taxes", group: "OPERATING_EXPENSE" },
  rent: { code: "6200", name: "Rent", group: "OPERATING_EXPENSE" },
  utilities: { code: "6220", name: "Utilities", group: "OPERATING_EXPENSE" },
  cardFees: { code: "6300", name: "Card processing fees", group: "OPERATING_EXPENSE" },
  software: { code: "6310", name: "Software & subscriptions", group: "OPERATING_EXPENSE" },
  repairs: { code: "6400", name: "Repairs & maintenance", group: "OPERATING_EXPENSE" },
  insurance: { code: "6500", name: "Insurance", group: "OPERATING_EXPENSE" },
  professional: { code: "6600", name: "Accounting & legal fees", group: "OPERATING_EXPENSE" },
  office: { code: "6700", name: "Office supplies", group: "OPERATING_EXPENSE" },
  bankFees: { code: "6800", name: "Bank fees", group: "OPERATING_EXPENSE" },
  depreciation: { code: "6900", name: "Depreciation", group: "OPERATING_EXPENSE" },
  interest: { code: "7000", name: "Interest expense", group: "OTHER_EXPENSE" },
  otherExpense: { code: "7900", name: "Other expenses", group: "OTHER_EXPENSE" },
} satisfies Record<string, TemplateAccount>;

const general: ChartTemplate = {
  id: "general",
  name: "General business",
  description: "A simple starting list that fits most small businesses.",
  accounts: [
    shared.bank,
    shared.receivable,
    shared.prepaid,
    { code: "1300", name: "Inventory", group: "CURRENT_ASSET" },
    shared.equipment,
    shared.accumDep,
    shared.payable,
    shared.card,
    shared.salesTax,
    shared.payroll,
    shared.loans,
    shared.capital,
    shared.draws,
    shared.retained,
    { code: "4000", name: "Sales", group: "REVENUE" },
    { code: "4100", name: "Service income", group: "REVENUE" },
    { code: "4900", name: "Discounts & refunds", group: "CONTRA_REVENUE" },
    shared.otherIncome,
    { code: "5000", name: "Cost of goods sold", group: "COST_OF_SALES" },
    shared.wages,
    shared.payrollTax,
    shared.rent,
    shared.utilities,
    { code: "6120", name: "Advertising & marketing", group: "OPERATING_EXPENSE" },
    shared.cardFees,
    shared.software,
    shared.repairs,
    shared.insurance,
    shared.professional,
    shared.office,
    shared.bankFees,
    shared.depreciation,
    shared.interest,
    shared.otherExpense,
  ],
};

const foodFranchise: ChartTemplate = {
  id: "food-franchise",
  name: "Food & beverage franchise",
  description:
    "For franchised shops and restaurants (e.g. ice cream, coffee, quick service): " +
    "register cash, card deposits, gift cards, franchise royalties and marketing fees.",
  accounts: [
    { code: "1000", name: "Cash on hand (registers & safe)", group: "CURRENT_ASSET" },
    shared.bank,
    { code: "1100", name: "Card deposits in transit", group: "CURRENT_ASSET", description: "Card sales the POS has recorded but the bank has not received yet." },
    shared.receivable,
    { code: "1300", name: "Food & supplies inventory", group: "CURRENT_ASSET" },
    shared.prepaid,
    shared.equipment,
    { code: "1520", name: "Leasehold improvements", group: "FIXED_ASSET", description: "Build-out of a rented shop." },
    shared.accumDep,
    { code: "1700", name: "Franchise rights", group: "OTHER_ASSET", description: "Initial franchise fee paid to the brand." },
    { code: "1790", name: "Accumulated amortization", group: "OTHER_ASSET" },
    shared.payable,
    shared.card,
    shared.salesTax,
    shared.payroll,
    { code: "2310", name: "Tips payable", group: "CURRENT_LIABILITY", description: "Tips collected for staff and not yet paid out." },
    { code: "2400", name: "Gift cards outstanding", group: "CURRENT_LIABILITY", description: "Gift cards sold but not yet used." },
    { code: "2500", name: "Royalties & fund fees payable", group: "CURRENT_LIABILITY", description: "Franchise fees owed to the brand." },
    shared.loans,
    shared.capital,
    shared.draws,
    shared.retained,
    { code: "4000", name: "Food & beverage sales", group: "REVENUE" },
    { code: "4100", name: "Catering & events", group: "REVENUE" },
    { code: "4900", name: "Discounts, comps & refunds", group: "CONTRA_REVENUE" },
    shared.otherIncome,
    { code: "5000", name: "Food & ingredients", group: "COST_OF_SALES" },
    { code: "5100", name: "Packaging & paper goods", group: "COST_OF_SALES", description: "Cups, cones, spoons, napkins, bags." },
    { code: "5200", name: "Beverages", group: "COST_OF_SALES" },
    { code: "6000", name: "Wages: hourly staff", group: "OPERATING_EXPENSE" },
    { code: "6010", name: "Wages: managers", group: "OPERATING_EXPENSE" },
    shared.payrollTax,
    { code: "6060", name: "Employee benefits", group: "OPERATING_EXPENSE" },
    { code: "6100", name: "Franchise royalties", group: "OPERATING_EXPENSE", description: "Percentage of sales paid to the brand." },
    { code: "6110", name: "Brand marketing fund", group: "OPERATING_EXPENSE", description: "Percentage of sales paid to the brand's advertising fund." },
    { code: "6120", name: "Local marketing", group: "OPERATING_EXPENSE" },
    shared.rent,
    { code: "6210", name: "Common area charges (CAM)", group: "OPERATING_EXPENSE" },
    shared.utilities,
    shared.cardFees,
    { code: "6310", name: "POS & software", group: "OPERATING_EXPENSE", description: "E.g. the POS subscription." },
    shared.repairs,
    { code: "6410", name: "Cleaning & smallwares", group: "OPERATING_EXPENSE" },
    shared.insurance,
    shared.professional,
    shared.office,
    shared.bankFees,
    shared.depreciation,
    { code: "6910", name: "Amortization", group: "OPERATING_EXPENSE" },
    { code: "6950", name: "Cash over/short", group: "OPERATING_EXPENSE", description: "Small differences between what customers paid and what they owed (the POS's \"unpaid orders\")." },
    shared.interest,
    shared.otherExpense,
  ],
};

export const chartTemplates: Record<ChartTemplateId, ChartTemplate> = {
  general,
  "food-franchise": foodFranchise,
};

export function isChartTemplateId(value: string): value is ChartTemplateId {
  return value in chartTemplates;
}
