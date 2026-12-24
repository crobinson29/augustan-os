// Direct deposit: pure rules for bank details and NACHA (ACH) files. Tested in tests/nacha.test.ts.
//
// A NACHA file is fixed-width text, 94 characters a line ("records"):
//   1 File header · 5 Batch header · 6 one Entry detail per deposit · 8 Batch control · 9 File control,
//   padded with lines of 9s to a multiple of 10 lines.
// We make one PPD batch (payroll to people's own accounts) of credits only (service class 220).
//
// SAFETY: a file is real only when `live` is true, which the database side allows only while the
// company's "Direct deposit: Live" switch is on. Otherwise every account number is zeros and the
// file is marked TEST-DO-NOT-UPLOAD, so a bank would reject every deposit in it.
import { addDays, nthWeekday, weekday, ymd } from "./tax-dates";

// ─── Bank details ───────────────────────────────────────────────────────────

/** ABA routing number checksum: 3·(d1+d4+d7) + 7·(d2+d5+d8) + (d3+d6+d9) must end in 0. */
export function abaValid(routing: string): boolean {
  if (!/^\d{9}$/.test(routing)) return false;
  const d = [...routing].map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  // 000000000 passes the arithmetic but is no bank.
  return sum % 10 === 0 && routing !== "000000000";
}

export type AccountType = "CHECKING" | "SAVINGS";
export type BankAccount = { routing: string; account: string; type: AccountType };

/** Routing and account numbers as typed (spaces and dashes allowed), checked. */
export function readBankAccount(input: { routing: string; account: string; type: string }): BankAccount | { error: string } {
  const routing = input.routing.replace(/[\s-]/g, "");
  const account = input.account.replace(/[\s-]/g, "");
  if (!/^\d{9}$/.test(routing)) return { error: "The routing number has 9 digits." };
  if (!abaValid(routing)) return { error: "That routing number isn't valid (its check digit doesn't match): check it against a check or the bank's website." };
  if (!/^\d{4,17}$/.test(account)) return { error: "The account number is 4 to 17 digits." };
  if (/^0+$/.test(account)) return { error: "The account number can't be all zeros." };
  const type = input.type === "SAVINGS" ? "SAVINGS" : input.type === "CHECKING" ? "CHECKING" : null;
  if (!type) return { error: "Choose checking or savings." };
  return { routing, account, type };
}

export type SplitRule = { kind: "FIXED"; cents: bigint } | { kind: "PERCENT"; bp: number };

/** How much of the second account's split is typed: "$100" fixed or "25%" of net pay. */
export function readSplit(kind: string, value: string): SplitRule | { error: string } {
  const v = value.replace(/[$,%\s]/g, "");
  if (kind === "PERCENT") {
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) return { error: "Type the percent for the second account, e.g. 25." };
    const bp = Math.round(Number(v) * 100);
    if (bp <= 0 || bp >= 10000) return { error: "The second account's percent must be between 0 and 100." };
    return { kind: "PERCENT", bp };
  }
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return { error: "Type the amount for the second account, e.g. 100.00." };
  const [whole, cents = ""] = v.split(".");
  const amount = BigInt(whole) * 100n + BigInt(cents.padEnd(2, "0"));
  if (amount <= 0n) return { error: "The second account's amount must be more than $0." };
  return { kind: "FIXED", cents: amount };
}

/**
 * Net pay shared between the accounts: the second gets its fixed amount (at most the net) or its
 * percent (rounded down to the cent); the first gets the rest. Accounts getting $0 are left out.
 */
export function splitNet(netCents: bigint, second: SplitRule | null): { first: bigint; second: bigint } {
  if (netCents <= 0n) return { first: 0n, second: 0n };
  let s = 0n;
  if (second?.kind === "FIXED") s = second.cents < netCents ? second.cents : netCents;
  if (second?.kind === "PERCENT") s = (netCents * BigInt(second.bp)) / 10000n;
  return { first: netCents - s, second: s };
}

/** What screens show of an account number. */
export const last4 = (account: string) => account.slice(-4);

// ─── Banking days ───────────────────────────────────────────────────────────

const fedCache = new Map<number, Set<string>>();
/**
 * Federal Reserve holidays (no ACH settlement). Unlike the IRS's DC list: a holiday on a Sunday is
 * the Monday after, one on a Saturday isn't moved (banks are open the Friday), and DC Emancipation
 * Day and Inauguration Day don't count.
 */
export function fedHolidays(year: number): Set<string> {
  const cached = fedCache.get(year);
  if (cached) return cached;
  const sundayToMonday = (d: string) => (weekday(d) === 0 ? addDays(d, 1) : d);
  const days = [
    sundayToMonday(ymd(year, 1, 1)),
    nthWeekday(year, 1, 1, 3),
    nthWeekday(year, 2, 1, 3),
    nthWeekday(year, 5, 1, -1),
    sundayToMonday(ymd(year, 6, 19)),
    sundayToMonday(ymd(year, 7, 4)),
    nthWeekday(year, 9, 1, 1),
    nthWeekday(year, 10, 1, 2),
    sundayToMonday(ymd(year, 11, 11)),
    nthWeekday(year, 11, 4, 4),
    sundayToMonday(ymd(year, 12, 25)),
  ];
  const set = new Set(days);
  fedCache.set(year, set);
  return set;
}

export const isBankingDay = (date: string) => {
  const w = weekday(date);
  return w !== 0 && w !== 6 && !fedHolidays(Number(date.slice(0, 4))).has(date);
};

export function bankingDaysAfter(date: string, n: number): string {
  let d = date;
  for (let i = 0; i < n; ) {
    d = addDays(d, 1);
    if (isBankingDay(d)) i++;
  }
  return d;
}

/** Banks need the file 2 banking days before the money lands. */
export const EFFECTIVE_BANKING_DAYS = 2;
export const effectiveDateFor = (today: string) => bankingDaysAfter(today, EFFECTIVE_BANKING_DAYS);

// ─── Company (originator) details ──────────────────────────────────────────

export type AchCompany = {
  /** Company name on employees' statements (16 characters). */
  companyName: string;
  /** Company identification from the bank, 10 characters (often "1" + the EIN). */
  companyId: string;
  /** The routing number of the company's bank (the ODFI). */
  originRouting: string;
  /** Immediate destination: the routing number the bank says to put in the file header. */
  immediateDestination: string;
  destinationName: string;
  /** Immediate origin: 10 characters the bank gives (often the company ID). */
  immediateOrigin: string;
  originName: string;
};

export function readAchCompany(f: Record<keyof AchCompany, string>): AchCompany | { error: string } {
  const t = (s: string) => s.trim();
  const companyName = t(f.companyName).toUpperCase();
  const companyId = t(f.companyId).replace(/-/g, "");
  const originRouting = t(f.originRouting).replace(/[\s-]/g, "");
  const immediateDestination = t(f.immediateDestination).replace(/[\s-]/g, "");
  const immediateOrigin = t(f.immediateOrigin).replace(/-/g, "");
  const destinationName = t(f.destinationName).toUpperCase();
  const originName = t(f.originName).toUpperCase() || companyName;
  if (!companyName || companyName.length > 16) return { error: "Company name: 1 to 16 characters (it shows on employees' bank statements)." };
  if (!/^[A-Za-z0-9 ]{10}$/.test(companyId)) return { error: "Company ID: exactly 10 characters, as your bank gives it (often 1 followed by the EIN)." };
  if (!abaValid(originRouting)) return { error: "Your bank's routing number isn't valid." };
  if (!abaValid(immediateDestination)) return { error: "Immediate destination: the 9-digit routing number your bank tells you to use." };
  if (!/^[A-Za-z0-9 ]{9,10}$/.test(immediateOrigin)) return { error: "Immediate origin: 9 or 10 characters, as your bank gives it." };
  if (!destinationName || destinationName.length > 23) return { error: "Bank name (destination): 1 to 23 characters." };
  if (originName.length > 23) return { error: "Origin name: up to 23 characters." };
  return { companyName, companyId, originRouting, immediateDestination, destinationName, immediateOrigin, originName };
}

// ─── The file ───────────────────────────────────────────────────────────────

/** Letters, numbers and plain punctuation only, upper case, left-aligned, cut or padded to `n`. */
export function alpha(value: string, n: number): string {
  const clean = value
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toUpperCase();
  return clean.slice(0, n).padEnd(n, " ");
}

/** Digits, right-aligned with zeros; refuses a number too long for the field. */
export function num(value: bigint | number | string, n: number): string {
  const s = String(value);
  if (!/^\d+$/.test(s)) throw new Error(`Not a whole number: ${s}`);
  if (s.length > n) throw new Error(`${s} doesn't fit in ${n} digits.`);
  return s.padStart(n, "0");
}

/** `addenda`: payment details for the receiver (CCD+ only), up to 80 characters, e.g. the invoices paid. */
export type AchEntry = { name: string; id: string; account: BankAccount; cents: bigint; addenda?: string };

export type AchFileInput = {
  live: boolean;
  company: AchCompany;
  /** File creation moment, local to the company ("YYYY-MM-DD", "HHMM"). */
  createdDate: string;
  createdTime: string;
  /** A–Z or 0–9: different for each file made the same day. */
  fileIdModifier: string;
  effectiveDate: string;
  /** The pay date, shown to employees ("descriptive date"). */
  payDate: string;
  entries: AchEntry[];
  /** Prenotes: $0 entries (codes 23 / 33) that only check each account; no money moves. */
  prenote?: boolean;
  /** PPD (payroll, people; the default) or CCD (payments to businesses: vendors). */
  sec?: "PPD" | "CCD";
  /** The batch's entry description shown on statements (10 characters), and the file name's kind. */
  description?: string;
  fileKind?: string;
};

export type AchFile = { text: string; lines: string[]; entryCount: number; totalCents: bigint; entryHash: string; filename: string };

const yymmdd = (d: string) => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10);
export const TEST_ACCOUNT = "0".repeat(17);

export function buildAchFile(input: AchFileInput): AchFile {
  const c = input.company;
  if (!/^[A-Z0-9]$/.test(input.fileIdModifier)) throw new Error("The file ID modifier is one letter or digit.");
  if (input.entries.length === 0) throw new Error("No deposits to put in the file.");
  if (input.entries.length > 9_999_999) throw new Error("Too many deposits.");
  const odfi = c.originRouting.slice(0, 8);
  const batchNumber = 1;
  const lines: string[] = [];

  // 1: File header
  lines.push(
    "1" + "01" + (" " + c.immediateDestination) + alpha(c.immediateOrigin, 10).replace(/^(\S{9}) $/, " $1") +
      yymmdd(input.createdDate) + num(input.createdTime, 4) + input.fileIdModifier + "094" + "10" + "1" +
      alpha(c.destinationName, 23) + alpha(c.originName, 23) + alpha(input.live ? "" : "TESTFILE", 8),
  );
  // 5: Batch header (credits only)
  const sec = input.sec ?? "PPD";
  if (sec !== "CCD" && input.entries.some((e) => e.addenda)) throw new Error("Payment details (addenda) go only in CCD files.");
  lines.push(
    "5" + "220" + alpha(c.companyName, 16) + alpha(input.live ? "" : "TEST DO NOT UPLOAD", 20) + alpha(c.companyId, 10) + sec +
      alpha(!input.live ? "TEST ONLY" : input.prenote ? "PRENOTE" : (input.description ?? "PAYROLL"), 10) + yymmdd(input.payDate) + yymmdd(input.effectiveDate) + "   " + "1" + odfi + num(batchNumber, 7),
  );
  // 6: one entry per deposit
  let hash = 0n;
  let total = 0n;
  let addendaCount = 0;
  input.entries.forEach((e, i) => {
    if (input.prenote ? e.cents !== 0n : e.cents <= 0n) throw new Error(input.prenote ? "Prenotes are always $0." : "Every deposit must be more than $0.");
    if (!abaValid(e.account.routing)) throw new Error("An employee's routing number isn't valid.");
    const code = input.prenote ? (e.account.type === "SAVINGS" ? "33" : "23") : e.account.type === "SAVINGS" ? "32" : "22";
    const rdfi = e.account.routing.slice(0, 8);
    hash += BigInt(rdfi);
    total += e.cents;
    const hasAddenda = Boolean(e.addenda);
    lines.push(
      "6" + code + rdfi + e.account.routing[8] + alpha(input.live ? e.account.account : TEST_ACCOUNT, 17) + num(e.cents, 10) +
        alpha(e.id, 15) + alpha(e.name, 22) + "  " + (hasAddenda ? "1" : "0") + odfi + num(i + 1, 7),
    );
    // 7: one addenda record (type 05) with the payment details, tied to its entry's sequence number.
    if (hasAddenda) {
      addendaCount += 1;
      lines.push("7" + "05" + alpha(e.addenda!, 80) + num(1, 4) + num(i + 1, 7));
    }
  });
  const entryHash = num(hash % 10_000_000_000n, 10);
  // Entry/addenda count in the control records counts both kinds of record.
  const count = input.entries.length + addendaCount;
  // 8: Batch control
  lines.push("8" + "220" + num(count, 6) + entryHash + num(0, 12) + num(total, 12) + alpha(c.companyId, 10) + " ".repeat(19) + " ".repeat(6) + odfi + num(batchNumber, 7));
  // 9: File control; blocks of 10 lines
  const records = lines.length + 1;
  const blocks = Math.ceil(records / 10);
  lines.push("9" + num(1, 6) + num(blocks, 6) + num(count, 8) + entryHash + num(0, 12) + num(total, 12) + " ".repeat(39));
  while (lines.length % 10 !== 0) lines.push("9".repeat(94));
  for (const l of lines) if (l.length !== 94) throw new Error(`A line is ${l.length} characters, not 94.`);

  const filename = `${input.live ? "" : "TEST-DO-NOT-UPLOAD-"}${input.prenote ? "prenote" : (input.fileKind ?? "payroll")}-${input.prenote ? input.createdDate : input.payDate}-${input.fileIdModifier}.ach`;
  return { text: lines.join("\r\n") + "\r\n", lines, entryCount: input.entries.length, totalCents: total, entryHash, filename };
}

/** The modifier for the nth file made the same day (0 → A … 25 → Z, then 0–9). */
export function fileIdModifier(sameDayBefore: number): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  if (sameDayBefore >= chars.length) throw new Error("Too many files made today.");
  return chars[sameDayBefore];
}

/** Typing ENABLE (any case, spaces ignored) turns the live switch on. */
export const confirmsEnable = (typed: string) => typed.trim().toUpperCase() === "ENABLE";

// ─── Planning a pay run's deposits ─────────────────────────────────────────

export type SavedAccount = { slot: number; account: BankAccount; last4: string; split: SplitRule | null };
export type PlanLine = { lineId: string; employeeId: string; name: string; netPay: bigint };
export type PlannedDeposit = { lineId: string; employeeId: string; name: string; slot: number; last4: string; account: BankAccount; cents: bigint };

/**
 * Each paycheck with take-home pay becomes one or two deposits (slot 2 gets its split, slot 1 the
 * rest; a $0 part is left out). People without a bank account on file get a paper check.
 */
export function depositPlan(lines: readonly PlanLine[], accounts: ReadonlyMap<string, readonly SavedAccount[]>) {
  const deposits: PlannedDeposit[] = [];
  const paperChecks: PlanLine[] = [];
  for (const l of lines) {
    if (l.netPay <= 0n) continue;
    const mine = accounts.get(l.employeeId) ?? [];
    const first = mine.find((a) => a.slot === 1);
    if (!first) {
      paperChecks.push(l);
      continue;
    }
    const second = mine.find((a) => a.slot === 2);
    const parts = splitNet(l.netPay, second?.split ?? null);
    if (parts.first > 0n) deposits.push({ lineId: l.lineId, employeeId: l.employeeId, name: l.name, slot: 1, last4: first.last4, account: first.account, cents: parts.first });
    if (second && parts.second > 0n) deposits.push({ lineId: l.lineId, employeeId: l.employeeId, name: l.name, slot: 2, last4: second.last4, account: second.account, cents: parts.second });
  }
  const total = deposits.reduce((s, d) => s + d.cents, 0n);
  return { deposits, paperChecks, total };
}

/**
 * Why a REAL file can't be made, or null when it can. The switch being off always refuses:
 * that is the safety rule (tested), whatever else is true.
 */
export function whyNoLiveFile(p: { switchOn: boolean; isOwner: boolean; runStatus: string; achReady: boolean; lockedAlready: boolean; reissueReason: string | null }): string | null {
  if (!p.switchOn) return "Direct deposit is in trial mode: only test files can be made. An owner can turn it on in Payroll → Settings.";
  if (!p.isOwner) return "Only an owner can make a real direct deposit file.";
  if (p.runStatus !== "APPROVED") return "Only an approved pay run can be paid by direct deposit.";
  if (!p.achReady) return "Enter your bank's ACH details in Payroll → Settings first.";
  if (p.lockedAlready && !p.reissueReason?.trim()) return "A real file was already made for this run. To make another, say why (e.g. a deposit the bank returned).";
  return null;
}

// ─── Prenotes ────────────────────────────────────────────────────────────────

/** Banking days a prenote should have before the first real deposit to that account (NACHA rule). */
export const PRENOTE_BANKING_DAYS = 3;

/** Where an account stands: no prenote yet, prenote sent but not yet 3 banking days old, or clear. */
export function prenoteStatus(sentOn: string | null, today: string): { kind: "none" } | { kind: "waiting"; clearOn: string } | { kind: "clear" } {
  if (!sentOn) return { kind: "none" };
  const clearOn = bankingDaysAfter(sentOn, PRENOTE_BANKING_DAYS);
  return today >= clearOn ? { kind: "clear" } : { kind: "waiting", clearOn };
}
