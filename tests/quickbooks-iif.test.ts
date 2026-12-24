// QuickBooks Desktop IIF files → the tables the QuickBooks import steps read.
import { describe, expect, test } from "vitest";
import { iifAccountsTable, iifContactsTable, iifContents, iifJournalTable, looksLikeIif, readIif } from "@/modules/finance/quickbooks-iif";
import { parseQbAccountList, parseQbContacts, parseQbJournal } from "@/modules/finance/quickbooks";

const T = "\t";
const iif = [
  ["!ACCNT", "NAME", "ACCNTTYPE", "DESC", "ACCNUM"].join(T),
  ["ACCNT", "Checking", "BANK", "Main account", "1010"].join(T),
  ["ACCNT", "Utilities:Electric", "EXP", "", ""].join(T),
  ["ACCNT", "Sales", "INC", "", "4000"].join(T),
  ["ACCNT", "Estimates", "NONPOSTING", "", ""].join(T),
  ["!CUST", "NAME", "BADDR1", "BADDR2", "PHONE1", "EMAIL"].join(T),
  ["CUST", '"Sample Catering, Inc."', "1 Demo St", "Demo City", "555-0100", "ap@example.com"].join(T),
  ["!VEND", "NAME", "ADDR1", "PHONE1", "EMAIL"].join(T),
  ["VEND", "Sample Power Co", "2 Demo Ave", "", ""].join(T),
  ["!TRNS", "TRNSID", "TRNSTYPE", "DATE", "ACCNT", "NAME", "CLASS", "AMOUNT", "DOCNUM", "MEMO"].join(T),
  ["!SPL", "SPLID", "TRNSTYPE", "DATE", "ACCNT", "NAME", "CLASS", "AMOUNT", "DOCNUM", "MEMO"].join(T),
  ["!ENDTRNS"].join(T),
  ["TRNS", "", "CHECK", "12/05/2026", "Checking", "Sample Power Co", "", "-125.40", "1001", "December power"].join(T),
  ["SPL", "", "CHECK", "12/05/2026", "Utilities:Electric", "Sample Power Co", "Downtown", "125.40", "1001", ""].join(T),
  ["ENDTRNS"].join(T),
  ["TRNS", "", "DEPOSIT", "12/06/2026", "Checking", "", "", "1,000.00", "", "Sales deposit"].join(T),
  ["SPL", "", "DEPOSIT", "12/06/2026", "Sales", "", "", "-1000.00", "", ""].join(T),
  ["ENDTRNS"].join(T),
].join("\r\n");

describe("IIF files", () => {
  const records = readIif(iif);
  test("are recognised and read by their header rows", () => {
    expect(looksLikeIif(iif)).toBe(true);
    expect(looksLikeIif("Date,Account,Debit\n")).toBe(false);
    expect(records.filter((r) => r.kind === "ACCNT")).toHaveLength(4);
    expect(records.find((r) => r.kind === "CUST")?.fields.NAME).toBe("Sample Catering, Inc.");
    expect(iifContents(records)).toBe("accounts, customers, vendors, transactions");
    expect(iifContents([])).toBe("nothing this import reads");
  });
  test("accounts read like an Account List (non-posting left out)", () => {
    const r = parseQbAccountList(iifAccountsTable(records));
    if ("error" in r) throw new Error(r.error);
    expect(r.accounts.map((a) => [a.name, a.number, a.qbType])).toEqual([
      ["Checking", "1010", "Bank"],
      ["Utilities:Electric", null, "Expense"],
      ["Sales", "4000", "Income"],
    ]);
    expect(r.problems).toHaveLength(1);
  });
  test("customers and vendors read like Contact Lists", () => {
    const c = parseQbContacts(iifContactsTable(records, "customer"));
    if ("error" in c) throw new Error(c.error);
    expect(c.kind).toBe("customer");
    expect(c.contacts[0]).toMatchObject({ name: "Sample Catering, Inc.", email: "ap@example.com", phone: "555-0100", address: "1 Demo St, Demo City" });
    const v = parseQbContacts(iifContactsTable(records, "vendor"));
    if ("error" in v) throw new Error(v.error);
    expect(v.kind).toBe("vendor");
    expect(v.contacts.map((x) => x.name)).toEqual(["Sample Power Co"]);
  });
  test("transactions read like a Journal report, balanced, signed amounts split into debit and credit", () => {
    const { table, problems } = iifJournalTable(records);
    expect(problems).toEqual([]);
    expect(table[1]).toEqual(["1", "12/05/2026", "Check", "1001", "Sample Power Co", "December power", "Checking", "", "125.40", ""]);
    expect(table[2]).toEqual(["1", "12/05/2026", "Check", "1001", "Sample Power Co", "December power", "Utilities:Electric", "125.40", "", "Downtown"]);
    const j = parseQbJournal(table, "USD");
    if ("error" in j) throw new Error(j.error);
    expect(j.transactions).toHaveLength(2);
    expect(j.transactions[1].lines.map((l) => [l.account, l.debit, l.credit])).toEqual([
      ["Checking", 100_000n, 0n],
      ["Sales", 0n, 100_000n],
    ]);
  });
  test("split lines outside a transaction are reported", () => {
    const bad = readIif(["!SPL\tACCNT\tAMOUNT", "SPL\tSales\t-5"].join("\n"));
    expect(iifJournalTable(bad).problems[0]).toMatch(/outside a transaction/);
  });
});
