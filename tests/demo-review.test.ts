import { expect, test } from "vitest";
import { approvableInBulk, suggestAll, type QueueAccount, type QueueLine } from "@/modules/bookkeeping/expense-agent";
import { demoQueueLines, demoRules } from "../prisma/demo-review";

// Account and shop ids are simply their codes and names here.
const accounts: QueueAccount[] = [
  ["1010", "Operating bank account", "ASSET"],
  ["2100", "Business credit card", "LIABILITY"],
  ["5000", "Food & ingredients", "EXPENSE"],
  ["5100", "Packaging", "EXPENSE"],
  ["6220", "Utilities", "EXPENSE"],
  ["6400", "Repairs & maintenance", "EXPENSE"],
  ["6500", "Insurance", "EXPENSE"],
  ["6800", "Bank fees", "EXPENSE"],
].map(([code, name, type]) => ({ id: code, code, name, type }));
const shops = ["Downtown", "Riverside", "Mall", "Lakeside"].map((name, i) => ({ id: name, name, code: `S${i + 1}` }));
const lines: QueueLine[] = demoQueueLines.map((l) => ({ id: l.ref, accountId: l.accountCode, date: l.date, description: l.description, amount: l.amount }));
const rules = demoRules.map((r, i) => ({ id: `rule${i}`, contains: r.contains, direction: r.direction, accountId: r.accountCode, locationId: null, vendor: r.vendor, memo: null }));
const s = suggestAll({ accounts, shops, rules, lines, book: new Map() });
const of = (description: string, n = 0) => s.get(lines.filter((l) => l.description === description)[n].id)!;

test("the demo queue shows every kind of suggestion and flag", () => {
  expect(lines).toHaveLength(15);
  expect(new Set(lines.map((l) => l.date.slice(0, 7)))).toEqual(new Set(["2026-12"]));
  // Saved rules
  expect(of("POS PURCHASE CREAMLINE DAIRY #4471 SPRINGFIELD")).toMatchObject({ accountId: "5000", source: "rule", vendor: "Creamline Dairy Distributors" });
  expect(of("MONTHLY SERVICE FEE")).toMatchObject({ accountId: "6800", source: "rule" });
  // The second Dec 4/5 charge is a duplicate
  expect(of("POS PURCHASE CREAMLINE DAIRY #4471 SPRINGFIELD", 2).flags.map((f) => f.kind)).toEqual(["duplicate"]);
  // Built-in guesses with the shop read from the text
  expect(of("CITY ELECTRIC CO LAKESIDE")).toMatchObject({ accountId: "6220", locationId: "Lakeside", source: "built_in" });
  expect(of("ACH DEBIT CITY WATER DEPT DOWNTOWN")).toMatchObject({ accountId: "6220", locationId: "Downtown" });
  expect(of("ACME MUTUAL INSURANCE PREMIUM")).toMatchObject({ accountId: "6500" });
  expect(of("ONLINE PACKAGING DEPOT 88213")).toMatchObject({ accountId: "5100" });
  // No idea: the person chooses (and can save a rule)
  expect(of("PAPER & PACK SUPPLY INV 22817")).toMatchObject({ accountId: null, source: "none" });
  expect(of("SQ *CORNER HARDWARE RIVERSIDE 5550123")).toMatchObject({ accountId: null, locationId: "Riverside", vendor: "Corner Hardware Riverside" });
  // The card payment is on both statements: recorded once, from the bank's side
  expect(of("ONLINE PAYMENT TO CARD ENDING 4321")).toMatchObject({ accountId: "2100", source: "transfer" });
  expect(of("PAYMENT THANK YOU").flags.map((f) => f.kind)).toContain("duplicate");
  // Possibly personal
  expect(of("CITY CINEMA 12").flags.map((f) => f.kind)).toEqual(["personal"]);
  expect(of("GOLF CLUB DUES").flags.map((f) => f.kind)).toEqual(["personal"]);
  // What Approve all would record
  expect(lines.filter((l) => approvableInBulk(s.get(l.id)!)).length).toBe(8);
});
