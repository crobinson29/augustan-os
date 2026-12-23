import { describe, expect, it } from "vitest";
import { checkBalanced } from "@/modules/finance/journal";
import { readContact } from "@/modules/operations/contacts";
import { invoicePdf } from "@/modules/operations/invoice-pdf";
import {
  afterPayment,
  dueDateFor,
  dueState,
  formatInvoiceNumber,
  formatQuantity,
  lineAmount,
  openTotals,
  parsePrice,
  parseQuantity,
  paymentLines,
  recordingLines,
} from "@/modules/operations/invoices";
import { fitText, PdfDocument, textWidth, wrapText } from "@/lib/pdf";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("quantities and prices", () => {
  it("reads quantities into thousandths", () => {
    expect(parseQuantity("2")).toBe(2000);
    expect(parseQuantity("1.5")).toBe(1500);
    expect(parseQuantity(".25")).toBe(250);
    expect(parseQuantity("1,000")).toBe(1_000_000);
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("-1")).toBeNull();
    expect(parseQuantity("1.2345")).toBeNull();
    expect(parseQuantity("two")).toBeNull();
    expect(parseQuantity("")).toBeNull();
  });
  it("shows quantities without trailing zeros", () => {
    expect(formatQuantity(2000)).toBe("2");
    expect(formatQuantity(1500)).toBe("1.5");
    expect(formatQuantity(1250)).toBe("1.25");
    expect(formatQuantity(5)).toBe("0.005");
  });
  it("reads prices in cents and refuses negatives", () => {
    expect(parsePrice("12.50", "USD")).toBe(1250n);
    expect(parsePrice("$1,200", "USD")).toBe(120_000n);
    expect(parsePrice("0", "USD")).toBe(0n);
    expect(parsePrice("-5", "USD")).toBeNull();
    expect(parsePrice("1.234", "USD")).toBeNull();
    expect(parsePrice("", "USD")).toBeNull();
  });
  it("rounds quantity × price to the cent, half up", () => {
    expect(lineAmount(2000, 1250n)).toBe(2500n);
    expect(lineAmount(1500, 333n)).toBe(500n); // 499.5 → 500
    expect(lineAmount(333, 100n)).toBe(33n); // 33.3 → 33
    expect(() => lineAmount(0, 100n)).toThrow();
  });
});

describe("journal lines", () => {
  const lines = [
    { accountId: "catering", amount: 48_000n, description: "Sundae bar" },
    { accountId: "tax", amount: 3_000n, description: "Sales tax" },
    { accountId: "unused", amount: 0n, description: "Free napkins" },
  ];
  it("records an invoice: receivable up, income up", () => {
    const out = recordingLines("INVOICE", lines, "ar", "shop1", "INV-0001 · Acme");
    expect(out).toEqual([
      { accountId: "ar", locationId: "shop1", debit: 51_000n, credit: 0n, memo: "INV-0001 · Acme" },
      { accountId: "catering", locationId: "shop1", debit: 0n, credit: 48_000n, memo: "Sundae bar" },
      { accountId: "tax", locationId: "shop1", debit: 0n, credit: 3_000n, memo: "Sales tax" },
    ]);
    expect(checkBalanced(out)).toBeNull();
  });
  it("records a bill: costs up, payable up", () => {
    const out = recordingLines("BILL", lines.slice(0, 1), "ap", null, "BILL-0001");
    expect(out).toEqual([
      { accountId: "catering", locationId: null, debit: 48_000n, credit: 0n, memo: "Sundae bar" },
      { accountId: "ap", locationId: null, debit: 0n, credit: 48_000n, memo: "BILL-0001" },
    ]);
  });
  it("refuses a document with nothing to charge", () => {
    expect(() => recordingLines("INVOICE", [lines[2]], "ar", null, "x")).toThrow();
  });
  it("payments move money the right way", () => {
    expect(paymentLines("INVOICE", 500n, "bank", "ar", null, "p")).toEqual([
      { accountId: "bank", locationId: null, debit: 500n, credit: 0n, memo: "p" },
      { accountId: "ar", locationId: null, debit: 0n, credit: 500n, memo: "p" },
    ]);
    expect(paymentLines("BILL", 500n, "bank", "ap", null, "p")).toEqual([
      { accountId: "ap", locationId: null, debit: 500n, credit: 0n, memo: "p" },
      { accountId: "bank", locationId: null, debit: 0n, credit: 500n, memo: "p" },
    ]);
    expect(() => paymentLines("BILL", 0n, "bank", "ap", null, "p")).toThrow();
  });
});

describe("payments and due dates", () => {
  it("tracks partial and full payment, and undoing one", () => {
    const doc = { total: 10_000n, amountPaid: 0n };
    expect(afterPayment(doc, 4_000n)).toEqual({ amountPaid: 4_000n, status: "OPEN" });
    expect(afterPayment({ total: 10_000n, amountPaid: 4_000n }, 6_000n)).toEqual({ amountPaid: 10_000n, status: "PAID" });
    expect(afterPayment({ total: 10_000n, amountPaid: 10_000n }, -6_000n)).toEqual({ amountPaid: 4_000n, status: "OPEN" });
    expect(() => afterPayment(doc, 10_001n)).toThrow();
    expect(() => afterPayment(doc, -1n)).toThrow();
  });
  it("suggests due dates from payment terms", () => {
    expect(dueDateFor(d("2026-12-01"), 30)).toEqual(d("2026-12-31"));
    expect(dueDateFor(d("2026-12-01"), 0)).toEqual(d("2026-12-01"));
  });
  it("describes where a document stands", () => {
    const open = { status: "OPEN" as const, total: 100n, amountPaid: 0n };
    const today = d("2026-12-18");
    expect(dueState({ ...open, dueDate: d("2026-12-20") }, today)).toEqual({ label: "Due in 2 days", tone: "neutral" });
    expect(dueState({ ...open, dueDate: d("2026-12-18") }, today)).toEqual({ label: "Due today", tone: "warning" });
    expect(dueState({ ...open, dueDate: d("2026-12-17") }, today)).toEqual({ label: "Overdue by 1 day", tone: "warning" });
    expect(dueState({ ...open, amountPaid: 50n, dueDate: d("2026-12-10") }, today).label).toBe("Partly paid, overdue by 8 days");
    expect(dueState({ ...open, status: "PAID", dueDate: d("2026-12-10") }, today).label).toBe("Paid");
    expect(dueState({ ...open, status: "DRAFT", dueDate: d("2026-12-10") }, today).label).toBe("Draft");
  });
  it("adds up what is overdue, due soon and open", () => {
    const today = d("2026-12-18");
    const docs = [
      { status: "OPEN" as const, dueDate: d("2026-12-01"), total: 1_000n, amountPaid: 200n }, // overdue 800
      { status: "OPEN" as const, dueDate: d("2026-12-25"), total: 500n, amountPaid: 0n }, // soon
      { status: "OPEN" as const, dueDate: d("2027-03-01"), total: 300n, amountPaid: 0n }, // later
      { status: "PAID" as const, dueDate: d("2026-12-01"), total: 999n, amountPaid: 999n }, // ignored
    ];
    expect(openTotals(docs, today)).toEqual({ overdue: 800n, dueSoon: 500n, open: 1_600n });
  });
  it("numbers documents", () => {
    expect(formatInvoiceNumber("INVOICE", 7)).toBe("INV-0007");
    expect(formatInvoiceNumber("BILL", 12)).toBe("BILL-0012");
    expect(formatInvoiceNumber("BILL", null)).toBe("Draft");
  });
});

describe("readContact", () => {
  const base = { name: " Riverside  Events ", isCustomer: true, isVendor: false, email: "Hi@Example.com ", phone: "", address: "", notes: "", paymentTermsDays: "" };
  it("cleans up the values", () => {
    expect(readContact(base)).toEqual({
      values: { name: "Riverside Events", isCustomer: true, isVendor: false, email: "hi@example.com", phone: null, address: null, notes: null, paymentTermsDays: 30, defaultAccountCode: null, is1099: false, w9OnFile: false },
    });
  });
  it("explains problems in plain words", () => {
    expect(readContact({ ...base, name: "x" })).toEqual({ error: "Enter a name (2 to 120 characters)." });
    expect(readContact({ ...base, isCustomer: false })).toEqual({ error: "Tick customer, vendor, or both." });
    expect(readContact({ ...base, email: "nope" })).toEqual({ error: "That email address doesn't look right." });
    expect(readContact({ ...base, paymentTermsDays: "400" })).toHaveProperty("error");
  });
});

describe("PDF writer", () => {
  it("measures and fits text with Helvetica widths", () => {
    expect(textWidth("1000", 10)).toBeCloseTo(22.24);
    expect(textWidth("$1,234.50", 10)).toBeCloseTo(44.48);
    expect(fitText("A very long description that will not fit", 60, 10).endsWith("…")).toBe(true);
    expect(wrapText("one two three four five six", 50, 10).length).toBeGreaterThan(1);
  });

  it("writes a valid file whose index points at every object", () => {
    const pdf = new PdfDocument();
    pdf.text(72, 72, "Hello (world) \\ café — ok");
    pdf.addPage();
    pdf.line(0, 0, 10, 10);
    const bytes = pdf.toBytes({ title: "Test" });
    const text = Buffer.from(bytes).toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("(Hello \\(world\\) \\\\ caf\xe9 \x97 ok) Tj");
    expect(text).toContain("/Count 2");
    // Each entry in the cross-reference table must point at "N 0 obj".
    const xrefAt = Number(/startxref\n(\d+)/.exec(text)![1]);
    const table = text.slice(xrefAt).split("\n");
    const count = Number(table[1].split(" ")[1]);
    for (let n = 1; n < count; n++) {
      const offset = Number(table[2 + n].slice(0, 10));
      expect(text.slice(offset, offset + `${n} 0 obj`.length)).toBe(`${n} 0 obj`);
    }
  });

  it("lays out an invoice, moving to a second page when lines run long", () => {
    const data = {
      kind: "INVOICE" as const,
      number: 3,
      status: "OPEN" as const,
      currency: "USD",
      company: "Demo Creamery LLC",
      contact: { name: "Riverside Events Co.", address: "12 River Rd\nSpringfield", email: "events@example.com" },
      issueDate: "2026-12-02",
      dueDate: "2027-01-01",
      reference: null,
      location: "Riverside",
      memo: "Thank you!",
      lines: [{ description: "Sundae bar for 40 guests", quantityMilli: 1000, unitPrice: 48_000n, amount: 48_000n }],
      total: 48_000n,
      amountPaid: 0n,
    };
    const short = Buffer.from(invoicePdf(data)).toString("latin1");
    expect(short).toContain("(INV-0003) Tj");
    expect(short).toContain("($480.00) Tj");
    expect(short).toContain("/Count 1");
    expect(short).not.toContain("Pay online");
    const withLink = Buffer.from(invoicePdf({ ...data, payUrl: "https://example.test/pay/abc" })).toString("latin1");
    expect(withLink).toContain("(https://example.test/pay/abc) Tj");
    const paid = Buffer.from(invoicePdf({ ...data, status: "PAID", amountPaid: 48_000n, payUrl: "https://example.test/pay/abc" })).toString("latin1");
    expect(paid).not.toContain("example.test");
    const long = Buffer.from(invoicePdf({ ...data, lines: Array.from({ length: 60 }, () => data.lines[0]) })).toString("latin1");
    expect(Number(/\/Count (\d+)/.exec(long)![1])).toBeGreaterThanOrEqual(2);
  });
});

describe("readContact 1099 flags", () => {
  const vendor = { name: "Cleaning Co", isCustomer: false, isVendor: true, email: "", phone: "", address: "", notes: "", paymentTermsDays: "30", defaultAccountCode: "", is1099: true, w9OnFile: true };
  it("keeps them for vendors and drops them for customers", () => {
    expect(readContact(vendor)).toMatchObject({ values: { is1099: true, w9OnFile: true } });
    expect(readContact({ ...vendor, isCustomer: true, isVendor: false })).toMatchObject({ values: { is1099: false, w9OnFile: false } });
  });
});
