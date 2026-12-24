// Returned ACH payments: a direct deposit or vendor payment the bank sent back (wrong account, closed account…).
// Pure rules; the database side is in ach-return-data.ts.

export type ReturnCode = { code: string; label: string; fixBank: boolean };

/** The NACHA return reason codes a credit (deposit or vendor payment) can come back with. */
export const RETURN_CODES: readonly ReturnCode[] = [
  { code: "R01", label: "Insufficient funds", fixBank: false },
  { code: "R02", label: "Account closed", fixBank: true },
  { code: "R03", label: "No account / unable to locate account", fixBank: true },
  { code: "R04", label: "Invalid account number", fixBank: true },
  { code: "R06", label: "Returned at our bank's request", fixBank: false },
  { code: "R08", label: "Payment stopped", fixBank: false },
  { code: "R11", label: "Not in line with the agreed terms", fixBank: false },
  { code: "R12", label: "Account moved to another bank", fixBank: true },
  { code: "R13", label: "Invalid routing number", fixBank: true },
  { code: "R14", label: "Representative payee deceased", fixBank: false },
  { code: "R15", label: "Account holder deceased", fixBank: false },
  { code: "R16", label: "Account frozen", fixBank: true },
  { code: "R17", label: "Rejected by the receiving bank (details didn't check out)", fixBank: true },
  { code: "R20", label: "Account can't take deposits (savings limit or similar)", fixBank: true },
  { code: "R23", label: "Refused by the person or business", fixBank: false },
  { code: "R24", label: "Duplicate entry", fixBank: false },
  { code: "R29", label: "Business says it wasn't authorized", fixBank: false },
  { code: "R31", label: "Returned with permission (late return)", fixBank: false },
];

/** "r3", "R03", " r03 " → "R03"; null when it isn't a known code. */
export function readReturnCode(text: string): ReturnCode | null {
  const m = /^\s*r\s*(\d{1,2})\s*$/i.exec(text);
  if (!m) return null;
  const code = `R${m[1].padStart(2, "0")}`;
  return RETURN_CODES.find((c) => c.code === code) ?? null;
}

/** Why a return can't be recorded on that date (YYYY-MM-DD), or null. */
export function returnDateProblem(returnedOn: string, fileCreated: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(returnedOn) || Number.isNaN(Date.parse(`${returnedOn}T00:00:00Z`))) return "Enter the date the money came back.";
  if (returnedOn < fileCreated) return `The file was made on ${fileCreated}: a return can't come back before that.`;
  if (returnedOn > today) return "The date can't be in the future.";
  return null;
}

export type ReturnLine = { accountId: string; locationId: string | null; debit: bigint; credit: bigint; memo?: string | null };

/**
 * A returned paycheck deposit: the money is back in the bank and the employee is owed it again,
 * so Dr bank, Cr net pay payable (2300), the same account the pay run credited.
 */
export function payrollReturnLines(bankAccountId: string, netPayAccountId: string, cents: bigint): ReturnLine[] {
  if (cents <= 0n) throw new Error("Amount must be above zero.");
  return [
    { accountId: bankAccountId, locationId: null, debit: cents, credit: 0n },
    { accountId: netPayAccountId, locationId: null, debit: 0n, credit: cents },
  ];
}

/**
 * A returned vendor payment: the payment entries turned around (Dr bank, Cr accounts payable, each at its own shop),
 * so the bills are owed again. A new entry dated the return rather than a reversal, so it works even when the original
 * payment is already on a finished bank reconciliation (the bank statement shows both the payment and the return).
 */
export function vendorReturnLines(paymentLines: readonly ReturnLine[]): ReturnLine[] {
  const out = paymentLines.filter((l) => l.debit !== 0n || l.credit !== 0n).map((l) => ({ accountId: l.accountId, locationId: l.locationId, debit: l.credit, credit: l.debit }));
  if (out.length === 0) throw new Error("Nothing to turn around.");
  return out;
}

/** What to do next, in plain words. */
export function returnAdvice(code: ReturnCode, kind: "PAYROLL" | "VENDOR", name: string): string {
  const pay = kind === "PAYROLL" ? "pay them by check or send the deposit again (a re-issue file)" : "pay the bills again (by check, or by ACH once fixed)";
  if (code.fixBank) return `Ask ${name} for their correct bank details and save them, then ${pay}.`;
  if (code.code === "R14" || code.code === "R15") return `Don't send it to that account again. Talk to ${name}'s family or estate before paying.`;
  if (code.code === "R24") return `The bank thinks it was sent twice: check ${name} was paid once before paying again.`;
  return `Check with ${name} and your bank why it came back, then ${pay}.`;
}
