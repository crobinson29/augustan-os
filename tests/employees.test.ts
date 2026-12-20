import { describe, expect, it } from "vitest";
import {
  addDays,
  belowMinimum,
  describePayChange,
  employmentStatus,
  parseAmount,
  parsePercentBps,
  rateOn,
  readEmployee,
  readPayChange,
  readPayrollSettings,
  readRehire,
  readTermination,
  stateOptions,
  type EmployeeFormText,
  type EmployeeNow,
} from "@/modules/payroll/employees";
import { payrollRates } from "@/modules/payroll/tax-rates";

const rates = payrollRates[2026];
const MS = { state: "MS" as const, rates };
const today = "2026-12-19";

const form = (over: Partial<EmployeeFormText> = {}): EmployeeFormText => ({
  firstName: "Avery",
  lastName: "Stone",
  locationId: "shop-1",
  jobTitle: "Scooper",
  hourlyRate: "7.25",
  hiredOn: "2026-05-01",
  email: "",
  addressLine1: "",
  addressLine2: "",
  city: "",
  homeState: "",
  postalCode: "",
  filingStatus: "SINGLE",
  w4Form: "",
  w4Allowances: "",
  w4Step2: false,
  w4Step3Credits: "",
  w4Step4aOther: "",
  w4Step4bDeduction: "",
  w4Step4cExtra: "",
  ilLine1: "",
  ilLine2: "",
  stateExtra: "",
  ...over,
});
const opts = { isNew: true, rules: MS, today, shopIds: ["shop-1", "shop-2"] };

const who = (over: Partial<EmployeeNow> = {}): EmployeeNow => ({
  hourlyRate: 725n,
  jobTitle: "Scooper",
  hiredOn: "2026-05-01",
  terminatedOn: null,
  lastChangeOn: "2026-05-01",
  ...over,
});

describe("parseAmount", () => {
  it("reads dollars with or without a sign or /hr", () => {
    expect(parseAmount("7.25")).toBe(725n);
    expect(parseAmount("$9")).toBe(900n);
    expect(parseAmount("$15.25/hr")).toBe(1525n);
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("7.255")).toBeNull();
  });
});

describe("readEmployee", () => {
  it("accepts a new hire at the Mississippi (federal) minimum", () => {
    const r = readEmployee(form(), opts);
    expect("values" in r && r.values.hourlyRate).toBe(725n);
  });

  it("refuses a starting rate below the minimum wage", () => {
    const r = readEmployee(form({ hourlyRate: "7.00" }), opts);
    expect("error" in r && r.error).toMatch(/below Mississippi's minimum wage of \$7.25/);
  });

  it("uses the chosen state's minimum: $7.25 is too low in Illinois", () => {
    const r = readEmployee(form(), { ...opts, rules: { state: "IL", rates } });
    expect("error" in r).toBe(true);
  });

  it("ignores the rate field on an edit (pay only changes by promote / demote)", () => {
    const r = readEmployee(form({ hourlyRate: "" }), { ...opts, isNew: false });
    expect("values" in r && r.values.hourlyRate).toBe(0n);
  });

  it("checks the shop, names, dates and W-4 amounts", () => {
    expect(readEmployee(form({ locationId: "other" }), opts)).toEqual({ error: "Choose the shop they work at." });
    expect(readEmployee(form({ lastName: " " }), opts)).toEqual({ error: "Type the first and last name." });
    expect("error" in readEmployee(form({ hiredOn: "2027-01-05" }), opts)).toBe(true);
    expect("error" in readEmployee(form({ w4Step4cExtra: "-5" }), opts)).toBe(true);
    expect("error" in readEmployee(form({ homeState: "ZZ" }), opts)).toBe(true);
    const ok = readEmployee(form({ w4Step3Credits: "2,000", homeState: "ms", ilLine1: "1" }), opts);
    expect("values" in ok && [ok.values.w4Step3Credits, ok.values.homeState, ok.values.ilLine1]).toEqual([200000n, "MS", 1]);
  });
});

describe("readPayChange (promote / demote by an amount)", () => {
  const base = { amount: "2.00", jobTitle: "", effectiveOn: "2026-12-01", note: "" };

  it("promotes by the typed amount and can change the title", () => {
    const r = readPayChange({ ...base, direction: "promote", jobTitle: "Shift lead" }, who(), { rules: MS, today });
    expect("change" in r && r.change).toMatchObject({ kind: "PROMOTION", oldRate: 725n, newRate: 925n, newTitle: "Shift lead" });
  });

  it("demotes by the typed amount and keeps the title when none is typed", () => {
    const r = readPayChange({ ...base, direction: "demote", amount: "0.50" }, who({ hourlyRate: 925n }), { rules: MS, today });
    expect("change" in r && r.change).toMatchObject({ kind: "DEMOTION", newRate: 875n, newTitle: "Scooper" });
  });

  it("won't demote below the minimum wage", () => {
    const r = readPayChange({ ...base, direction: "demote", amount: "0.01" }, who(), { rules: MS, today });
    expect("error" in r && r.error).toMatch(/can't be lowered/);
  });

  it("refuses zero, future dates, dates before the last change, and terminated staff", () => {
    const go = (t: Partial<typeof base>, w = who()) => readPayChange({ ...base, direction: "promote", ...t }, w, { rules: MS, today });
    expect("error" in go({ amount: "0" })).toBe(true);
    expect("error" in go({ effectiveOn: "2026-12-20" })).toBe(true);
    expect("error" in go({ effectiveOn: "2026-04-30" })).toBe(true);
    expect("error" in go({}, who({ terminatedOn: "2026-11-01" }))).toBe(true);
  });
});

describe("readTermination and readRehire", () => {
  it("terminates with a reason, keeping the rate", () => {
    const r = readTermination({ lastDay: "2026-12-10", reason: "Fired", note: "No-shows" }, who(), today);
    expect("change" in r && r.change).toMatchObject({ kind: "TERMINATION", effectiveOn: "2026-12-10", newRate: 725n, note: "Fired: No-shows" });
  });

  it("allows a last day up to two weeks ahead, not more", () => {
    expect("change" in readTermination({ lastDay: "2027-01-02", reason: "Quit", note: "" }, who(), today)).toBe(true);
    expect("error" in readTermination({ lastDay: "2027-01-03", reason: "Quit", note: "" }, who(), today)).toBe(true);
    expect("error" in readTermination({ lastDay: "2026-12-10", reason: "Bored", note: "" }, who(), today)).toBe(true);
    expect("error" in readTermination({ lastDay: "2026-04-01", reason: "Quit", note: "" }, who(), today)).toBe(true);
  });

  it("rehires after the last day, at the old rate or a new one", () => {
    const gone = who({ terminatedOn: "2026-09-30", lastChangeOn: "2026-09-30" });
    const same = readRehire({ date: "2026-12-01", hourlyRate: "" }, gone, { rules: MS, today });
    expect("change" in same && same.change.newRate).toBe(725n);
    const raise = readRehire({ date: "2026-12-01", hourlyRate: "8" }, gone, { rules: MS, today });
    expect("change" in raise && raise.change.newRate).toBe(800n);
    expect("error" in readRehire({ date: "2026-09-30", hourlyRate: "" }, gone, { rules: MS, today })).toBe(true);
    expect("error" in readRehire({ date: "2026-12-01", hourlyRate: "" }, who(), { rules: MS, today })).toBe(true);
  });
});

describe("rateOn and employmentStatus", () => {
  const history = [
    { kind: "HIRE" as const, effectiveOn: "2026-03-01", newRate: 725n },
    { kind: "PROMOTION" as const, effectiveOn: "2026-06-15", newRate: 925n },
    { kind: "TERMINATION" as const, effectiveOn: "2026-09-30", newRate: 925n },
    { kind: "REHIRE" as const, effectiveOn: "2026-11-01", newRate: 950n },
  ];

  it("gives the rate of the time, nothing while not employed", () => {
    expect(rateOn(history, "2026-02-28")).toBeNull();
    expect(rateOn(history, "2026-06-14")).toBe(725n);
    expect(rateOn(history, "2026-06-15")).toBe(925n);
    expect(rateOn(history, "2026-09-30")).toBe(925n); // last day worked is paid
    expect(rateOn(history, "2026-10-15")).toBeNull();
    expect(rateOn(history, "2026-12-01")).toBe(950n);
  });

  it("knows active, leaving and terminated", () => {
    expect(employmentStatus(null, today)).toBe("active");
    expect(employmentStatus("2026-12-31", today)).toBe("leaving");
    expect(employmentStatus("2026-12-01", today)).toBe("terminated");
  });

  it("describes changes in plain words", () => {
    expect(describePayChange({ kind: "PROMOTION", oldRate: 725n, newRate: 925n, oldTitle: "Scooper", newTitle: "Shift lead" })).toBe(
      "Promoted: $7.25 → $9.25 an hour (Scooper → Shift lead)",
    );
    expect(describePayChange({ kind: "HIRE", oldRate: null, newRate: 1525n, newTitle: "Manager" })).toBe("Hired at $15.25 an hour (Manager)");
  });
});

describe("settings", () => {
  const text = {
    workState: "ms",
    payFrequency: "BIWEEKLY",
    cardTipPayout: "CASH_DEPOSIT",
    stateUnemploymentRate: "1.2",
    stateUnemploymentWageBase: "14000",
    federalEin: "123456789",
    stateWithholdingId: "",
    stateUnemploymentId: "",
  };

  it("reads the state, frequency, tip payout, unemployment and EIN", () => {
    const r = readPayrollSettings(text, rates);
    expect("values" in r && r.values).toMatchObject({
      workState: "MS",
      cardTipPayout: "CASH_DEPOSIT",
      stateUnemploymentRateBps: 120,
      stateUnemploymentWageBase: 1400000n,
      federalEin: "12-3456789",
      stateWithholdingId: null,
    });
  });

  it("reads the federal deposit schedule, monthly when not given", () => {
    const monthly = readPayrollSettings(text, rates);
    expect("values" in monthly && monthly.values.depositSchedule).toBe("MONTHLY");
    const semi = readPayrollSettings({ ...text, depositSchedule: "SEMIWEEKLY" }, rates);
    expect("values" in semi && semi.values.depositSchedule).toBe("SEMIWEEKLY");
    expect("error" in readPayrollSettings({ ...text, depositSchedule: "DAILY" }, rates)).toBe(true);
  });

  it("refuses half an unemployment setting, bad EINs and unknown states", () => {
    expect("error" in readPayrollSettings({ ...text, stateUnemploymentWageBase: "" }, rates)).toBe(true);
    expect("error" in readPayrollSettings({ ...text, federalEin: "12-345" }, rates)).toBe(true);
    expect("error" in readPayrollSettings({ ...text, workState: "XX" }, rates)).toBe(true);
    expect(parsePercentBps("2.75%")).toBe(275);
    expect(parsePercentBps("x")).toBe("bad");
  });

  it("finds staff below a new state's minimum wage", () => {
    const staff = [
      { name: "a", hourlyRate: 725n, terminatedOn: null },
      { name: "b", hourlyRate: 1525n, terminatedOn: null },
      { name: "c", hourlyRate: 725n, terminatedOn: "2026-01-01" },
    ];
    expect(belowMinimum(staff, { state: "IL", rates }, today).map((s) => s.name)).toEqual(["a"]);
    expect(belowMinimum(staff, MS, today)).toEqual([]);
  });

  it("lists 51 states by name and adds days", () => {
    expect(stateOptions(rates)).toHaveLength(51);
    expect(stateOptions(rates)[0].name).toBe("Alabama");
    expect(addDays("2026-12-25", 14)).toBe("2027-01-08");
  });
});

describe("ratesOrLatest", () => {
  it("falls back to the newest year, marked stale", async () => {
    const { ratesOrLatest } = await import("@/modules/payroll/tax-rates");
    expect(ratesOrLatest("2026-06-01")).toMatchObject({ year: 2026, stale: false });
    expect(ratesOrLatest("2099-01-10")).toMatchObject({ year: 2027, stale: true });
  });
});
