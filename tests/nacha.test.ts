import { describe, expect, it } from "vitest";
import {
  abaValid,
  alpha,
  bankingDaysAfter,
  buildAchFile,
  confirmsEnable,
  depositPlan,
  whyNoLiveFile,
  effectiveDateFor,
  fileIdModifier,
  isBankingDay,
  num,
  readAchCompany,
  readBankAccount,
  readSplit,
  splitNet,
  TEST_ACCOUNT,
  type AchFileInput,
} from "@/modules/payroll/nacha";

// Made-up routing numbers that pass the ABA check digit (not real banks' business).
const R1 = "011000015";
const R2 = "021000021";
const R3 = "123456780";

describe("abaValid", () => {
  it("checks the routing number's check digit", () => {
    expect(abaValid(R1)).toBe(true);
    expect(abaValid(R2)).toBe(true);
    expect(abaValid(R3)).toBe(true);
    expect(abaValid("123456789")).toBe(false);
    expect(abaValid("02100002")).toBe(false);
    expect(abaValid("000000000")).toBe(false);
    expect(abaValid("02100002x")).toBe(false);
  });
});

describe("bank details", () => {
  it("reads routing, account and type", () => {
    expect(readBankAccount({ routing: "0210-0002 1", account: " 1234 5678 ", type: "CHECKING" })).toEqual({ routing: R2, account: "12345678", type: "CHECKING" });
    expect(readBankAccount({ routing: "123456789", account: "12345678", type: "CHECKING" })).toHaveProperty("error");
    expect(readBankAccount({ routing: R2, account: "123", type: "CHECKING" })).toHaveProperty("error");
    expect(readBankAccount({ routing: R2, account: "000000", type: "SAVINGS" })).toHaveProperty("error");
    expect(readBankAccount({ routing: R2, account: "123456", type: "MONEY" })).toHaveProperty("error");
  });
  it("reads a split for the second account", () => {
    expect(readSplit("FIXED", "$100.50")).toEqual({ kind: "FIXED", cents: 10050n });
    expect(readSplit("PERCENT", "25%")).toEqual({ kind: "PERCENT", bp: 2500 });
    expect(readSplit("PERCENT", "100")).toHaveProperty("error");
    expect(readSplit("FIXED", "0")).toHaveProperty("error");
  });
  it("shares net pay: the second account's part, the first gets the rest", () => {
    expect(splitNet(100_000n, null)).toEqual({ first: 100_000n, second: 0n });
    expect(splitNet(100_000n, { kind: "FIXED", cents: 25_000n })).toEqual({ first: 75_000n, second: 25_000n });
    expect(splitNet(10_000n, { kind: "FIXED", cents: 25_000n })).toEqual({ first: 0n, second: 10_000n });
    // 33.33% of $1,000.01 = $333.303… → $333.30 (down); the first gets $666.71.
    expect(splitNet(100_001n, { kind: "PERCENT", bp: 3333 })).toEqual({ first: 66_671n, second: 33_330n });
    expect(splitNet(0n, { kind: "FIXED", cents: 100n })).toEqual({ first: 0n, second: 0n });
  });
});

describe("banking days", () => {
  it("skips weekends and Federal Reserve holidays", () => {
    expect(isBankingDay("2026-12-25")).toBe(false); // Christmas, Friday
    expect(isBankingDay("2026-12-26")).toBe(false); // Saturday
    expect(isBankingDay("2026-04-16")).toBe(true); // DC Emancipation Day: banks are open
  });
  it("puts the effective date 2 banking days out", () => {
    expect(effectiveDateFor("2026-12-22")).toBe("2026-12-24"); // Tue → Thu
    expect(effectiveDateFor("2026-12-23")).toBe("2026-12-28"); // Wed → (Thu 24, Fri 25 holiday, weekend) Mon 28
    expect(bankingDaysAfter("2027-11-24", 2)).toBe("2027-11-29"); // Thanksgiving Thu 25
  });
  it("moves Sunday holidays to Monday but not Saturday ones to Friday", () => {
    expect(isBankingDay("2027-07-05")).toBe(false); // July 4, 2027 is a Sunday
    expect(isBankingDay("2026-07-03")).toBe(true); // July 4, 2026 is a Saturday: Friday stays open
  });
});

describe("company details", () => {
  const ok = { companyName: "Sunny Scoops", companyId: "1123456789", originRouting: R1, immediateDestination: R1, destinationName: "First Test Bank", immediateOrigin: "1123456789", originName: "" };
  it("reads and upper-cases them", () => {
    expect(readAchCompany(ok)).toEqual({ companyName: "SUNNY SCOOPS", companyId: "1123456789", originRouting: R1, immediateDestination: R1, destinationName: "FIRST TEST BANK", immediateOrigin: "1123456789", originName: "SUNNY SCOOPS" });
  });
  it("refuses wrong lengths and routing numbers", () => {
    expect(readAchCompany({ ...ok, companyName: "A name far too long here" })).toHaveProperty("error");
    expect(readAchCompany({ ...ok, companyId: "12345" })).toHaveProperty("error");
    expect(readAchCompany({ ...ok, originRouting: "123456789" })).toHaveProperty("error");
  });
});

describe("NACHA file", () => {
  const company = readAchCompany({ companyName: "Sunny Scoops", companyId: "1123456789", originRouting: R1, immediateDestination: R1, destinationName: "First Test Bank", immediateOrigin: "1123456789", originName: "Sunny Scoops LLC" });
  if ("error" in company) throw new Error(company.error);
  const input = (live: boolean): AchFileInput => ({
    live,
    company,
    createdDate: "2026-12-22",
    createdTime: "0930",
    fileIdModifier: "A",
    effectiveDate: "2026-12-24",
    payDate: "2026-12-24",
    entries: [
      { name: "Ana López", id: "EMP0001", account: { routing: R2, account: "123456789", type: "CHECKING" }, cents: 85_012n },
      { name: "Ben Ito", id: "EMP0002", account: { routing: R3, account: "55555555", type: "SAVINGS" }, cents: 50_000n },
      { name: "Ben Ito", id: "EMP0002", account: { routing: R1, account: "9876", type: "CHECKING" }, cents: 12_345n },
    ],
  });

  it("formats fields", () => {
    expect(alpha("ana lópez", 12)).toBe("ANA LOPEZ   ");
    expect(alpha("x".repeat(30), 5)).toBe("XXXXX");
    expect(num(42, 5)).toBe("00042");
    expect(() => num(123456, 5)).toThrow();
    expect(() => num(-1, 5)).toThrow();
  });

  it("makes 94-character lines in blocks of 10 with the right records", () => {
    const f = buildAchFile(input(true));
    expect(f.lines.every((l) => l.length === 94)).toBe(true);
    expect(f.lines.length % 10).toBe(0);
    expect(f.lines.map((l) => l[0]).join("")).toBe("1566689999");
    expect(f.text.endsWith("\r\n")).toBe(true);
    expect(f.filename).toBe("payroll-2026-12-24-A.ach");
  });

  it("puts the right values in the header and entries", () => {
    const [h, b, e1, e2] = buildAchFile(input(true)).lines;
    expect(h.slice(0, 3)).toBe("101");
    expect(h.slice(3, 13)).toBe(` ${R1}`);
    expect(h.slice(13, 23)).toBe("1123456789");
    expect(h.slice(23, 33)).toBe("2612220930");
    expect(h.slice(33, 40)).toBe("A094101");
    expect(h.slice(40, 63)).toBe("FIRST TEST BANK".padEnd(23));
    expect(b.slice(0, 4)).toBe("5220");
    expect(b.slice(4, 20)).toBe("SUNNY SCOOPS    ");
    expect(b.slice(40, 50)).toBe("1123456789");
    expect(b.slice(50, 53)).toBe("PPD");
    expect(b.slice(53, 63)).toBe("PAYROLL   ");
    expect(b.slice(69, 75)).toBe("261224");
    expect(b.slice(78, 79)).toBe("1");
    expect(b.slice(79, 87)).toBe(R1.slice(0, 8));
    expect(e1.slice(0, 3)).toBe("622");
    expect(e1.slice(3, 12)).toBe(R2);
    expect(e1.slice(12, 29)).toBe("123456789".padEnd(17));
    expect(e1.slice(29, 39)).toBe("0000085012");
    expect(e1.slice(54, 76)).toBe("ANA LOPEZ".padEnd(22));
    expect(e1.slice(79, 94)).toBe(R1.slice(0, 8) + "0000001");
    expect(e2.slice(1, 3)).toBe("32"); // savings
  });

  it("adds up the batch and file control totals and entry hash", () => {
    const f = buildAchFile(input(true));
    const batch = f.lines[5];
    const file = f.lines[6];
    const hash = (BigInt(R2.slice(0, 8)) + BigInt(R3.slice(0, 8)) + BigInt(R1.slice(0, 8))) % 10_000_000_000n;
    expect(f.totalCents).toBe(147_357n);
    expect(f.entryHash).toBe(String(hash).padStart(10, "0"));
    expect(batch.slice(0, 4)).toBe("8220");
    expect(batch.slice(4, 10)).toBe("000003");
    expect(batch.slice(10, 20)).toBe(f.entryHash);
    expect(batch.slice(20, 32)).toBe("000000000000");
    expect(batch.slice(32, 44)).toBe("000000147357");
    expect(batch.slice(44, 54)).toBe("1123456789");
    expect(file.slice(0, 1)).toBe("9");
    expect(file.slice(1, 7)).toBe("000001"); // batches
    expect(file.slice(7, 13)).toBe("000001"); // blocks of 10 lines
    expect(file.slice(13, 21)).toBe("00000003");
    expect(file.slice(21, 31)).toBe(f.entryHash);
    expect(file.slice(43, 55)).toBe("000000147357");
  });

  it("counts blocks when there are more than 10 lines", () => {
    const many = { ...input(true), entries: Array.from({ length: 12 }, (_, i) => ({ name: `P ${i}`, id: `E${i}`, account: { routing: R2, account: "12345678", type: "CHECKING" as const }, cents: 100n })) };
    const f = buildAchFile(many);
    expect(f.lines.length).toBe(20);
    expect(f.lines[15].slice(7, 13)).toBe("000002");
  });

  it("never puts a real account number in a test file", () => {
    const f = buildAchFile(input(false));
    for (const l of f.lines.filter((x) => x[0] === "6")) expect(l.slice(12, 29)).toBe(TEST_ACCOUNT);
    const entries = f.lines.filter((x) => x[0] === "6").join("");
    expect(entries).not.toContain("123456789");
    expect(entries).not.toContain("55555555");
    expect(entries).not.toContain("9876");
    expect(f.filename.startsWith("TEST-DO-NOT-UPLOAD-")).toBe(true);
    expect(f.lines[0].slice(86, 94)).toBe("TESTFILE");
    expect(f.lines[1].slice(53, 63)).toBe("TEST ONLY ");
    // Same totals as the real one, so the preview matches.
    expect(f.totalCents).toBe(buildAchFile(input(true)).totalCents);
  });

  it("refuses empty files, $0 deposits and bad routing numbers", () => {
    expect(() => buildAchFile({ ...input(true), entries: [] })).toThrow();
    expect(() => buildAchFile({ ...input(true), entries: [{ ...input(true).entries[0], cents: 0n }] })).toThrow();
    expect(() => buildAchFile({ ...input(true), entries: [{ ...input(true).entries[0], account: { routing: "123456789", account: "1234", type: "CHECKING" } }] })).toThrow();
  });

  it("makes prenote files: $0 entries with codes 23 and 33", async () => {
    const { prenoteStatus } = await import("@/modules/payroll/nacha");
    const base = input(true);
    const file = buildAchFile({ ...base, prenote: true, entries: base.entries.map((e) => ({ ...e, cents: 0n })) });
    const entries = file.lines.filter((l) => l[0] === "6");
    expect(entries.map((l) => l.slice(1, 3))).toEqual(["23", "33", "23"]);
    expect(entries.every((l) => l.slice(29, 39) === "0000000000")).toBe(true);
    expect(file.lines[1].slice(53, 63)).toBe("PRENOTE   ");
    expect(file.totalCents).toBe(0n);
    expect(file.filename).toBe("prenote-2026-12-22-A.ach");
    expect(() => buildAchFile({ ...base, prenote: true })).toThrow("Prenotes are always $0.");
    expect(prenoteStatus(null, "2026-12-22")).toEqual({ kind: "none" });
    expect(prenoteStatus("2026-12-22", "2026-12-23")).toEqual({ kind: "waiting", clearOn: "2026-12-28" }); // skips Christmas and the weekend
    expect(prenoteStatus("2026-12-22", "2026-12-28")).toEqual({ kind: "clear" });
  });

  it("gives each same-day file its own modifier, and ENABLE confirms", () => {
    expect(fileIdModifier(0)).toBe("A");
    expect(fileIdModifier(25)).toBe("Z");
    expect(fileIdModifier(26)).toBe("0");
    expect(() => fileIdModifier(36)).toThrow();
    expect(confirmsEnable(" enable ")).toBe(true);
    expect(confirmsEnable("yes")).toBe(false);
  });
});

describe("planning deposits and the safety switch", () => {
  const acct = (routing: string, account: string) => ({ routing, account, type: "CHECKING" as const });
  const accounts = new Map([
    ["e1", [{ slot: 1, account: acct(R1, "1111"), last4: "1111", split: null }]],
    ["e2", [
      { slot: 1, account: acct(R2, "2222"), last4: "2222", split: null },
      { slot: 2, account: acct(R3, "3333"), last4: "3333", split: { kind: "FIXED" as const, cents: 5_000n } },
    ]],
  ]);

  it("splits paychecks into deposits and lists paper checks", () => {
    const plan = depositPlan(
      [
        { lineId: "l1", employeeId: "e1", name: "A", netPay: 40_000n },
        { lineId: "l2", employeeId: "e2", name: "B", netPay: 30_000n },
        { lineId: "l3", employeeId: "e3", name: "C", netPay: 20_000n },
        { lineId: "l4", employeeId: "e1", name: "A", netPay: 0n },
      ],
      accounts,
    );
    expect(plan.deposits.map((d) => [d.lineId, d.slot, d.cents])).toEqual([["l1", 1, 40_000n], ["l2", 1, 25_000n], ["l2", 2, 5_000n]]);
    expect(plan.paperChecks.map((p) => p.lineId)).toEqual(["l3"]);
    expect(plan.total).toBe(70_000n);
  });

  it("leaves out a $0 part when the second account takes everything", () => {
    const plan = depositPlan([{ lineId: "l2", employeeId: "e2", name: "B", netPay: 4_000n }], accounts);
    expect(plan.deposits.map((d) => [d.slot, d.cents])).toEqual([[2, 4_000n]]);
  });

  it("never allows a real file while the switch is off", () => {
    const ready = { switchOn: true, isOwner: true, runStatus: "APPROVED", achReady: true, lockedAlready: false, reissueReason: null };
    expect(whyNoLiveFile(ready)).toBeNull();
    // Off refuses even when everything else is right, re-issues included.
    expect(whyNoLiveFile({ ...ready, switchOn: false })).toMatch(/trial mode/);
    expect(whyNoLiveFile({ ...ready, switchOn: false, lockedAlready: true, reissueReason: "returned" })).toMatch(/trial mode/);
    expect(whyNoLiveFile({ ...ready, isOwner: false })).toMatch(/owner/);
    expect(whyNoLiveFile({ ...ready, runStatus: "DRAFT" })).toMatch(/approved/);
    expect(whyNoLiveFile({ ...ready, achReady: false })).toMatch(/ACH/);
    expect(whyNoLiveFile({ ...ready, lockedAlready: true })).toMatch(/say why/);
    expect(whyNoLiveFile({ ...ready, lockedAlready: true, reissueReason: "Bank returned Ana's deposit" })).toBeNull();
  });
});
