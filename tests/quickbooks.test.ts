import { describe, expect, it } from "vitest";
import { parseCsv } from "@/lib/csv";
import {
  codeRange,
  matchQbAccount,
  newAccountName,
  parseQbAccountList,
  parseQbContacts,
  parseQbJournal,
  planChart,
  planContacts,
  qbAccountsUsed,
  qbEntryLines,
  qbGroup,
  qbMemo,
  qbRef,
  qbRefs,
  qbShopsUsed,
} from "@/modules/finance/quickbooks";

// Made-up exports in the shapes QuickBooks writes them (title rows, then a header).

const accountList = `Sample Company
Account List

Account #,Full name,Type,Detail type,Description,Balance
1010,Checking,Bank,Checking,,"12,345.67"
,Undeposited Funds,Other Current Assets,Undeposited Funds,,0.00
,Accounts Receivable (A/R),Accounts receivable (A/R),Accounts Receivable (A/R),,500.00
,Visa Card,Credit Card,Credit Card,,-200.00
,Sales,Income,Sales of Product Income,,
,Discounts given,Income,Discounts/Refunds Given,,
,Utilities:Electric,Expenses,Utilities,Power bill,
,Estimates,Non-Posting,Estimate,,
TOTAL,,,,,
`;

const existing = [
  {
    id: "a1",
    code: "1010",
    name: "Operating checking",
    type: "ASSET" as const,
  },
  { id: "a2", code: "4000", name: "Sales", type: "INCOME" as const },
  {
    id: "a3",
    code: "1200",
    name: "Accounts receivable",
    type: "ASSET" as const,
  },
  { id: "a4", code: "6100", name: "Rent", type: "EXPENSE" as const },
];

describe("QuickBooks account list", () => {
  it("reads accounts, numbers and types, leaving out non-posting ones", () => {
    const r = parseQbAccountList(parseCsv(accountList));
    if ("error" in r) throw new Error(r.error);
    expect(r.accounts.map((a) => a.name)).toEqual([
      "Checking",
      "Undeposited Funds",
      "Accounts Receivable (A/R)",
      "Visa Card",
      "Sales",
      "Discounts given",
      "Utilities:Electric",
    ]);
    expect(r.accounts[0].number).toBe("1010");
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain("Non-Posting");
  });

  it("reads a number at the start of the name", () => {
    const r = parseQbAccountList(
      parseCsv("Account,Type\n6200 Insurance,Expense\n"),
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.accounts[0]).toMatchObject({ name: "Insurance", number: "6200" });
  });

  it("refuses a file without Account and Type", () => {
    expect(
      parseQbAccountList(parseCsv("Date,Amount\n1/1/2026,5\n")),
    ).toHaveProperty("error");
  });

  it("maps QuickBooks types to report groups", () => {
    expect(qbGroup("Bank")).toBe("CURRENT_ASSET");
    expect(qbGroup("Fixed Assets")).toBe("FIXED_ASSET");
    expect(qbGroup("Accounts payable (A/P)")).toBe("CURRENT_LIABILITY");
    expect(qbGroup("Long Term Liability")).toBe("LONG_TERM_LIABILITY");
    expect(qbGroup("Income", "Discounts/Refunds Given")).toBe("CONTRA_REVENUE");
    expect(qbGroup("Cost of Goods Sold")).toBe("COST_OF_SALES");
    expect(qbGroup("Other Expense")).toBe("OTHER_EXPENSE");
    expect(qbGroup("Non-Posting")).toBeNull();
  });

  it("numbers bank accounts and cards where the Bank page looks", () => {
    expect(codeRange("Bank", "CURRENT_ASSET")).toEqual([1010, 1099]);
    expect(codeRange("Credit Card", "CURRENT_LIABILITY")).toEqual([2100, 2199]);
  });

  it("matches by number, then name, and numbers the new ones", () => {
    const r = parseQbAccountList(parseCsv(accountList));
    if ("error" in r) throw new Error(r.error);
    const plan = planChart(r.accounts, existing);
    const by = (name: string) => plan.find((p) => p.account.name === name)!;
    expect(by("Checking").match?.id).toBe("a1"); // by number 1010
    expect(by("Sales").match?.id).toBe("a2"); // by name
    expect(by("Undeposited Funds")).toMatchObject({
      match: null,
      code: "1300",
      group: "CURRENT_ASSET",
    });
    expect(by("Accounts Receivable (A/R)")).toMatchObject({
      match: null,
      code: "1210",
    }); // 1200 is taken
    expect(by("Visa Card")).toMatchObject({
      code: "2100",
      group: "CURRENT_LIABILITY",
    });
    expect(by("Discounts given")).toMatchObject({
      code: "4900",
      group: "CONTRA_REVENUE",
    });
    expect(by("Utilities:Electric")).toMatchObject({
      code: "6000",
      group: "OPERATING_EXPENSE",
    });
  });

  it("warns when a match is a different kind of account", () => {
    const plan = planChart(
      [
        {
          line: 2,
          name: "Rent",
          number: null,
          qbType: "Bank",
          detailType: "",
          description: "",
        },
      ],
      existing,
    );
    expect(plan[0].match?.id).toBe("a4");
    expect(plan[0].warning).toContain("different kind");
  });

  it("keeps a QuickBooks number when it fits", () => {
    const plan = planChart(
      [
        {
          line: 2,
          name: "Insurance",
          number: "6200",
          qbType: "Expense",
          detailType: "",
          description: "",
        },
      ],
      existing,
    );
    expect(plan[0].code).toBe("6200");
    // A number of the wrong kind (5 for a bank) gets a new one.
    const plan2 = planChart(
      [
        {
          line: 2,
          name: "Savings",
          number: "5000",
          qbType: "Bank",
          detailType: "",
          description: "",
        },
      ],
      existing,
    );
    expect(plan2[0].code).toBe("1020");
  });

  it("names sub-accounts with their parent", () => {
    expect(newAccountName("Utilities:Electric")).toBe("Utilities: Electric");
    expect(newAccountName("Expenses:Utilities:Gas")).toBe("Utilities: Gas");
    expect(newAccountName("Rent")).toBe("Rent");
  });

  it("matches journal accounts by full name or last part", () => {
    const accounts = [
      { code: "6010", name: "Electric" },
      { code: "1010", name: "Checking" },
    ];
    expect(matchQbAccount("Utilities:Electric", null, accounts)?.code).toBe(
      "6010",
    );
    expect(matchQbAccount("1010 Checking", "1010", accounts)?.code).toBe(
      "1010",
    );
    expect(matchQbAccount("Nothing", null, accounts)).toBeUndefined();
  });
});

// Classic Online / Desktop layout: date, type and number only on each transaction's first row.
const journalClassic = `Sample Company
Journal
January 1-31, 2026

,Date,Transaction Type,Num,Name,Memo/Description,Account,Class,Debit,Credit
,01/05/2026,Invoice,1001,Jane's Cafe,Catering,Accounts Receivable (A/R),,$250.00,
,,,,Jane's Cafe,Ice cream cakes,Sales,Downtown,,$250.00
,,,,,,,,$250.00,$250.00
,,,,,,,,,
,01/07/2026,Expense,,City Power,January power,Utilities:Electric,Riverside,"1,000.00",
,,,,City Power,,Checking,,,"1,000.00"
,,,,,,,,"1,000.00","1,000.00"
,01/09/2026,Journal Entry,JE-3,,Bad one,Checking,,10.00,
,,,,,,Sales,,,9.00
,,,,,,,,10.00,9.00
TOTAL,,,,,,,,"1,260.00","1,259.00"

Accrual basis Tuesday, February 3, 2026 09:15 AM GMT-06:00
`;

// Newer layout: every row repeats the date, type and number.
const journalRepeated = `Journal
Transaction date,Transaction type,Num,Name,Distribution account,Debit,Credit
2026-02-01,Deposit,,,Checking,100.00,
2026-02-01,Deposit,,,Sales,,60.00
2026-02-01,Deposit,,,Sales,,40.00
2026-02-01,Deposit,,,Checking,100.00,
2026-02-01,Deposit,,,Sales,,100.00
2026-02-02,Bill,77,Dairy Co,Accounts Payable (A/P),,(30.00)
2026-02-02,Bill,77,Dairy Co,Cost of Goods Sold,-30.00,
`;

describe("QuickBooks journal", () => {
  it("groups the classic layout into transactions and skips totals and footers", () => {
    const r = parseQbJournal(parseCsv(journalClassic), "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.transactions).toHaveLength(2);
    const [inv, exp] = r.transactions;
    expect(inv).toMatchObject({
      date: "2026-01-05",
      type: "Invoice",
      num: "1001",
      name: "Jane's Cafe",
      memo: "Catering",
    });
    expect(inv.lines).toEqual([
      {
        account: "Accounts Receivable (A/R)",
        accountNumber: null,
        debit: 25000n,
        credit: 0n,
        memo: "Catering",
        shop: "",
      },
      {
        account: "Sales",
        accountNumber: null,
        debit: 0n,
        credit: 25000n,
        memo: "Ice cream cakes",
        shop: "Downtown",
      },
    ]);
    expect(exp.lines[0]).toMatchObject({
      account: "Utilities:Electric",
      debit: 100000n,
      shop: "Riverside",
    });
    // The unbalanced one is left out with its row.
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain("doesn't balance");
    expect(r.problems[0]).toContain("JE-3");
  });

  it("splits repeated-date rows where each transaction balances; negatives swap sides", () => {
    const r = parseQbJournal(parseCsv(journalRepeated), "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.transactions.map((t) => t.lines.length)).toEqual([3, 2, 2]);
    const bill = r.transactions[2];
    // (30.00) in the Credit column is a debit; -30.00 in the Debit column is a credit.
    expect(bill.lines[0]).toMatchObject({ debit: 3000n, credit: 0n });
    expect(bill.lines[1]).toMatchObject({ debit: 0n, credit: 3000n });
  });

  it("uses Trans # when the file has it", () => {
    const csv = `Trans #,Type,Date,Num,Name,Memo,Account,Debit,Credit
5,Check,01/02/2026,101,Landlord,Rent,Rent,500.00,
5,Check,01/02/2026,101,Landlord,Rent,Checking,,500.00
6,Check,01/02/2026,101,Landlord,Rent,Rent,500.00,
6,Check,01/02/2026,101,Landlord,Rent,Checking,,500.00
`;
    const r = parseQbJournal(parseCsv(csv), "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.transactions).toHaveLength(2);
    // Identical transactions get different fingerprints, the same ones every time.
    const refs = qbRefs(r.transactions);
    expect(refs[0]).toMatch(/^qb:[0-9a-f]{32}$/);
    expect(refs[1]).toBe(`${refs[0]}:2`);
    expect(qbRefs(r.transactions)).toEqual(refs);
  });

  it("leaves out a transaction with an unreadable amount", () => {
    const csv = `Date,Type,Account,Debit,Credit
01/02/2026,Check,Rent,abc,
,,Checking,,500.00
01/03/2026,Check,Rent,5.00,
,,Checking,,5.00
`;
    const r = parseQbJournal(parseCsv(csv), "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.transactions).toHaveLength(1);
    expect(r.transactions[0].date).toBe("2026-01-03");
    expect(r.problems[0]).toContain("couldn't read the amount");
  });

  it("refuses files that aren't a journal", () => {
    expect(
      parseQbJournal(
        parseCsv("Date,Description,Amount\n1/1/2026,x,5\n"),
        "USD",
      ),
    ).toHaveProperty("error");
  });

  it("lists accounts and classes used, and writes a memo", () => {
    const r = parseQbJournal(parseCsv(journalClassic), "USD");
    if ("error" in r) throw new Error(r.error);
    expect(
      qbAccountsUsed(r.transactions).map((a) => [a.name, a.lines]),
    ).toEqual([
      ["Accounts Receivable (A/R)", 1],
      ["Sales", 1],
      ["Utilities:Electric", 1],
      ["Checking", 1],
    ]);
    expect(qbShopsUsed(r.transactions)).toEqual(["Downtown", "Riverside"]);
    expect(qbMemo(r.transactions[0])).toBe(
      "QuickBooks Invoice 1001 · Jane's Cafe · Catering",
    );
    expect(
      qbMemo({ ...r.transactions[0], type: "", num: "", name: "", memo: "" }),
    ).toBe("QuickBooks entry");
  });

  it("fingerprints change with any amount", () => {
    const r = parseQbJournal(parseCsv(journalClassic), "USD");
    if ("error" in r) throw new Error(r.error);
    const t = r.transactions[0];
    const changed = {
      ...t,
      lines: [
        { ...t.lines[0], debit: 25001n },
        { ...t.lines[1], credit: 25001n },
      ],
    };
    expect(qbRef(changed)).not.toBe(qbRef(t));
  });

  it("builds entry lines with mapped accounts and shops", () => {
    const r = parseQbJournal(parseCsv(journalClassic), "USD");
    if ("error" in r) throw new Error(r.error);
    const accounts = new Map([
      ["Accounts Receivable (A/R)", "ar"],
      ["Sales", "sales"],
    ]);
    const shops = new Map<string, string | null>([["Downtown", "s1"]]);
    const built = qbEntryLines(r.transactions[0], accounts, shops, "s9");
    expect(built).toEqual({
      lines: [
        {
          accountId: "ar",
          locationId: "s9",
          debit: 25000n,
          credit: 0n,
          memo: "Catering",
        },
        {
          accountId: "sales",
          locationId: "s1",
          debit: 0n,
          credit: 25000n,
          memo: "Ice cream cakes",
        },
      ],
    });
    expect(qbEntryLines(r.transactions[1], accounts, shops, null)).toEqual({
      missing: "Utilities:Electric",
    });
  });
});

describe("QuickBooks contact lists", () => {
  const customers = `Customer Contact List
Customer,Phone Numbers,Email,Full Name,Billing Address
Jane's Cafe,"Phone: (555) 010-2000 Mobile: 555-999-0000",jane@example.com,Jane Doe,"1 Main St, Springfield"
Bob's Diner,,not an email,,
Jane's Cafe,,,,
`;

  it("reads names, emails, phones and addresses", () => {
    const r = parseQbContacts(parseCsv(customers));
    if ("error" in r) throw new Error(r.error);
    expect(r.kind).toBe("customer");
    expect(r.contacts).toHaveLength(2);
    expect(r.contacts[0]).toMatchObject({
      name: "Jane's Cafe",
      email: "jane@example.com",
      phone: "(555) 010-2000",
      address: "1 Main St, Springfield",
    });
    expect(r.contacts[1]).toMatchObject({
      name: "Bob's Diner",
      email: null,
      phone: null,
    });
    expect(r.problems[0]).toContain("not an email");
  });

  it("knows a vendor list", () => {
    const r = parseQbContacts(
      parseCsv("Vendor,Email\nDairy Co,orders@dairy.example\n"),
    );
    if ("error" in r) throw new Error(r.error);
    expect(r.kind).toBe("vendor");
  });

  it("plans new, updated and unchanged contacts", () => {
    const r = parseQbContacts(parseCsv(customers));
    if ("error" in r) throw new Error(r.error);
    const plan = planContacts(
      [
        ...r.contacts,
        { line: 9, name: "Same Co", email: null, phone: null, address: null },
      ],
      [
        {
          id: "c1",
          name: "jane's cafe",
          isCustomer: true,
          isVendor: false,
          email: null,
          phone: null,
          address: null,
        },
        {
          id: "c2",
          name: "Same Co",
          isCustomer: true,
          isVendor: false,
          email: null,
          phone: null,
          address: null,
        },
      ],
      "customer",
    );
    expect(plan.map((p) => p.action)).toEqual(["update", "new", "same"]);
    // Already a customer with nothing new, but the vendor list adds the role.
    expect(
      planContacts(
        [{ line: 9, name: "Same Co", email: null, phone: null, address: null }],
        [
          {
            id: "c2",
            name: "Same Co",
            isCustomer: true,
            isVendor: false,
            email: null,
            phone: null,
            address: null,
          },
        ],
        "vendor",
      )[0].action,
    ).toBe("update");
  });
});
