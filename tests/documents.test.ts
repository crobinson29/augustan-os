import { describe, expect, it } from "vitest";
import {
  detectFileType,
  expiryStatus,
  expiryText,
  looksSensitive,
  MAX_FILE_BYTES,
  needsRenewal,
  ORGANIZATION_QUOTA_BYTES,
  readDetails,
  readUpload,
  safeReturn,
  safeFileName,
  sizeText,
} from "@/modules/documents/documents";
import { necThreshold, spendByMonth, vendor1099Csv, vendor1099s, type VendorPayment } from "@/modules/operations/vendors";

const bytes = (text: string, extra: number[] = []) => new Uint8Array([...[...text].map((c) => c.charCodeAt(0)), ...extra, ...new Array(16).fill(0)]);
const pdf = bytes("%PDF-1.7\n");

describe("detectFileType", () => {
  it("knows PDFs and photos by their first bytes", () => {
    expect(detectFileType(pdf)?.mime).toBe("application/pdf");
    expect(detectFileType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))?.mime).toBe("image/png");
    expect(detectFileType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))?.ext).toBe("jpg");
    expect(detectFileType(bytes("RIFF\0\0\0\0WEBP"))?.mime).toBe("image/webp");
    expect(detectFileType(bytes("\0\0\0\x18ftypheic"))).toEqual({ mime: "image/heic", ext: "heic", inline: false });
  });
  it("refuses anything else, whatever its name", () => {
    expect(detectFileType(bytes("<html><script>"))).toBeNull();
    expect(detectFileType(bytes("PK\x03\x04 zip"))).toBeNull();
    expect(detectFileType(new Uint8Array([0x25]))).toBeNull();
  });
});

describe("readUpload", () => {
  const text = { title: "", kind: "INSURANCE", expiresOn: "2027-03-31", note: "" };
  const file = (over: Partial<{ name: string; size: number; head: Uint8Array }> = {}) => ({ name: "Liability COI 2026.pdf", size: 120_000, head: pdf, ...over });
  it("accepts a PDF and takes the title from the file name", () => {
    const read = readUpload(text, file(), 0);
    expect(read).toEqual({
      values: { title: "Liability COI 2026", kind: "INSURANCE", expiresOn: "2027-03-31", note: "" },
      type: { mime: "application/pdf", ext: "pdf", inline: true },
    });
  });
  it("refuses empty, big, unknown and over-quota files", () => {
    expect(readUpload(text, file({ size: 0 }), 0)).toHaveProperty("error");
    expect(readUpload(text, file({ size: MAX_FILE_BYTES + 1 }), 0)).toHaveProperty("error");
    expect(readUpload(text, file({ head: bytes("MZ program") }), 0)).toHaveProperty("error");
    expect(readUpload(text, file(), ORGANIZATION_QUOTA_BYTES - 1000)).toHaveProperty("error");
  });
  it("refuses W-9s and tax IDs, and bad dates and kinds", () => {
    expect(readUpload(text, file({ name: "Acme W-9.pdf" }), 0)).toHaveProperty("error");
    expect(readUpload({ ...text, title: "Owner SSN card" }, file(), 0)).toHaveProperty("error");
    expect(readUpload({ ...text, expiresOn: "2027-02-30" }, file(), 0)).toHaveProperty("error");
    expect(readUpload({ ...text, kind: "W9" }, file(), 0)).toHaveProperty("error");
  });
  it("spots sensitive names without flagging ordinary words", () => {
    expect(looksSensitive("w9 form")).toBe(true);
    expect(looksSensitive("Tax ID letter")).toBe(true);
    expect(looksSensitive("Walk-in cooler repair")).toBe(false);
    expect(looksSensitive("Tint film invoice")).toBe(false);
  });
});

describe("expiry", () => {
  it("says expired, soon or fine", () => {
    expect(expiryStatus("2026-12-18", "2026-12-21")).toEqual({ status: "expired", daysLeft: -3 });
    expect(expiryStatus("2027-01-31", "2026-12-21")).toEqual({ status: "soon", daysLeft: 41 });
    expect(expiryStatus("2027-06-30", "2026-12-21")?.status).toBe("ok");
    expect(expiryStatus(null, "2026-12-21")).toBeNull();
  });
  it("writes it in words", () => {
    expect(expiryText({ status: "expired", daysLeft: -1 }, "2026-12-20")).toBe("Expired 1 day ago");
    expect(expiryText({ status: "soon", daysLeft: 0 }, "2026-12-21")).toBe("Expires today");
    expect(expiryText({ status: "soon", daysLeft: 12 }, "2027-01-02")).toBe("Expires in 12 days");
    expect(expiryText({ status: "ok", daysLeft: 200 }, "2027-07-09")).toBe("Expires 2027-07-09");
  });
  it("lists what needs renewing, most urgent first", () => {
    const list = needsRenewal(
      [
        { id: "a", expiresOn: "2027-01-31" },
        { id: "b", expiresOn: null },
        { id: "c", expiresOn: "2026-12-01" },
        { id: "d", expiresOn: "2028-01-01" },
      ],
      "2026-12-21",
    );
    expect(list.map((d) => d.id)).toEqual(["c", "a"]);
  });
});

describe("file names and sizes", () => {
  it("makes download names safe", () => {
    expect(safeFileName('../../etc/"passwd".exe', "pdf")).toBe("etcpasswd.pdf");
    expect(safeFileName("Café invoice #12.PDF", "pdf")).toBe("Caf invoice 12.pdf");
    expect(safeFileName("", "jpg")).toBe("document.jpg");
  });
  it("shows sizes", () => {
    expect(sizeText(1_234_567)).toBe("1.2 MB");
    expect(sizeText(2_048)).toBe("2 KB");
    expect(sizeText(0)).toBe("0 KB");
    expect(sizeText(10)).toBe("1 KB");
  });
});

describe("1099 list", () => {
  const pay = (contactId: string, over: Partial<VendorPayment>): VendorPayment => ({
    contactId,
    name: contactId,
    is1099: true,
    w9OnFile: false,
    date: "2026-05-01",
    amount: 100_000n,
    byCard: false,
    ...over,
  });
  it("uses $600 for 2025 and $2,000 from 2026", () => {
    expect(necThreshold(2025)).toEqual({ amount: 60_000n, checked: true });
    expect(necThreshold(2026)).toEqual({ amount: 200_000n, checked: true });
    expect(necThreshold(2027)).toEqual({ amount: 200_000n, checked: false });
  });
  it("adds up the year's payments, leaves card payments out and flags who needs a 1099", () => {
    const rows = vendor1099s(
      [
        pay("Cleaner", { amount: 150_000n }),
        pay("Cleaner", { amount: 60_000n, date: "2026-09-01" }),
        pay("Cleaner", { amount: 50_000n, byCard: true }),
        pay("Cleaner", { amount: 99_999n, date: "2025-12-31" }),
        pay("Plumber", { amount: 199_999n, w9OnFile: true }),
        pay("Dairy", { amount: 900_000n, is1099: false }),
      ],
      2026,
    );
    expect(rows.map((r) => [r.name, r.reportable, r.byCard, r.needs1099])).toEqual([
      ["Cleaner", 210_000n, 50_000n, true],
      ["Plumber", 199_999n, 0n, false],
      ["Dairy", 900_000n, 0n, false],
    ]);
    const csv = vendor1099Csv(rows, 2026, (c) => (Number(c) / 100).toFixed(2));
    expect(csv).toEqual([
      ["Vendor", "Year", "Nonemployee compensation (box 1)", "Paid by card (left out)", "W-9 on file", "Tax ID"],
      ["Cleaner", "2026", "2100.00", "500.00", "No", "Admins and owners only"],
    ]);
  });
  it("puts tax IDs in the 1099 file for admins, and says when one is missing", () => {
    const rows = vendor1099s([pay("Cleaner", { amount: 300_000n, taxIdKind: "EIN", taxIdLast4: "6789" }), pay("Painter", { amount: 300_000n })], 2026);
    const fmt = (c: bigint) => (Number(c) / 100).toFixed(2);
    const csv = vendor1099Csv(rows, 2026, fmt, new Map([[rows.find((r) => r.name === "Cleaner")!.contactId, "123456789"]]));
    expect(csv.slice(1).map((r) => [r[0], r[5]])).toEqual([
      ["Cleaner", "EIN 12-3456789"],
      ["Painter", "Missing"],
    ]);
    expect(rows.find((r) => r.name === "Cleaner")).toMatchObject({ taxIdKind: "EIN", taxIdLast4: "6789" });
  });
  it("adds up bills per month", () => {
    expect(
      spendByMonth(
        [
          { issueDate: "2026-10-05", total: 1000n },
          { issueDate: "2026-10-20", total: 500n },
          { issueDate: "2026-12-01", total: 7n },
        ],
        ["2026-10", "2026-11"],
      ),
    ).toEqual([1500n, 0n]);
  });
});

describe("readDetails and safeReturn", () => {
  it("checks edited details", () => {
    expect(readDetails({ title: " Lease ", kind: "CONTRACT", expiresOn: "", note: "" })).toEqual({ values: { title: "Lease", kind: "CONTRACT", expiresOn: null, note: "" } });
    expect(readDetails({ title: "", kind: "CONTRACT", expiresOn: "", note: "" })).toHaveProperty("error");
    expect(readDetails({ title: "W-9", kind: "OTHER", expiresOn: "", note: "" })).toHaveProperty("error");
  });
  it("only goes back to paths inside the app", () => {
    expect(safeReturn("/customers/abc?x=1")).toBe("/customers/abc?x=1");
    expect(safeReturn("//evil.example")).toBe("/documents");
    expect(safeReturn("https://evil.example")).toBe("/documents");
    expect(safeReturn("/\\evil")).toBe("/documents");
    expect(safeReturn("")).toBe("/documents");
  });
});

describe("isCardAccount", () => {
  it("counts only credit card liabilities 2100-2199", async () => {
    const { isCardAccount } = await import("@/modules/operations/vendors");
    expect(isCardAccount({ code: "2100", type: "LIABILITY" })).toBe(true);
    expect(isCardAccount({ code: "2199", type: "LIABILITY" })).toBe(true);
    expect(isCardAccount({ code: "1000", type: "ASSET" })).toBe(false);
    expect(isCardAccount({ code: "2000", type: "LIABILITY" })).toBe(false);
  });
});
