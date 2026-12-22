/**
 * The demo's review queue: December 2026 card and bank lines not yet in the books, and two
 * saved rules, so every part of the expense agent has something to show (rules, built-in
 * guesses, a shop read from the text, a duplicate, a transfer seen on both statements and
 * possible personal charges). Fictional names only. Tested in tests/demo-review.test.ts.
 */
export type DemoQueueLine = { accountCode: "1010" | "2100"; date: string; description: string; amount: bigint; ref: string };
export type DemoRule = { contains: string; direction: "ANY" | "IN" | "OUT"; accountCode: string; vendor: string };

const card = (date: string, description: string, amount: bigint) => ({ accountCode: "2100" as const, date, description, amount });
const bank = (date: string, description: string, amount: bigint) => ({ accountCode: "1010" as const, date, description, amount });

export const demoQueueLines: DemoQueueLine[] = [
  card("2026-12-01", "POS PURCHASE CREAMLINE DAIRY #4471 SPRINGFIELD", -48_620n),
  card("2026-12-03", "PAPER & PACK SUPPLY INV 22817", -23_840n),
  card("2026-12-04", "POS PURCHASE CREAMLINE DAIRY #4471 SPRINGFIELD", -51_275n),
  card("2026-12-05", "POS PURCHASE CREAMLINE DAIRY #4471 SPRINGFIELD", -51_275n),
  card("2026-12-08", "SQ *CORNER HARDWARE RIVERSIDE 5550123", -6_419n),
  card("2026-12-09", "CITY ELECTRIC CO LAKESIDE", -34_210n),
  card("2026-12-11", "CITY CINEMA 12", -3_850n),
  card("2026-12-14", "PAYMENT THANK YOU", 150_000n),
  card("2026-12-15", "ONLINE PACKAGING DEPOT 88213", -12_999n),
  card("2026-12-16", "GOLF CLUB DUES", -25_000n),
  bank("2026-12-02", "MONTHLY SERVICE FEE", -2_500n),
  bank("2026-12-10", "ACME MUTUAL INSURANCE PREMIUM", -41_000n),
  bank("2026-12-13", "ONLINE PAYMENT TO CARD ENDING 4321", -150_000n),
  bank("2026-12-15", "ACH DEBIT CITY WATER DEPT DOWNTOWN", -9_630n),
  bank("2026-12-17", "MOBILE DEPOSIT REFUND FROM SUPPLIER", 4_500n),
].map((l, i) => ({ ...l, ref: `demo-review:${i + 1}` }));

export const demoRules: DemoRule[] = [
  { contains: "creamline", direction: "OUT", accountCode: "5000", vendor: "Creamline Dairy Distributors" },
  { contains: "monthly service fee", direction: "OUT", accountCode: "6800", vendor: "Bank" },
];
