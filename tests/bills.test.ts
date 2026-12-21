import { describe, expect, it } from "vitest";
import {
  agingBucket,
  agingSummary,
  billDuplicates,
  dueOccurrences,
  firstOccurrence,
  guessBillMapping,
  matchAccount,
  nextMonthly,
  normalizeRef,
  paymentListRows,
  paymentPlan,
  planBillImport,
  readBillFile,
  readDayOfMonth,
  runSummary,
  whyNotApproveBill,
  type FileBill,
  type PayableBill,
} from "@/modules/operations/bills";
import { readContact } from "@/modules/operations/contacts";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("billDuplicates", () => {
  const others = [
    { id: "a", contactId: "v", reference: "INV-100", total: 5000n, issueDate: d("2026-11-01"), status: "OPEN" },
    { id: "b", contactId: "v", reference: "INV-101", total: 7500n, issueDate: d("2026-11-05"), status: "PAID" },
    { id: "c", contactId: "v", reference: "INV-102", total: 7500n, issueDate: d("2026-11-05"), status: "VOID" },
    { id: "e", contactId: "other", reference: "inv-100", total: 5000n, issueDate: d("2026-11-01"), status: "OPEN" },
  ];
  it("finds the same invoice number for the same vendor, ignoring case and spaces", () => {
    const r = billDuplicates({ id: "x", contactId: "v", reference: " inv-100", total: 1n, issueDate: d("2026-12-01"), status: "DRAFT" }, others);
    expect(r.exact?.id).toBe("a");
    expect(normalizeRef("#INV 100")).toBe("inv100");
  });
  it("finds the same total within 10 days, but not voided bills", () => {
    const r = billDuplicates({ id: "x", contactId: "v", reference: "NEW", total: 7500n, issueDate: d("2026-11-14"), status: "DRAFT" }, others);
    expect(r.exact).toBeNull();
    expect(r.similar.map((s) => s.id)).toEqual(["b"]);
    const later = billDuplicates({ id: "x", contactId: "v", reference: "NEW", total: 7500n, issueDate: d("2026-11-16"), status: "DRAFT" }, others);
    expect(later.similar).toEqual([]);
  });
});

describe("whyNotApproveBill", () => {
  it("needs another admin or owner", () => {
    expect(whyNotApproveBill({ submittedById: "amy", status: "DRAFT" }, "bob", "ADMIN")).toBeNull();
    expect(whyNotApproveBill({ submittedById: "amy", status: "DRAFT" }, "amy", "OWNER")).toMatch(/Someone else/);
    expect(whyNotApproveBill({ submittedById: "amy", status: "DRAFT" }, "bob", "MEMBER")).toMatch(/Only admins/);
    expect(whyNotApproveBill({ submittedById: "amy", status: "OPEN" }, "bob", "ADMIN")).toMatch(/already/);
  });
});

describe("aging", () => {
  const today = d("2026-12-20");
  it("puts bills in buckets by days late", () => {
    expect(agingBucket(d("2026-12-20"), today)).toBe("current");
    expect(agingBucket(d("2026-12-19"), today)).toBe("1-30");
    expect(agingBucket(d("2026-11-20"), today)).toBe("1-30");
    expect(agingBucket(d("2026-11-19"), today)).toBe("31-60");
    expect(agingBucket(d("2026-09-21"), today)).toBe("61-90");
    expect(agingBucket(d("2026-09-20"), today)).toBe("90+");
  });
  it("adds up per bucket and per vendor, biggest first", () => {
    const s = agingSummary(
      [
        { vendor: "Dairy", dueDate: d("2026-12-30"), balance: 100n },
        { vendor: "Dairy", dueDate: d("2026-12-01"), balance: 50n },
        { vendor: "Rent", dueDate: d("2026-12-30"), balance: 1000n },
      ],
      today,
    );
    expect(s.total).toBe(1150n);
    expect(s.totals.current).toBe(1100n);
    expect(s.totals["1-30"]).toBe(50n);
    expect(s.vendors.map((v) => v.vendor)).toEqual(["Rent", "Dairy"]);
  });
});

describe("recurring dates", () => {
  it("moves a month at a time on the same day", () => {
    expect(nextMonthly(d("2026-12-15"), 15)).toEqual(d("2027-01-15"));
    expect(firstOccurrence(d("2026-12-20"), 1)).toEqual(d("2027-01-01"));
    expect(firstOccurrence(d("2026-12-01"), 1)).toEqual(d("2026-12-01"));
  });
  it("lists every date that has come, and the next one", () => {
    const r = dueOccurrences(d("2026-10-01"), 1, d("2026-12-20"));
    expect(r.dates).toEqual([d("2026-10-01"), d("2026-11-01"), d("2026-12-01")]);
    expect(r.next).toEqual(d("2027-01-01"));
    expect(dueOccurrences(d("2027-01-01"), 1, d("2026-12-20")).dates).toEqual([]);
    expect(dueOccurrences(d("2020-01-01"), 1, d("2026-12-20"), 12).dates).toHaveLength(12);
  });
  it("only days 1 to 28", () => {
    expect(readDayOfMonth("28")).toBe(28);
    expect(readDayOfMonth("31")).toHaveProperty("error");
    expect(readDayOfMonth("x")).toHaveProperty("error");
  });
});

describe("readBillFile", () => {
  const csv = [
    "Vendor,Invoice #,Invoice Date,Due Date,Item Description,Extended Price,GL Code,Store",
    "Sunrise Dairy,A100,12/01/2026,12/31/2026,Milk,120.00,5000,Downtown",
    "Sunrise Dairy,A100,12/01/2026,12/31/2026,Cream,30.50,5000,Downtown",
    "Sunrise Dairy,A101,12/03/2026,,Milk,80.00,,",
    "Cone Co,,12/03/2026,,Cones,10,,",
    "Cone Co,C9,13/45/2026,,Cones,10,,",
    "Cone Co,C10,12/05/2026,,Return,-5,,",
  ].join("\n");
  it("guesses the columns", () => {
    const m = guessBillMapping(csv.split("\n")[0].split(","));
    expect(m).toEqual({ vendor: 0, reference: 1, date: 2, dueDate: 3, description: 4, amount: 5, account: 6, shop: 7 });
  });
  it("makes one bill per vendor and invoice number, and lists problems", () => {
    const r = readBillFile(csv, "USD");
    if ("error" in r) throw new Error(r.error);
    expect(r.bills).toHaveLength(2);
    expect(r.bills[0]).toMatchObject({ vendor: "Sunrise Dairy", reference: "A100", date: "2026-12-01", dueDate: "2026-12-31", shop: "Downtown", total: 15050n, rows: [1, 2] });
    expect(r.bills[0].lines[1]).toEqual({ description: "Cream", amount: 3050n, account: "5000" });
    expect(r.bills[1]).toMatchObject({ reference: "A101", dueDate: null, shop: null, total: 8000n });
    expect(r.problems).toEqual([
      "Row 4: no invoice number.",
      'Row 5: the date "13/45/2026" isn\'t a date.',
      "Cone Co invoice C10: the lines add up to zero or less (a credit), left out.",
    ]);
  });
  it("says which columns are missing", () => {
    const r = readBillFile("Name,Total\nA,1", "USD");
    expect(r).toEqual({ error: "Couldn't find these columns: Vendor, Invoice number, Invoice date. Choose them below and read the file again." });
  });
});

describe("matchAccount", () => {
  const accounts = [{ code: "5000", name: "Food & packaging" }, { code: "6200", name: "Rent" }];
  it("matches by code, name, or both", () => {
    expect(matchAccount("5000", accounts)?.code).toBe("5000");
    expect(matchAccount("rent", accounts)?.code).toBe("6200");
    expect(matchAccount("6200 Rent", accounts)?.code).toBe("6200");
    expect(matchAccount("Utilities", accounts)).toBeNull();
    expect(matchAccount(null, accounts)).toBeNull();
  });
});

describe("paymentPlan", () => {
  const bills: PayableBill[] = [
    { id: "a", vendor: "V1", number: 1, reference: "X1", dueDate: d("2026-11-01"), balance: 10000n, status: "OPEN" },
    { id: "b", vendor: "V2", number: 2, reference: null, dueDate: d("2026-12-01"), balance: 2550n, status: "OPEN" },
    { id: "c", vendor: "V2", number: 3, reference: null, dueDate: d("2026-12-01"), balance: 0n, status: "PAID" },
  ];
  it("totals the chosen bills, ignoring repeats", () => {
    const plan = paymentPlan(["a", "b", "a"], bills);
    expect(plan).toEqual({ bills: [bills[0], bills[1]], total: 12550n });
  });
  it("refuses nothing ticked, or a bill that's no longer open", () => {
    expect(paymentPlan([], bills)).toEqual({ error: "Tick at least one bill to pay." });
    expect(paymentPlan(["c"], bills)).toHaveProperty("error");
    expect(paymentPlan(["zzz"], bills)).toHaveProperty("error");
  });
  it("lists bills oldest due first, with days late", () => {
    const rows = paymentListRows([bills[1], bills[0]], d("2026-11-11"), (c) => (Number(c) / 100).toFixed(2), (n) => `BILL-${n}`);
    expect(rows[0][0]).toBe("Vendor");
    expect(rows[1]).toEqual(["V1", "BILL-1", "X1", "2026-11-01", "10", "100.00"]);
    expect(rows[2]).toEqual(["V2", "BILL-2", "", "2026-12-01", "0", "25.50"]);
  });
});

describe("runSummary", () => {
  it("says what the recurring run did", () => {
    expect(runSummary({ created: 0, recorded: 0, problems: [] })).toBe("No recurring bills were due.");
    expect(runSummary({ created: 3, recorded: 2, problems: [] })).toBe("3 bills made, 2 recorded in the books.");
    expect(runSummary({ created: 1, recorded: 0, problems: ["Rent (Landlord) was left as a draft: closed."] })).toBe(
      "1 bill made. Rent (Landlord) was left as a draft: closed.",
    );
  });
});

describe("planBillImport", () => {
  const accounts = [
    { id: "acc-food", code: "5000", name: "Food & ingredients" },
    { id: "acc-paper", code: "5100", name: "Packaging & paper goods" },
  ];
  const shops = [{ id: "s1", name: "Downtown", code: "S1" }];
  const findShop = (t: string) => shops.find((s) => s.name.toLowerCase() === t.toLowerCase() || s.code === t);
  const vendors = [{ id: "v1", name: "Dairy Co", defaultAccountCode: "5000", paymentTermsDays: 14 }];
  const bill = (over: Partial<FileBill>): FileBill => ({
    vendor: "Dairy Co",
    reference: "INV-1",
    date: "2026-11-03",
    dueDate: null,
    shop: null,
    lines: [{ description: "Mix", amount: 1000n, account: null }],
    total: 1000n,
    rows: [1],
    ...over,
  });
  it("uses the vendor's default account and terms", () => {
    const [p] = planBillImport([bill({ vendor: "dairy co" })], vendors, accounts, findShop, new Set());
    expect(p).toMatchObject({ contactId: "v1", vendor: "Dairy Co", dueDate: "2026-11-17", skip: null });
    expect(p.lines).toEqual([{ description: "Mix", amount: 1000n, accountId: "acc-food" }]);
  });
  it("uses the file's account and shop, and adds unknown vendors with 30 days", () => {
    const [p] = planBillImport(
      [bill({ vendor: "New Paper Inc", shop: "S1", lines: [{ description: "Cups", amount: 500n, account: "5100" }], total: 500n })],
      vendors,
      accounts,
      findShop,
      new Set(),
    );
    expect(p).toMatchObject({ contactId: null, locationId: "s1", dueDate: "2026-12-03", skip: null });
    expect(p.lines[0].accountId).toBe("acc-paper");
  });
  it("skips bills already entered, unknown shops and lines with no account", () => {
    const plans = planBillImport(
      [bill({}), bill({ reference: "INV-2", shop: "Nowhere" }), bill({ vendor: "New Paper Inc", reference: "P-1" }), bill({ reference: "INV-3", lines: [{ description: "x", amount: 1000n, account: "9999" }] })],
      vendors,
      accounts,
      findShop,
      new Set(["v1|inv-1"]),
    );
    expect(plans.map((p) => p.skip)).toEqual([
      "Already entered.",
      'No shop called "Nowhere".',
      "No account: add an Account column, or set the vendor's default account.",
      'No account "9999".',
    ]);
  });
});

describe("readContact default account", () => {
  const base = { name: "Dairy Co", isCustomer: false, isVendor: true, email: "", phone: "", address: "", notes: "", paymentTermsDays: "14" };
  it("keeps a vendor's default account code", () => {
    expect(readContact({ ...base, defaultAccountCode: " 5000 " })).toMatchObject({ values: { defaultAccountCode: "5000" } });
    expect(readContact(base)).toMatchObject({ values: { defaultAccountCode: null } });
  });
  it("drops it for customers and refuses odd codes", () => {
    expect(readContact({ ...base, isVendor: false, isCustomer: true, defaultAccountCode: "5000" })).toMatchObject({ values: { defaultAccountCode: null } });
    expect(readContact({ ...base, defaultAccountCode: "50 00!" })).toHaveProperty("error");
  });
});
