// QuickBooks open invoices and unpaid bills: reading the reports and planning what comes in.
import { describe, expect, test } from "vitest";
import { openItemKey, openItemText, parseQbOpenItems, planOpenItems } from "@/modules/finance/quickbooks-open";

const online = [
  ["Demo Creamery LLC"],
  ["Open Invoices"],
  ["As of December 23, 2026"],
  [""],
  ["Date", "Transaction type", "Num", "Customer", "Due date", "Amount", "Open balance"],
  ["11/15/2026", "Invoice", "1042", "Lakeview Catering", "12/15/2026", "1,200.00", "700.00"],
  ["12/01/2026", "Invoice", "1050", "Summer Camp Co", "12/31/2026", "350.00", "350.00"],
  ["12/02/2026", "Credit Memo", "1051", "Summer Camp Co", "", "-50.00", "-50.00"],
  ["12/03/2026", "Invoice", "1052", "Paid Up Inc", "01/02/2027", "90.00", "0.00"],
  ["", "", "", "", "", "TOTAL", "1,000.00"],
];

const desktop = [
  ["", "Type", "Date", "Num", "Due Date", "Aging", "Open Balance"],
  ["Acme Dairy Supply"],
  ["", "Bill", "12/05/2026", "A-77", "12/20/2026", "3", "412.50"],
  ["", "Bill", "12/10/2026", "", "", "", "(5.00)"],
  ["Total Acme Dairy Supply", "", "", "", "", "", "407.50"],
  ["Paper Goods Co"],
  ["", "Bill", "12/12/2026", "PG-1", "12/27/2026", "", "88.10"],
  ["TOTAL", "", "", "", "", "", "495.60"],
];

describe("reading QuickBooks open items", () => {
  test("Online open invoices: customer column, credits and paid ones left out", () => {
    const r = parseQbOpenItems(online, "USD", null);
    if ("error" in r) throw new Error(r.error);
    expect(r.kind).toBe("invoice");
    expect(r.items).toEqual([
      { line: 6, kind: "invoice", date: "2026-11-15", dueDate: "2026-12-15", number: "1042", name: "Lakeview Catering", amount: 120_000n, open: 70_000n },
      { line: 7, kind: "invoice", date: "2026-12-01", dueDate: "2026-12-31", number: "1050", name: "Summer Camp Co", amount: 35_000n, open: 35_000n },
    ]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/Credit Memo 1051, Summer Camp Co.*only invoices/);
  });
  test("Desktop unpaid bills: names from group rows, negative balances left out", () => {
    const r = parseQbOpenItems(desktop, "USD", null);
    if ("error" in r) throw new Error(r.error);
    expect(r.kind).toBe("bill");
    expect(r.items.map((i) => [i.name, i.number, i.open, i.dueDate])).toEqual([
      ["Acme Dairy Supply", "A-77", 41_250n, "2026-12-20"],
      ["Paper Goods Co", "PG-1", 8_810n, "2026-12-27"],
    ]);
    expect(r.problems.join(" ")).toMatch(/negative balance/);
  });
  test("asks which kind when the file can't tell; refuses other reports", () => {
    const plain = [["Date", "Num", "Name", "Open balance"], ["12/01/2026", "9", "X", "5"]];
    expect(parseQbOpenItems(plain, "USD", null)).toEqual({ error: "Choose whether these are open invoices or unpaid bills." });
    const r = parseQbOpenItems(plain, "USD", "bill");
    if ("error" in r) throw new Error(r.error);
    expect(r.items[0]).toMatchObject({ kind: "bill", name: "X", open: 500n, amount: null, dueDate: "2026-12-01" });
    expect(parseQbOpenItems([["Account", "Balance"]], "USD", null)).toHaveProperty("error");
  });
});

describe("planning", () => {
  const items = (() => {
    const r = parseQbOpenItems(online, "USD", null);
    if ("error" in r) throw new Error(r.error);
    return r.items;
  })();
  test("already-imported items and new names are found", () => {
    const plan = planOpenItems(items, [{ contactName: "lakeview catering", reference: "#1042", issueDate: "2026-11-15", total: 70_000n }], ["Lakeview Catering"]);
    expect(plan.map((p) => [p.item.number, p.action, p.newContact])).toEqual([
      ["1042", "already", false],
      ["1050", "new", true],
    ]);
  });
  test("an item with no number matches by date and amount", () => {
    expect(openItemKey("A", "", "2026-12-01", 5n)).toBe(openItemKey("a ", null, "2026-12-01", 5n));
    expect(openItemKey("A", "12", "2026-12-01", 5n)).not.toBe(openItemKey("A", null, "2026-12-01", 5n));
  });
  test("the line and memo say where it came from", () => {
    const fmt = (c: bigint) => `$${(Number(c) / 100).toFixed(2)}`;
    expect(openItemText(items[0], fmt)).toEqual({
      line: "Open balance of QuickBooks invoice 1042",
      memo: "Brought over from QuickBooks (original $1200.00, $500.00 already paid there).",
    });
    expect(openItemText(items[1], fmt).memo).toBe("Brought over from QuickBooks.");
  });
});
