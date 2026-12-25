import { describe, expect, test } from "vitest";
import { amountsIn, findDate, findReference, findTerms, findTotal, fromAi, fromStored, guessVendorName, matchVendor, readBillText, readReview, toStored } from "@/modules/operations/bill-reader";

const vendors = [
  { id: "v1", name: "Fresh Dairy" },
  { id: "v2", name: "Fresh Dairy Supply Co." },
  { id: "v3", name: "Ace" },
  { id: "v4", name: "Northfield Paper Goods, Inc." },
];

describe("findDate", () => {
  test.each([
    ["Invoice Date: 12/03/2026", "2026-12-03"],
    ["Date 1/2/27", "2027-01-02"],
    ["2026-11-30", "2026-11-30"],
    ["December 3, 2026", "2026-12-03"],
    ["Dec. 3rd 2026", "2026-12-03"],
    ["3 Sept 2026", "2026-09-03"],
    ["02/30/2026", null],
    ["Phone 555-0142", null],
  ])("%s → %s", (text, want) => expect(findDate(text)).toBe(want));
});

describe("amounts", () => {
  test("dollars, commas, parentheses and minus", () => {
    expect(amountsIn("Qty 10 $1,234.50 (12.00) -3.10 7")).toEqual([123450n, -1200n, -310n]);
  });
});

describe("findTotal", () => {
  test("amount due beats a plain total, and subtotal and tax are not totals", () => {
    const lines = ["Subtotal 500.00", "Total Tax 35.00", "Total 535.00", "Past due 0.00   Amount Due $535.00"];
    expect(findTotal(lines)).toEqual({ total: 53500n, label: "Past due 0.00   Amount Due $535.00" });
  });
  test("the amount can be on the next line; a later total wins", () => {
    expect(findTotal(["Invoice Total", "$88.10"])?.total).toBe(8810n);
    expect(findTotal(["Total 10.00", "Total 12.00"])?.total).toBe(1200n);
    expect(findTotal(["Total items 4", "TOTAL 1,002.00"])?.total).toBe(100200n);
  });
  test("nothing labelled: null", () => {
    expect(findTotal(["Cups 425.00", "Napkins 75.00"])).toBeNull();
  });
});

describe("findReference", () => {
  test.each([
    [["Invoice No: NPG-88213"], "NPG-88213"],
    [["Invoice #  10442"], "10442"],
    [["INV # A-77/1."], "A-77/1"],
    [["Invoice Number", "  556012"], "556012"],
    [["INVOICE 20931"], "20931"],
    [["Invoice Date 12/03/2026"], null],
    [["Bill to: Demo"], null],
  ])("%j → %s", (lines, want) => expect(findReference(lines)).toBe(want));
});

describe("terms", () => {
  test("net days, due in, on receipt", () => {
    expect(findTerms(["Terms: Net 30"])).toBe(30);
    expect(findTerms(["Payment due within 15 days"])).toBe(15);
    expect(findTerms(["Due upon receipt"])).toBe(0);
    expect(findTerms(["Thanks"])).toBeNull();
  });
});

describe("vendor", () => {
  test("the longest known name in the text, ignoring Inc/LLC/punctuation and short names", () => {
    expect(matchVendor("FRESH DAIRY SUPPLY CO\nInvoice", vendors)?.id).toBe("v2");
    expect(matchVendor("Fresh Dairy, Springfield", vendors)?.id).toBe("v1");
    expect(matchVendor("Northfield Paper Goods Inc", vendors)?.id).toBe("v4");
    expect(matchVendor("Ace Hardware", vendors)).toBeNull();
    expect(matchVendor("Freshdairy", vendors)).toBeNull();
  });
  test("a guess skips headings, addresses, phones and the bill-to company", () => {
    const lines = ["INVOICE", "Demo Creamery LLC", "1200 Industrial Pkwy", "Lakeview Linen Service   Invoice #: 5", "(217) 555-0142"];
    expect(guessVendorName(lines, ["Demo Creamery LLC"])).toBe("Lakeview Linen Service");
    expect(guessVendorName(["Bill To:", "Page 1"], [])).toBeNull();
  });
});

describe("readBillText", () => {
  const chrome = [
    "INVOICE",
    "Northfield Paper Goods Co.   Invoice No: NPG-88213",
    "1200 Industrial Pkwy, Springfield, IL 62701   Invoice Date: December 3, 2026",
    "(217) 555-0142 · billing@example.com   Terms: Net 30",
    "Bill To:",
    "Demo Creamery LLC",
    "Item   Qty   Price   Amount",
    "16 oz cups, case   10   42.50   425.00",
    "Subtotal $500.00",
    "Sales Tax $35.00",
    "Total Due $535.00",
  ];
  test("a whole bill from a known vendor, due date from the terms", () => {
    const r = readBillText(chrome, vendors, ["Demo Creamery LLC"]);
    expect(r).toMatchObject({ vendor: "Northfield Paper Goods, Inc.", vendorId: "v4", reference: "NPG-88213", issueDate: "2026-12-03", dueDate: "2027-01-02", termsDays: 30, total: 53500n });
    expect(r.notes.join(" ")).toContain("net 30");
  });
  test("a printed due date wins over terms; a new vendor is a guess", () => {
    const lines = ["Lakeview Linen Service", "Date: 11/28/2026", "Ship date: 11/29/2026", "Due Date: 12/10/2026", "Net 30", "Balance Due 64.00"];
    const r = readBillText(lines, vendors, []);
    expect(r).toMatchObject({ vendor: "Lakeview Linen Service", vendorId: null, issueDate: "2026-11-28", dueDate: "2026-12-10", total: 6400n, reference: null });
    expect(r.notes).toContain("Invoice number: not found.");
  });
  test("an empty text finds nothing and says so", () => {
    const r = readBillText([], vendors, []);
    expect(r).toMatchObject({ vendor: null, total: null, issueDate: null, dueDate: null });
    expect(r.notes).toEqual(["Vendor: not found.", "Invoice number: not found.", "Bill date: not found.", "Total: not found."]);
  });
});

describe("stored reads and the review form", () => {
  test("stored and read back; bad values become null", () => {
    const r = readBillText(["Total due 12.30", "Invoice # 55"], vendors, []);
    const back = fromStored(JSON.parse(JSON.stringify(toStored(r, "pdf-text"))));
    expect(back).toMatchObject({ method: "pdf-text", total: 1230n, reference: "55" });
    expect(fromStored({ method: "x", total: "1.5", issueDate: "12/1/2026", notes: [1, "a"] })).toMatchObject({ method: "none", total: null, issueDate: null, notes: ["a"] });
    expect(fromStored(null)).toBeNull();
  });
  test("the AI's reading matches a vendor by name", () => {
    expect(fromAi({ vendor: "FRESH DAIRY SUPPLY", date: "2026-12-01", total: 990n, reference: " 7 " }, vendors)).toMatchObject({ vendorId: "v2", reference: "7", total: 990n });
    expect(fromAi({ vendor: "", date: null, total: 0n, reference: "" }, vendors)).toMatchObject({ vendor: null, total: null });
  });
  const ok = { contactId: "", newVendor: " Lakeview  Linen ", reference: "", issueDate: "2026-12-01", dueDate: "", total: "$1,064.5", accountId: "0190a3b4-0000-7000-8000-000000000001", locationId: "", description: "" };
  test("a good form", () => {
    expect(readReview(ok)).toMatchObject({ contactId: null, newVendor: "Lakeview Linen", total: 106450n, locationId: null, description: "From the scanned bill" });
  });
  test.each([
    [{ newVendor: "" }, "Choose the vendor"],
    [{ issueDate: "2026-02-30" }, "bill date"],
    [{ dueDate: "2026-11-01" }, "due date"],
    [{ total: "0" }, "more than"],
    [{ total: "12.345" }, "Type the total"],
    [{ accountId: "x" }, "account"],
  ])("refuses %j", (change, msg) => {
    const r = readReview({ ...ok, ...change });
    expect("error" in r && r.error).toContain(msg);
  });
});

describe("wrapped layouts", () => {
  test("a date whose year wrapped into the next line's right column", () => {
    const lines = ["Northfield Paper Goods   Invoice No: NPG-88213", "Co.   Invoice Date: December 3,", "1200 Industrial Pkwy, Springfield, IL 62701   2026", "Total Due $535.00"];
    expect(readBillText(lines, [], []).issueDate).toBe("2026-12-03");
  });
});
