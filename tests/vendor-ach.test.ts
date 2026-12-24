import { describe, expect, test } from "vitest";
import { buildAchFile, type AchCompany } from "@/modules/payroll/nacha";
import { addendaText, entryId, vendorAchPlan, whyNoVendorFile, type VendorPayment } from "@/modules/operations/vendor-ach";

const company: AchCompany = {
  companyName: "DEMO LLC",
  companyId: "1234567890",
  originRouting: "011000015",
  immediateDestination: "011000015",
  destinationName: "TEST BANK",
  immediateOrigin: "1234567890",
  originName: "DEMO LLC",
};
const acct = { routing: "021000021", account: "123456789", type: "CHECKING" as const };
const pay = (over: Partial<VendorPayment>): VendorPayment => ({
  paymentId: "p1",
  contactId: "v1",
  vendorName: "Dairy Co",
  cents: 10_000n,
  reference: "1001",
  checkNumber: null,
  undone: false,
  inFile: false,
  fromBank: true,
  ...over,
});

describe("addendaText", () => {
  test("lists the invoices", () => {
    expect(addendaText(["1001", "1002", "1001"])).toBe("INV 1001, 1002");
    expect(addendaText([])).toBe("");
  });
  test("fits in 80 characters, saying how many more", () => {
    const refs = Array.from({ length: 20 }, (_, i) => `INVOICE-${1000 + i}`);
    const t = addendaText(refs);
    expect(t.length).toBeLessThanOrEqual(80);
    expect(t).toMatch(/^INV INVOICE-1000, .* \+\d+ MORE$/);
  });
});

describe("vendorAchPlan", () => {
  const accounts = new Map([["v1", { account: acct, last4: "6789" }]]);
  test("one entry per vendor, payments added up", () => {
    const plan = vendorAchPlan([pay({}), pay({ paymentId: "p2", cents: 5_000n, reference: "1002" })], accounts);
    expect(plan.entries).toHaveLength(1);
    expect(plan.entries[0]).toMatchObject({ cents: 15_000n, paymentIds: ["p1", "p2"], addenda: "INV 1001, 1002", last4: "6789" });
    expect(plan.total).toBe(15_000n);
    expect(plan.leftOut).toEqual([]);
  });
  test("leaves out checks, undone, already filed and vendors without an account", () => {
    const plan = vendorAchPlan(
      [
        pay({ paymentId: "a", checkNumber: "1043" }),
        pay({ paymentId: "b", undone: true }),
        pay({ paymentId: "c", inFile: true }),
        pay({ paymentId: "d", contactId: "v2", vendorName: "Cones Inc" }),
        pay({ paymentId: "e", fromBank: false }),
      ],
      accounts,
    );
    expect(plan.entries).toEqual([]);
    expect(plan.leftOut.map((l) => l.reason)).toEqual([
      "paid by check #1043",
      "the payment was undone",
      "already in an ACH file",
      "no bank account on file for this vendor: pay by check",
      "not paid from a bank account",
    ]);
  });
});

describe("whyNoVendorFile", () => {
  test("owner, ACH details, switch, payments", () => {
    expect(whyNoVendorFile({ switchOn: true, isOwner: false, achReady: true, entries: 1 })).toMatch(/owner/);
    expect(whyNoVendorFile({ switchOn: true, isOwner: true, achReady: false, entries: 1 })).toMatch(/ACH details/);
    expect(whyNoVendorFile({ switchOn: false, isOwner: true, achReady: true, entries: 1 })).toMatch(/trial mode/);
    expect(whyNoVendorFile({ switchOn: true, isOwner: true, achReady: true, entries: 0 })).toMatch(/No payments/);
    expect(whyNoVendorFile({ switchOn: true, isOwner: true, achReady: true, entries: 2 })).toBeNull();
  });
});

describe("CCD+ file", () => {
  const file = (live: boolean) =>
    buildAchFile({
      live,
      company,
      createdDate: "2026-12-23",
      createdTime: "0930",
      fileIdModifier: "A",
      effectiveDate: "2026-12-28",
      payDate: "2026-12-23",
      sec: "CCD",
      description: "VENDOR PAY",
      fileKind: "vendors",
      entries: [{ name: "Dairy Co", id: entryId(["INV-1001"]), account: acct, cents: 15_000n, addenda: "INV 1001, 1002" }],
    });
  test("batch is CCD with the description, entry flags its addenda", () => {
    const f = file(true);
    expect(f.lines[1].slice(50, 53)).toBe("CCD");
    expect(f.lines[1].slice(53, 63)).toBe("VENDOR PAY");
    expect(f.lines[2][0]).toBe("6");
    expect(f.lines[2][78]).toBe("1"); // addenda record indicator
    expect(f.lines[2].slice(12, 29).trim()).toBe("123456789");
    expect(f.lines[3]).toBe("705" + "INV 1001, 1002".padEnd(80, " ") + "0001" + "0000001");
    expect(f.filename).toBe("vendors-2026-12-23-A.ach");
  });
  test("control records count the addenda; entryCount is payments", () => {
    const f = file(true);
    expect(f.lines[4].slice(4, 10)).toBe("000002"); // batch: entry + addenda
    expect(f.lines[5].slice(13, 21)).toBe("00000002"); // file control
    expect(f.entryCount).toBe(1);
    for (const l of f.lines) expect(l).toHaveLength(94);
  });
  test("a test file zeroes the account", () => {
    const f = file(false);
    expect(f.lines[2].slice(12, 29)).toBe("0".repeat(17));
    expect(f.filename).toBe("TEST-DO-NOT-UPLOAD-vendors-2026-12-23-A.ach");
  });
  test("addenda refused in a PPD file", () => {
    expect(() =>
      buildAchFile({ live: false, company, createdDate: "2026-12-23", createdTime: "0930", fileIdModifier: "A", effectiveDate: "2026-12-28", payDate: "2026-12-23", entries: [{ name: "X", id: "1", account: acct, cents: 1n, addenda: "INV 1" }] }),
    ).toThrow(/CCD/);
  });
});
