/**
 * Paper checks for bill payments (pure, no database): check numbers, the amount in words, and
 * grouping payments into checks (one check per check number and bank account, so several bills
 * to one vendor can go on one check).
 */

/** A check number typed in: blank (no check) or a whole number 1 to 99,999,999. */
export function readCheckNumber(text: string): { number: number | null } | { error: string } {
  const t = text.trim().replace(/^#/, "");
  if (t === "") return { number: null };
  if (!/^\d{1,8}$/.test(t) || Number(t) === 0) return { error: "A check number is a whole number, like 1042." };
  return { number: Number(t) };
}

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function underThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
  const r = n % 100;
  if (r >= 20) parts.push(TENS[Math.floor(r / 10)] + (r % 10 ? `-${ONES[r % 10]}` : ""));
  else if (r > 0) parts.push(ONES[r]);
  return parts.join(" ");
}

/** 123456 cents → "One thousand two hundred thirty-four and 56/100". */
export function amountInWords(cents: bigint): string {
  if (cents < 0n) throw new Error("A check can't be for less than zero.");
  let dollars = cents / 100n;
  const rest = String(cents % 100n).padStart(2, "0");
  if (dollars === 0n) return `Zero and ${rest}/100`;
  const scales = ["", " thousand", " million", " billion"];
  const groups: string[] = [];
  for (let i = 0; dollars > 0n; i++) {
    const g = Number(dollars % 1000n);
    if (g) groups.unshift(underThousand(g) + scales[i]);
    dollars /= 1000n;
  }
  const words = groups.join(" ");
  return `${words[0].toUpperCase()}${words.slice(1)} and ${rest}/100`;
}

/** "1,234.56" padded with asterisks so nothing can be added in front: "****1,234.56". */
export function checkAmountText(cents: bigint, width = 14): string {
  const d = cents / 100n;
  const text = `${d.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${String(cents % 100n).padStart(2, "0")}`;
  return text.padStart(width, "*");
}

export type CheckPayment = {
  id: string;
  checkNumber: number;
  accountId: string;
  date: string;
  amount: bigint;
  payee: string;
  payeeAddress: string | null;
  bill: string;
  reference: string | null;
};

export type Check = {
  checkNumber: number;
  accountId: string;
  date: string;
  payee: string;
  payeeAddress: string | null;
  amount: bigint;
  lines: { bill: string; reference: string | null; amount: bigint }[];
};

/** Payments grouped into checks by bank account and check number, in check-number order. */
export function checksFrom(payments: readonly CheckPayment[]): Check[] {
  const by = new Map<string, Check>();
  for (const p of payments) {
    const key = `${p.accountId}:${p.checkNumber}`;
    const c = by.get(key) ?? { checkNumber: p.checkNumber, accountId: p.accountId, date: p.date, payee: p.payee, payeeAddress: p.payeeAddress, amount: 0n, lines: [] };
    c.amount += p.amount;
    c.lines.push({ bill: p.bill, reference: p.reference, amount: p.amount });
    if (p.date > c.date) c.date = p.date;
    by.set(key, c);
  }
  return [...by.values()].sort((a, b) => a.checkNumber - b.checkNumber || a.accountId.localeCompare(b.accountId));
}

/** Check numbers for a batch: one per vendor (in the order given), counting up from the first. */
export function numberChecks<T extends { contactId: string }>(bills: readonly T[], first: number): Map<string, number> {
  const out = new Map<string, number>();
  let next = first;
  for (const b of bills) if (!out.has(b.contactId)) out.set(b.contactId, next++);
  return out;
}

/** Why a check number can't be used on this account: it is already on a check to someone else. */
export function checkNumberProblem(number: number, contactId: string, used: readonly { checkNumber: number; contactId: string }[]): string | null {
  const clash = used.find((u) => u.checkNumber === number && u.contactId !== contactId);
  return clash ? `Check #${number} from this account was already used for another vendor.` : null;
}
