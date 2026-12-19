/**
 * The journal entry for an approved pay run. Pure functions, tested in
 * tests/payroll-entry.test.ts.
 *
 * What it records, per shop where it belongs to one:
 *   Dr 6000 Wages (6010 for managers, when the company has it)   regular + overtime pay
 *   Dr 2310 Tips payable    card tips (they came in through the POS and are now paid out)
 *   Dr 6050 Payroll taxes   the employer's Social Security, Medicare and unemployment
 *     Cr 2300 Payroll liabilities   net pay owed, taxes withheld, employer taxes
 *     Cr 1000 Cash on hand          card tips handed out from the day's cash (when chosen)
 *
 * Cash tips never pass through the business, so they aren't in the entry (they are only
 * taxed). Everything owed goes to 2300 until it is paid: when the payroll service's
 * withdrawals come in from the bank, they are recorded against 2300 (the bank import
 * suggests it once pay runs are being recorded).
 */
import type { AccountGroup } from "@/generated/prisma/enums";
import type { LineDraft } from "@/modules/finance/journal";

export type PayrollAccount = { code: string; name: string; group: AccountGroup; description?: string };

export const payrollAccounts = {
  wages: { code: "6000", name: "Wages: hourly staff", group: "OPERATING_EXPENSE" },
  managerWages: { code: "6010", name: "Wages: managers", group: "OPERATING_EXPENSE" },
  payrollTaxes: { code: "6050", name: "Payroll taxes", group: "OPERATING_EXPENSE" },
  liabilities: {
    code: "2300",
    name: "Payroll liabilities",
    group: "CURRENT_LIABILITY",
    description: "Net pay and payroll taxes owed, until the payroll service pays them.",
  },
  tips: { code: "2310", name: "Tips payable", group: "CURRENT_LIABILITY", description: "Tips collected for staff and not yet paid out." },
  cash: { code: "1000", name: "Cash on hand (registers & safe)", group: "CURRENT_ASSET" },
} as const satisfies Record<string, PayrollAccount>;

export type PayrollAccountKey = keyof typeof payrollAccounts;

/** What the entry needs from each paycheck. Cents. */
export type EntryLine = {
  locationId: string;
  jobTitle: string;
  regularPay: bigint;
  overtimePay: bigint;
  cardTips: bigint;
  cardTipsFromCash: bigint;
  netPay: bigint;
  federalIncomeTax: bigint;
  socialSecurity: bigint;
  medicare: bigint;
  stateIncomeTax: bigint;
  employerSocialSecurity: bigint;
  employerMedicare: bigint;
  employerFuta: bigint;
  employerStateUnemployment: bigint;
};

/** Managers' wages go to 6010 when the company has that account. */
export const isManager = (jobTitle: string) => /manager/i.test(jobTitle);

/** The accounts an entry for these paychecks needs (6010 is optional: 6000 is used without it). */
export function accountsNeeded(lines: readonly EntryLine[]): PayrollAccountKey[] {
  const keys: PayrollAccountKey[] = ["wages", "payrollTaxes", "liabilities"];
  if (lines.some((l) => l.cardTips > 0n)) keys.push("tips");
  if (lines.some((l) => l.cardTipsFromCash > 0n)) keys.push("cash");
  return keys;
}

/**
 * The entry's lines. `account(key)` gives the account id, or null when the company doesn't
 * have it (only allowed for managerWages). Amounts are added up per shop; nothing is zero.
 */
export function payrollEntryLines(lines: readonly EntryLine[], account: (key: PayrollAccountKey) => string | null): LineDraft[] {
  const id = (key: PayrollAccountKey) => {
    const found = account(key);
    if (!found) throw new Error(`Payroll needs account ${payrollAccounts[key].code} ${payrollAccounts[key].name}.`);
    return found;
  };
  const managerAccount = account("managerWages");
  const shops = [...new Set(lines.map((l) => l.locationId))];
  const out: LineDraft[] = [];
  const debit = (accountId: string, locationId: string | null, amount: bigint, memo: string) => {
    if (amount > 0n) out.push({ accountId, locationId, debit: amount, credit: 0n, memo });
  };
  const credit = (accountId: string, locationId: string | null, amount: bigint, memo: string) => {
    if (amount > 0n) out.push({ accountId, locationId, debit: 0n, credit: amount, memo });
  };
  const sum = (ls: readonly EntryLine[], f: (l: EntryLine) => bigint) => ls.reduce((s, l) => s + f(l), 0n);

  for (const shop of shops) {
    const at = lines.filter((l) => l.locationId === shop);
    const managers = managerAccount ? at.filter((l) => isManager(l.jobTitle)) : [];
    const crew = managerAccount ? at.filter((l) => !isManager(l.jobTitle)) : at;
    debit(id("wages"), shop, sum(crew, (l) => l.regularPay + l.overtimePay), "Wages");
    if (managerAccount) debit(managerAccount, shop, sum(managers, (l) => l.regularPay + l.overtimePay), "Managers' wages");
    debit(id("payrollTaxes"), shop, sum(at, (l) => l.employerSocialSecurity + l.employerMedicare + l.employerFuta + l.employerStateUnemployment), "Employer payroll taxes");
    const tips = sum(at, (l) => l.cardTips);
    if (tips > 0n) debit(id("tips"), shop, tips, "Card tips paid to staff");
    const fromCash = sum(at, (l) => l.cardTipsFromCash);
    if (fromCash > 0n) credit(id("cash"), shop, fromCash, "Card tips paid from the day's cash");
  }
  credit(id("liabilities"), null, sum(lines, (l) => l.netPay), "Net pay owed to staff");
  credit(id("liabilities"), null, sum(lines, (l) => l.federalIncomeTax + l.socialSecurity + l.medicare + l.stateIncomeTax), "Taxes withheld from staff");
  credit(
    id("liabilities"),
    null,
    sum(lines, (l) => l.employerSocialSecurity + l.employerMedicare + l.employerFuta + l.employerStateUnemployment),
    "Employer payroll taxes owed",
  );
  return out;
}

/** The entry's description, e.g. "Payroll Nov 29 – Dec 12, 2026 (53 people)". */
export function payrollMemo(start: string, end: string, people: number): string {
  const d = (s: string, year: boolean) =>
    new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `Payroll ${d(start, start.slice(0, 4) !== end.slice(0, 4))} – ${d(end, true)} (${people} ${people === 1 ? "person" : "people"})`;
}
