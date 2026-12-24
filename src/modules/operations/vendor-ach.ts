// Paying bills by ACH: which bill payments go in a vendor payment file (one CCD+ entry per vendor, the
// invoices paid in its payment details), and when a REAL file may be made. Pure: no database.
// SAFETY: like payroll's direct deposit, a real file needs the company's live switch on and an owner;
// otherwise files are TEST files with zeroed account numbers.

import type { BankAccount } from "@/modules/payroll/nacha";

export type VendorPayment = {
  paymentId: string;
  contactId: string;
  vendorName: string;
  cents: bigint;
  /** The vendor's own invoice number, else our bill number. */
  reference: string;
  checkNumber: string | null;
  undone: boolean;
  /** Already in a real ACH file. */
  inFile: boolean;
  /** Paid from a bank account (1000–1099): an ACH can't come out of a card or cash. */
  fromBank: boolean;
};

export type VendorAccount = { account: BankAccount; last4: string };

export type VendorEntry = {
  contactId: string;
  vendorName: string;
  cents: bigint;
  paymentIds: string[];
  /** Each payment's amount, in the same order as paymentIds. */
  paymentCents: bigint[];
  references: string[];
  last4: string;
  account: BankAccount;
  addenda: string;
};

/** "INV 1001, 1002 …": the invoices paid, in 80 characters (what the vendor's bank shows them). */
export function addendaText(references: readonly string[]): string {
  const refs = [...new Set(references.map((r) => r.trim()).filter(Boolean))];
  if (refs.length === 0) return "";
  let text = "INV";
  for (let i = 0; i < refs.length; i++) {
    const more = refs.length - i - 1;
    const next = `${i === 0 ? " " : ", "}${refs[i]}`;
    const tail = more > 0 ? ` +${more} MORE` : "";
    if ((text + next + tail).length > 80) return `${text} +${refs.length - i} MORE`.slice(0, 80);
    text += next;
  }
  return text;
}

/**
 * Groups payments by vendor. Left out, with why: payments undone, paid by check, already in a real file,
 * and vendors with no bank account on file (pay them by check instead).
 */
export function vendorAchPlan(payments: readonly VendorPayment[], accounts: ReadonlyMap<string, VendorAccount>) {
  const entries = new Map<string, VendorEntry>();
  const leftOut: { vendorName: string; cents: bigint; reason: string }[] = [];
  for (const p of payments) {
    const reason = p.undone
      ? "the payment was undone"
      : p.checkNumber
        ? `paid by check #${p.checkNumber}`
        : p.inFile
          ? "already in an ACH file"
          : !p.fromBank
            ? "not paid from a bank account"
          : p.cents <= 0n
            ? "nothing to pay"
            : !accounts.has(p.contactId)
              ? "no bank account on file for this vendor: pay by check"
              : null;
    if (reason) {
      leftOut.push({ vendorName: p.vendorName, cents: p.cents, reason });
      continue;
    }
    const acct = accounts.get(p.contactId)!;
    const e = entries.get(p.contactId) ?? { contactId: p.contactId, vendorName: p.vendorName, cents: 0n, paymentIds: [], paymentCents: [], references: [], last4: acct.last4, account: acct.account, addenda: "" };
    e.cents += p.cents;
    e.paymentIds.push(p.paymentId);
    e.paymentCents.push(p.cents);
    e.references.push(p.reference);
    entries.set(p.contactId, e);
  }
  const list = [...entries.values()]
    .map((e) => ({ ...e, addenda: addendaText(e.references) }))
    .sort((a, b) => a.vendorName.localeCompare(b.vendorName));
  return { entries: list, leftOut, total: list.reduce((a, e) => a + e.cents, 0n) };
}

/** Why a real vendor payment file can't be made now, or null. */
export function whyNoVendorFile(p: { switchOn: boolean; isOwner: boolean; achReady: boolean; entries: number }): string | null {
  if (!p.isOwner) return "Only an owner can make a real ACH file.";
  if (!p.achReady) return "Enter your bank's ACH details first (Payroll → Settings → Direct deposit).";
  if (!p.switchOn) return "ACH files are in trial mode: an owner turns them on under Payroll → Settings → Direct deposit (type ENABLE).";
  if (p.entries === 0) return "No payments to put in the file.";
  return null;
}

/** The entry's identification (15 characters): the first invoice paid. */
export const entryId = (references: readonly string[]) => (references[0] ?? "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 15);
