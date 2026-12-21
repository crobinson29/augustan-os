/**
 * Pay stubs: what each paycheck was for, this period and so far this year, as a PDF (one
 * page per person). Pure functions, tested in tests/pay-stub.test.ts. Uses our own PDF
 * writer (src/lib/pdf.ts). No Social Security numbers are stored, so none are printed.
 */
import { formatMoney, money } from "@/lib/money";
import { fitText, PAGE_WIDTH, PdfDocument } from "@/lib/pdf";
import { hoursText } from "./pay-runs";

/** The amounts a stub shows, for one paycheck or added up for the year. Cents; hours in hundredths. */
export type StubAmounts = {
  regularHours: number;
  overtimeHours: number;
  regularPay: bigint;
  overtimePay: bigint;
  cardTips: bigint;
  cashTips: bigint;
  grossPay: bigint;
  federalIncomeTax: bigint;
  socialSecurity: bigint;
  medicare: bigint;
  stateIncomeTax: bigint;
  netPay: bigint;
};

export const zeroAmounts = (): StubAmounts => ({
  regularHours: 0,
  overtimeHours: 0,
  regularPay: 0n,
  overtimePay: 0n,
  cardTips: 0n,
  cashTips: 0n,
  grossPay: 0n,
  federalIncomeTax: 0n,
  socialSecurity: 0n,
  medicare: 0n,
  stateIncomeTax: 0n,
  netPay: 0n,
});

/** Adds paychecks up (e.g. every approved check this year before this one, plus this one). */
export function addAmounts(...items: readonly StubAmounts[]): StubAmounts {
  const total = zeroAmounts();
  for (const a of items) {
    total.regularHours += a.regularHours;
    total.overtimeHours += a.overtimeHours;
    for (const k of ["regularPay", "overtimePay", "cardTips", "cashTips", "grossPay", "federalIncomeTax", "socialSecurity", "medicare", "stateIncomeTax", "netPay"] as const) {
      total[k] += a[k];
    }
  }
  return total;
}

export type StubRow = { label: string; hours: string; rate: string; current: bigint; ytd: bigint };

const usd = (c: bigint) => formatMoney(money(c, "USD"));
/** Cents per hour × 1.5, as text ("$22.875" is shown to the tenth of a cent when needed). */
function overtimeRate(rate: bigint): string {
  const tenths = rate * 15n; // tenths of a cent
  return tenths % 10n === 0n ? usd(tenths / 10n) : `$${tenths / 1000n}.${String(tenths % 1000n).padStart(3, "0")}`;
}

/**
 * The stub's rows: earnings, then taxes withheld. A row with nothing this period and nothing
 * this year (e.g. overtime for someone who never worked any) is left out.
 */
export function stubRows(rate: bigint, current: StubAmounts, ytd: StubAmounts, stateName: string): { earnings: StubRow[]; taxes: StubRow[] } {
  const keep = (r: StubRow) => r.current !== 0n || r.ytd !== 0n;
  const earnings: StubRow[] = [
    { label: "Regular pay", hours: hoursText(current.regularHours) || "0", rate: usd(rate), current: current.regularPay, ytd: ytd.regularPay },
    { label: "Overtime (×1.5)", hours: hoursText(current.overtimeHours) || "0", rate: overtimeRate(rate), current: current.overtimePay, ytd: ytd.overtimePay },
    { label: "Card tips", hours: "", rate: "", current: current.cardTips, ytd: ytd.cardTips },
    { label: "Cash tips (reported)", hours: "", rate: "", current: current.cashTips, ytd: ytd.cashTips },
  ].filter(keep);
  const taxes: StubRow[] = [
    { label: "Federal income tax", hours: "", rate: "", current: current.federalIncomeTax, ytd: ytd.federalIncomeTax },
    { label: "Social Security", hours: "", rate: "", current: current.socialSecurity, ytd: ytd.socialSecurity },
    { label: "Medicare", hours: "", rate: "", current: current.medicare, ytd: ytd.medicare },
    { label: `${stateName} income tax`, hours: "", rate: "", current: current.stateIncomeTax, ytd: ytd.stateIncomeTax },
  ].filter(keep);
  return { earnings, taxes };
}

/** Plain-language notes at the bottom of a stub. */
export function stubNotes(s: { cardTipsFromCash: bigint; cashTips: bigint; stateTaxIsEstimate: boolean; status: string }): string[] {
  const notes: string[] = [];
  if (s.cardTipsFromCash > 0n) {
    notes.push(`Your card tips of ${usd(s.cardTipsFromCash)} were paid to you from the shop's cash. They are taxed here but not paid again in this check.`);
  }
  if (s.cashTips > 0n) notes.push("Cash tips you reported are taxed here but not paid in this check: you already have them.");
  if (s.stateTaxIsEstimate) notes.push("State income tax is worked out from the state's tax brackets.");
  if (s.status === "DRAFT") notes.push("This is a preview of a pay run that hasn't been approved. Amounts may still change.");
  if (s.status === "VOID") notes.push("This pay run was voided. This stub is not valid.");
  return notes;
}

export type PayStubData = {
  status: "DRAFT" | "APPROVED" | "VOID";
  company: string;
  employerAddress: string | null;
  federalEin: string | null;
  shop: string;
  /** ssnLast4: printed as XXX-XX-1234 (stubs never carry the full number). */
  employee: { name: string; jobTitle: string; addressLines: string[]; ssnLast4?: string | null };
  periodStart: string;
  periodEnd: string;
  payDate: string;
  hourlyRate: bigint;
  stateName: string;
  stateTaxIsEstimate: boolean;
  current: StubAmounts;
  ytd: StubAmounts;
  cardTipsFromCash: bigint;
  employer: { socialSecurity: bigint; medicare: bigint; futa: bigint; stateUnemployment: bigint };
};

const LEFT = 54;
const RIGHT = PAGE_WIDTH - 54;
const COL_HOURS = 300;
const COL_RATE = 370;
const COL_CURRENT = 460;
const longDate = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function drawStub(pdf: PdfDocument, s: PayStubData) {
  // Header: employer on the left, "Earnings statement" and the pay date on the right.
  pdf.text(LEFT, 66, fitText(s.company, 300, 15, "bold"), { size: 15, font: "bold" });
  let y = 82;
  for (const line of (s.employerAddress ?? "").split("\n").filter(Boolean)) {
    pdf.text(LEFT, y, fitText(line, 300, 9), { size: 9, gray: 0.3 });
    y += 12;
  }
  if (s.federalEin) {
    pdf.text(LEFT, y, `EIN ${s.federalEin}`, { size: 9, gray: 0.3 });
    y += 12;
  }
  pdf.text(RIGHT, 66, "EARNINGS STATEMENT", { size: 13, font: "bold", align: "right" });
  pdf.text(RIGHT, 82, `Pay date ${longDate(s.payDate)}`, { size: 10, align: "right" });
  pdf.text(RIGHT, 95, `Period ${longDate(s.periodStart)} – ${longDate(s.periodEnd)}`, { size: 9, gray: 0.35, align: "right" });
  if (s.status !== "APPROVED") {
    pdf.text(RIGHT, 112, s.status === "DRAFT" ? "PREVIEW – NOT APPROVED" : "VOID", { size: 11, font: "bold", gray: 0.4, align: "right" });
  }

  // The employee, and their net pay in a box.
  y = Math.max(y, 112) + 22;
  pdf.text(LEFT, y, "EMPLOYEE", { size: 8, font: "bold", gray: 0.45 });
  pdf.text(LEFT, y + 15, fitText(s.employee.name, 260, 12, "bold"), { size: 12, font: "bold" });
  let ey = y + 29;
  for (const line of [
    ...s.employee.addressLines,
    [s.employee.jobTitle, s.shop].filter(Boolean).join(" · "),
    s.employee.ssnLast4 ? `SSN XXX-XX-${s.employee.ssnLast4}` : "",
  ].filter(Boolean)) {
    pdf.text(LEFT, ey, fitText(line, 260, 9), { size: 9, gray: 0.25 });
    ey += 12;
  }
  pdf.rect(380, y - 10, RIGHT - 380, 54, 0.94);
  pdf.text(392, y + 6, "NET PAY", { size: 8, font: "bold", gray: 0.45 });
  pdf.text(RIGHT - 12, y + 30, usd(s.current.netPay), { size: 18, font: "bold", align: "right" });

  // Earnings and taxes, this period and this year.
  const { earnings, taxes } = stubRows(s.hourlyRate, s.current, s.ytd, s.stateName);
  y = Math.max(ey, y + 54) + 26;
  const head = (title: string, withHours: boolean) => {
    pdf.rect(LEFT, y - 12, RIGHT - LEFT, 18, 0.94);
    pdf.text(LEFT + 6, y, title, { size: 9, font: "bold" });
    if (withHours) {
      pdf.text(COL_HOURS, y, "Hours", { size: 9, font: "bold", align: "right" });
      pdf.text(COL_RATE, y, "Rate", { size: 9, font: "bold", align: "right" });
    }
    pdf.text(COL_CURRENT, y, "This period", { size: 9, font: "bold", align: "right" });
    pdf.text(RIGHT - 6, y, "Year to date", { size: 9, font: "bold", align: "right" });
    y += 20;
  };
  const row = (r: StubRow, bold = false) => {
    const font = bold ? "bold" : "regular";
    pdf.text(LEFT + 6, y, r.label, { size: 10, font });
    if (r.hours) pdf.text(COL_HOURS, y, r.hours, { size: 10, align: "right" });
    if (r.rate) pdf.text(COL_RATE, y, r.rate, { size: 10, align: "right" });
    pdf.text(COL_CURRENT, y, usd(r.current), { size: 10, font, align: "right" });
    pdf.text(RIGHT - 6, y, usd(r.ytd), { size: 10, font, align: "right", gray: bold ? 0 : 0.3 });
    y += 16;
  };
  head("Earnings", true);
  earnings.forEach((r) => row(r));
  pdf.line(LEFT, y - 10, RIGHT, y - 10);
  y += 2;
  row({ label: "Gross pay", hours: "", rate: "", current: s.current.grossPay, ytd: s.ytd.grossPay }, true);
  y += 12;
  head("Taxes withheld", false);
  taxes.forEach((r) => row(r));
  pdf.line(LEFT, y - 10, RIGHT, y - 10);
  y += 2;
  const withheld = (a: StubAmounts) => a.federalIncomeTax + a.socialSecurity + a.medicare + a.stateIncomeTax;
  row({ label: "Total withheld", hours: "", rate: "", current: withheld(s.current), ytd: withheld(s.ytd) }, true);
  y += 12;
  pdf.rect(LEFT, y - 13, RIGHT - LEFT, 22, 0.94);
  row({ label: "Net pay", hours: "", rate: "", current: s.current.netPay, ytd: s.ytd.netPay }, true);

  // What the employer paid on top (not taken from the employee's pay).
  y += 18;
  pdf.text(LEFT, y, "PAID BY YOUR EMPLOYER (NOT TAKEN FROM YOUR PAY)", { size: 8, font: "bold", gray: 0.45 });
  y += 15;
  const employer: [string, bigint][] = [
    ["Social Security", s.employer.socialSecurity],
    ["Medicare", s.employer.medicare],
    ["Federal unemployment", s.employer.futa],
    ["State unemployment", s.employer.stateUnemployment],
  ];
  employer.forEach(([label, amount], i) => {
    const x = LEFT + (i % 2) * 250;
    pdf.text(x, y + Math.floor(i / 2) * 14, label, { size: 9, gray: 0.3 });
    pdf.text(x + 200, y + Math.floor(i / 2) * 14, usd(amount), { size: 9, align: "right" });
  });
  y += 40;

  for (const note of stubNotes({ cardTipsFromCash: s.cardTipsFromCash, cashTips: s.current.cashTips, stateTaxIsEstimate: s.stateTaxIsEstimate, status: s.status })) {
    pdf.text(LEFT, y, fitText(note, RIGHT - LEFT, 8.5), { size: 8.5, gray: 0.35 });
    y += 12;
  }
}

/** One page per pay stub, in the order given. */
export function payStubPdf(stubs: readonly PayStubData[]): Uint8Array {
  const pdf = new PdfDocument();
  stubs.forEach((s, i) => {
    if (i > 0) pdf.addPage();
    drawStub(pdf, s);
  });
  if (stubs.length === 0) pdf.text(LEFT, 72, "No pay stubs: nobody has hours or tips in this pay run.", { size: 11 });
  return pdf.toBytes({ title: stubs.length === 1 ? `Pay stub ${stubs[0].employee.name} ${stubs[0].payDate}` : "Pay stubs" });
}
