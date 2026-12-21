/**
 * The tax export as CSV files for the payroll service or accountant: pure, no database.
 * Amounts are plain dollars ("1234.56") so a spreadsheet adds them up.
 */
import { toCsv } from "@/lib/csv";
import { formatTaxId } from "@/lib/tax-ids";
import {
  dollars,
  w3,
  type FederalDeposit,
  type Form940,
  type Form941,
  type FormLine,
  type StateQuarter,
  type W2,
} from "./tax-export";

export type TaxPerson = {
  id: string;
  firstName: string;
  lastName: string;
  shop: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  homeState: string;
  postalCode: string;
};

export type Employer = { name: string; ein: string | null; address: string | null; stateIds: { withholding: string | null; unemployment: string | null } };

export const TAX_FILES = ["deposits", "941", "940", "state", "w2"] as const;
export type TaxFile = (typeof TAX_FILES)[number];

const amount = (a: bigint | number) => (typeof a === "number" ? String(a) : dollars(a));
const nameOf = (p: TaxPerson | undefined) => (p ? `${p.lastName}, ${p.firstName}` : "Unknown");
const header = (title: string, employer: Employer) => [
  [title],
  ["Employer", employer.name],
  ["EIN", employer.ein ?? "Not set: add it in Payroll settings"],
  [],
];
const formRows = (lines: readonly FormLine[]) => lines.map((l) => [l.line, l.label, amount(l.amount)]);

export function depositsCsv(year: number, quarter: number, deposits: readonly FederalDeposit[], employer: Employer): string {
  return toCsv([
    ...header(`Federal tax deposits, Q${quarter} ${year} (Form 941 taxes)`, employer),
    ["Due", "Paydays", "Federal income tax", "Social Security (both halves)", "Medicare (both halves)", "Total to deposit", "Note"],
    ...deposits.map((d) => [
      d.due,
      d.payDates.join(" "),
      dollars(d.federalIncomeTax),
      dollars(d.socialSecurity),
      dollars(d.medicare),
      dollars(d.total),
      d.nextDay ? "$100,000 or more from one payday: due the next business day" : "",
    ]),
  ]);
}

export function form941Csv(f: Form941, employer: Employer, schedule: "MONTHLY" | "SEMIWEEKLY"): string {
  return toCsv([
    ...header(`Form 941, Q${f.quarter} ${f.year} (due ${f.due})`, employer),
    ["Line", "Description", "Amount"],
    ...formRows(f.lines),
    [],
    ["16", schedule === "MONTHLY" ? "Monthly tax liability" : "Semiweekly depositor: see Schedule B below"],
    ...f.months.map((m) => ["", m.month, dollars(m.amount)]),
    ["", "Total", dollars(f.months.reduce((s, m) => s + m.amount, 0n))],
    ...(schedule === "SEMIWEEKLY"
      ? [[], ["Schedule B", "Tax liability by payday"], ...f.days.map((d) => ["", d.date, dollars(d.amount)])]
      : []),
    [],
    ...f.notes.map((n) => ["Note", n]),
  ]);
}

export function form940Csv(f: Form940, employer: Employer): string {
  return toCsv([
    ...header(`Form 940, ${f.year} (due ${f.due})`, employer),
    ["Line", "Description", "Amount"],
    ...formRows(f.lines),
    [],
    ["16", "FUTA tax by quarter", "Amount", "Deposit due"],
    ...f.quarters.map((q) => ["", `Q${q.quarter}`, dollars(q.amount), q.depositDue ?? "None (carried to the next quarter or paid with the 940)"]),
    [],
    ...f.notes.map((n) => ["Note", n]),
  ]);
}

export function stateCsv(year: number, quarter: number, states: readonly StateQuarter[], people: Map<string, TaxPerson>, employer: Employer): string {
  const rows: (string | number)[][] = [
    [`State withholding and unemployment, Q${quarter} ${year}`],
    ["Employer", employer.name],
    ["State withholding account", employer.stateIds.withholding ?? "Not set"],
    ["State unemployment account", employer.stateIds.unemployment ?? "Not set"],
    [],
  ];
  for (const s of states) {
    rows.push([s.state, "Income tax withheld", dollars(s.withheld)]);
    for (const m of s.months) rows.push(["", m.month, dollars(m.amount)]);
    rows.push([s.state, "Unemployment: total wages", dollars(s.wages)]);
    rows.push([s.state, "Unemployment: taxable wages", s.taxableUnemploymentWages === null ? "Set the wage base in Payroll settings" : dollars(s.taxableUnemploymentWages)]);
    rows.push([s.state, "Unemployment tax", dollars(s.unemploymentTax)]);
    rows.push([]);
    rows.push(["Employee", "Shop", "Wages", "Taxable unemployment wages", "Income tax withheld", "Unemployment tax"]);
    const list = [...s.people].sort((a, b) => nameOf(people.get(a.employeeId)).localeCompare(nameOf(people.get(b.employeeId))));
    for (const p of list) {
      const who = people.get(p.employeeId);
      rows.push([nameOf(who), who?.shop ?? "", dollars(p.wages), p.taxableWages === null ? "" : dollars(p.taxableWages), dollars(p.withheld), dollars(p.unemploymentTax)]);
    }
    rows.push([]);
  }
  return toCsv(rows);
}

/** `ssns`: employee id → 9 digits, from the encrypted store (only this file shows them in full). */
export function w2Csv(
  year: number,
  forms: readonly W2[],
  people: Map<string, TaxPerson>,
  employer: Employer,
  ssns: ReadonlyMap<string, string> = new Map(),
): string {
  const sorted = [...forms].sort((a, b) => nameOf(people.get(a.employeeId)).localeCompare(nameOf(people.get(b.employeeId))));
  const t = w3(forms);
  const missing = forms.filter((f) => !ssns.has(f.employeeId)).length;
  return toCsv([
    ...header(`W-2 data, ${year}`, employer),
    ["Employer address", (employer.address ?? "Not set").replace(/\n/g, ", ")],
    [
      missing === 0
        ? "This file holds Social Security numbers: keep it private and delete it after filing."
        : `${missing} of ${forms.length} employees have no Social Security number in Augustan: add them on their employee pages before filing.`,
    ],
    [],
    [
      "Employee",
      "Social Security number",
      "Address",
      "Box 1 Wages, tips, other",
      "Box 2 Federal tax",
      "Box 3 SS wages",
      "Box 4 SS tax",
      "Box 5 Medicare wages and tips",
      "Box 6 Medicare tax",
      "Box 7 SS tips",
      "Box 12 A",
      "Box 12 B",
      "Box 15 State",
      "Box 16 State wages",
      "Box 17 State tax",
    ],
    ...sorted.flatMap((f) => {
      const p = people.get(f.employeeId);
      const address = p ? [p.addressLine1, p.addressLine2, [p.city, p.homeState, p.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
      return f.states.map((s, i) =>
        i === 0
          ? [nameOf(p), ssns.has(f.employeeId) ? formatTaxId("SSN", ssns.get(f.employeeId)!) : "Missing", address, dollars(f.box1), dollars(f.box2), dollars(f.box3), dollars(f.box4), dollars(f.box5), dollars(f.box6), dollars(f.box7), dollars(f.box12A), dollars(f.box12B), s.state, dollars(s.wages), dollars(s.tax)]
          : ["", "", "", "", "", "", "", "", "", "", "", "", s.state, dollars(s.wages), dollars(s.tax)],
      );
    }),
    [],
    [`W-3 totals (${t.count} forms)`, "", "", dollars(t.box1), dollars(t.box2), dollars(t.box3), dollars(t.box4), dollars(t.box5), dollars(t.box6), dollars(t.box7), dollars(t.box12A), dollars(t.box12B), "", dollars(t.stateWages), dollars(t.stateTax)],
  ]);
}
