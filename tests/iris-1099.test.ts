import { describe, expect, test } from "vitest";
import {
  fieldFor,
  irisRows,
  necDueDate,
  parseUsAddress,
  payerProblems,
  planHeaders,
  readFiling,
  readHeaderRow,
  recipientProblems,
  splitName,
  templateProblems,
  tinType,
  type Payer,
  type Recipient,
} from "@/modules/operations/iris-1099";

describe("parseUsAddress", () => {
  test("several lines", () => {
    expect(parseUsAddress("123 Main St\nSuite 4\nSpringfield, IL 62701")).toEqual({ line1: "123 Main St", line2: "Suite 4", city: "Springfield", state: "IL", zip: "62701" });
    expect(parseUsAddress("9 Elm Rd\r\nSaint Paul, mn 55101-1234")).toEqual({ line1: "9 Elm Rd", line2: "", city: "Saint Paul", state: "MN", zip: "55101-1234" });
    expect(parseUsAddress("9 Elm Rd\nAustin TX 787011234")?.zip).toBe("78701-1234");
  });

  test("one line with commas", () => {
    expect(parseUsAddress("123 Main St, Apt 2, Springfield, IL 62701")).toEqual({ line1: "123 Main St", line2: "Apt 2", city: "Springfield", state: "IL", zip: "62701" });
  });

  test("unreadable", () => {
    expect(parseUsAddress("")).toBeNull();
    expect(parseUsAddress(null)).toBeNull();
    expect(parseUsAddress("123 Main St")).toBeNull();
    expect(parseUsAddress("123 Main St\nToronto, ON M5V 2T6")).toBeNull();
    expect(parseUsAddress("Springfield, IL 62701")).toBeNull();
    expect(parseUsAddress("1 Rue X\nParis, ZZ 75001")).toBeNull();
  });
});

describe("names and TIN types", () => {
  test("split for first/last columns", () => {
    expect(splitName("Jane Q Doe")).toEqual({ first: "Jane", last: "Q Doe" });
    expect(splitName("Cher")).toEqual({ first: "Cher", last: "" });
  });
  test("ITINs start with 9", () => {
    expect(tinType("SSN", "123456789")).toBe("SSN");
    expect(tinType("SSN", "912701234")).toBe("ITIN");
    expect(tinType("EIN", "912345678")).toBe("EIN");
  });
  test("due January 31 or the next business day", () => {
    expect(necDueDate(2026)).toBe("2027-02-01"); // Jan 31, 2027 is a Sunday
    expect(necDueDate(2025)).toBe("2026-02-02"); // Jan 31, 2026 is a Saturday
    expect(necDueDate(2023)).toBe("2024-01-31");
  });
});

describe("matching template headers", () => {
  test.each([
    ["Payer TIN Type*", "payerTinType"],
    ["Payer TIN*", "payerTin"],
    ["Payer's Name Line 1*", "payerName"],
    ["Payer Name Line 2", "payerName2"],
    ["Payer Address Line 1*", "payerAddress1"],
    ["Payer Address Line 2", "payerAddress2"],
    ["Payer City/Town*", "payerCity"],
    ["Payer State*", "payerState"],
    ["Payer ZIP Code*", "payerZip"],
    ["Payer Country", "payerCountry"],
    ["Payer Phone", "payerPhone"],
    ["Recipient TIN Type*", "recipientTinType"],
    ["Recipient's TIN*", "recipientTin"],
    ["Recipient First Name", "recipientFirstName"],
    ["Recipient Middle Name", "recipientMiddleName"],
    ["Recipient Last Name", "recipientLastName"],
    ["Recipient Suffix", "recipientSuffix"],
    ["Recipient Business Name", "recipientBusinessName"],
    ["Recipient Name", "recipientName"],
    ["Recipient Address Line 1*", "recipientAddress1"],
    ["Recipient City*", "recipientCity"],
    ["Recipient State*", "recipientState"],
    ["Recipient ZIP*", "recipientZip"],
    ["Recipient Email Address", "recipientEmail"],
    ["Account Number", "accountNumber"],
    ["Tax Year*", "taxYear"],
    ["Form Type", "formType"],
    ["Box 1 - Nonemployee Compensation*", "box1"],
    ["Nonemployee compensation", "box1"],
    ["Box 2 - Payer made direct sales totaling $5,000 or more (Y/N)", "box2"],
    ["Box 4 - Federal Income Tax Withheld", "box4"],
    ["2nd TIN Notice (Y/N)", "secondTin"],
    ["FATCA Filing Requirement", "fatca"],
  ])("%s → %s", (header, field) => {
    expect(fieldFor(header)).toBe(field);
  });

  test.each(["Box 5 - State Tax Withheld", "Box 6 - State/Payer's State No.", "Payer's State No.", "Box 7 - State Income", "Box 3 - Excess Golden Parachute Payments", "City", "Corrected", "Recipient Foreign Province", "Something else", ""])(
    "%s → left blank",
    (header) => {
      expect(fieldFor(header)).toBeNull();
    },
  );

  test("header rows pasted with tabs or as CSV", () => {
    expect(readHeaderRow("Payer TIN*\tRecipient TIN*\tBox 1\n1,2,3")).toEqual(["Payer TIN*", "Recipient TIN*", "Box 1"]);
    expect(readHeaderRow('\uFEFF"Payer Name, Line 1*",Recipient TIN*,"Box ""1"""\r\n')).toEqual(["Payer Name, Line 1*", "Recipient TIN*", 'Box "1"']);
    expect(readHeaderRow("\n\n")).toEqual([]);
  });

  test("a field is used once; required blanks are warned about", () => {
    const plan = planHeaders(["Recipient TIN*", "Recipient TIN (again)", "Box 1*", "Recipient Name*", "Box 6 - State No.*"]);
    expect(plan.map((p) => p.field)).toEqual(["recipientTin", null, "box1", "recipientName", null]);
    expect(templateProblems(plan)).toEqual([{ level: "warn", text: '"Box 6 - State No.*" is required in the template but Augustan leaves it blank: fill it in before uploading.' }]);
    expect(templateProblems(planHeaders(["Payer TIN", "Payer Name", "Something"])).filter((p) => p.level === "block")).toHaveLength(3);
    expect(templateProblems([])[0].level).toBe("block");
  });
});

const payer: Payer = { name: "Demo Creamery LLC", ein: "123456789", address: "100 Demo Street\nSpringfield, IL 62701", phone: null };
const person: Recipient = { contactId: "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", name: "Jane Doe", amount: 250000n, taxIdKind: "SSN", taxId: "123456789", address: "5 Oak Ave\nPeoria, IL 61602", email: "jane@example.test", w9OnFile: true };
const company: Recipient = { contactId: "0190a1b2-c3d4-7e5f-8a9b-ffffffffffff", name: "Acme Repairs, Inc.", amount: 300001n, taxIdKind: "EIN", taxId: "987654321", address: "1 Plant Rd, Suite 9, Joliet, IL 60431", email: null, w9OnFile: true };

describe("readiness", () => {
  test("payer", () => {
    expect(payerProblems(payer)).toEqual([]);
    expect(payerProblems({ ...payer, ein: null, address: "Somewhere" }).map((p) => p.level)).toEqual(["block", "block"]);
  });

  test("recipients", () => {
    expect(recipientProblems(person)).toEqual([]);
    const bad = recipientProblems({ ...person, taxId: null, address: null, w9OnFile: false, name: "Cher" });
    expect(bad.filter((p) => p.level === "block")).toHaveLength(2);
    expect(bad.filter((p) => p.level === "warn")).toHaveLength(2);
  });
});

describe("the upload file", () => {
  const headers = [
    "Tax Year*",
    "Payer TIN Type*",
    "Payer TIN*",
    "Payer Name Line 1*",
    "Payer Address Line 1*",
    "Payer City*",
    "Payer State*",
    "Payer ZIP*",
    "Recipient TIN Type*",
    "Recipient TIN*",
    "Recipient First Name",
    "Recipient Last Name",
    "Recipient Business Name",
    "Recipient Address Line 1*",
    "Recipient Address Line 2",
    "Recipient City*",
    "Recipient State*",
    "Recipient ZIP*",
    "Account Number",
    "Box 1 - Nonemployee Compensation*",
    "Box 2 - Direct Sales (Y/N)",
    "Box 4 - Federal Income Tax Withheld",
    "Box 6 - State No.",
  ];

  test("the template's headers as pasted, one row per ready vendor", () => {
    const rows = irisRows(planHeaders(headers), payer, [person, company, { ...person, contactId: "x", taxId: null }], { year: 2026, dashes: false });
    expect(rows[0]).toEqual(headers);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual([
      "2026", "EIN", "123456789", "Demo Creamery LLC", "100 Demo Street", "Springfield", "IL", "62701",
      "SSN", "123456789", "Jane", "Doe", "", "5 Oak Ave", "", "Peoria", "IL", "61602", "0C1D2E3F4A5B", "2500.00", "N", "", "",
    ]);
    expect(rows[2].slice(8, 18)).toEqual(["EIN", "987654321", "", "", "Acme Repairs, Inc.", "1 Plant Rd", "Suite 9", "Joliet", "IL", "60431"]);
    expect(rows[2][19]).toBe("3000.01");
  });

  test("tax IDs with dashes when asked", () => {
    const rows = irisRows(planHeaders(["Payer TIN", "Recipient TIN", "Recipient Name", "Box 1"]), payer, [person, company], { year: 2026, dashes: true });
    expect(rows[1]).toEqual(["12-3456789", "123-45-6789", "Jane Doe", "2500.00"]);
    expect(rows[2]).toEqual(["12-3456789", "98-7654321", "Acme Repairs, Inc.", "3000.01"]);
  });
});

describe("recording a filing", () => {
  test("date after the year, not in the future; receipt ID", () => {
    expect(readFiling({ filedOn: "2027-01-20", receiptId: "2027-0123ABC", note: " x " }, 2026, "2027-01-25")).toEqual({ filedOn: "2027-01-20", receiptId: "2027-0123ABC", note: "x" });
    expect(readFiling({ filedOn: "2027-01-26", receiptId: "R1234", note: "" }, 2026, "2027-01-25")).toHaveProperty("error");
    expect(readFiling({ filedOn: "2026-12-20", receiptId: "R1234", note: "" }, 2026, "2027-01-25")).toHaveProperty("error");
    expect(readFiling({ filedOn: "2027-01-20", receiptId: "no spaces!", note: "" }, 2026, "2027-01-25")).toHaveProperty("error");
    expect(readFiling({ filedOn: "", receiptId: "R1234", note: "" }, 2026, "2027-01-25")).toHaveProperty("error");
  });
});
