// Tax depreciation (MACRS, the IRS's General Depreciation System), worked out next to the book
// depreciation and never posted: it is what the tax return (Form 4562) shows, which usually differs
// from the books. Pure: no database. Amounts in cents, percentages in hundredths (or thousandths for
// 20-year property) of a percent, exactly as the IRS tables in Publication 946 print them.
//
// The percentages are built the way the IRS built its tables: declining balance (200% for 3, 5, 7 and
// 10-year property, 150% for 15 and 20-year) switching to straight line over the recovery years left
// when that is larger, each year rounded before the next is worked out. Real property (27.5 and 39
// years) is straight line by the month (mid-month). This reproduces Pub. 946 Tables A-1 to A-5.

export type TaxClass = "3" | "5" | "7" | "10" | "15" | "20" | "27.5" | "39";
export type TaxConvention = "HALF_YEAR" | "MID_QUARTER";

export const taxClasses: { value: TaxClass; label: string }[] = [
  { value: "3", label: "3-year (e.g. some tools)" },
  { value: "5", label: "5-year (computers, vehicles, office equipment)" },
  { value: "7", label: "7-year (furniture, fixtures, most restaurant equipment)" },
  { value: "10", label: "10-year" },
  { value: "15", label: "15-year (land improvements, qualified improvement property, restaurant buildings)" },
  { value: "20", label: "20-year" },
  { value: "27.5", label: "27.5-year residential rental property" },
  { value: "39", label: "39-year nonresidential real property" },
];

export const isRealProperty = (c: TaxClass) => c === "27.5" || c === "39";

/** The quarter (1–4) of a month (1–12). */
const quarterOf = (month: number) => Math.ceil(month / 3);

/** n / d rounded half up (n, d ≥ 0). */
const roundDiv = (n: number, d: number) => Math.floor((2 * n + d) / (2 * d));

/**
 * The yearly MACRS percentages for personal property, in table units (10_000 = 100%, or 100_000 for
 * 20-year property, whose table has three decimals). `quarter` is the quarter placed in service under
 * the mid-quarter convention, null for half-year.
 */
export function macrsTable(cls: Exclude<TaxClass, "27.5" | "39">, quarter: 1 | 2 | 3 | 4 | null): { unit: number; rates: number[] } {
  const n = Number(cls);
  const unit = n === 20 ? 100_000 : 10_000;
  const [fn, fd] = n >= 15 ? [3, 2] : [2, 1];
  // Eighths of a year depreciated in the first year: half-year 4/8; mid-quarter 7/8, 5/8, 3/8, 1/8.
  const q = quarter === null ? 4 : 9 - 2 * quarter;
  let rem = unit;
  const rates: number[] = [];
  for (let k = 1; k <= n + 1 && rem > 0; k++) {
    let amount: number;
    if (k === 1) amount = roundDiv(unit * fn * q, fd * n * 8);
    else {
      const db = roundDiv(rem * fn, fd * n);
      // Recovery years left at the start of year k, in eighths: n − q/8 − (k − 2).
      const leftEighths = 8 * (n - k + 2) - q;
      const sl = leftEighths <= 8 ? rem : roundDiv(rem * 8, leftEighths);
      amount = k === n + 1 ? rem : Math.max(db, sl);
    }
    amount = Math.min(amount, rem);
    rates.push(amount);
    rem -= amount;
  }
  return { unit, rates };
}

export type TaxAssetInput = {
  cls: TaxClass;
  convention: TaxConvention;
  /** Cents. */
  cost: bigint;
  /** Section 179 deduction taken, in cents. */
  section179: bigint;
  /** Special (bonus) depreciation, basis points of the cost left after section 179 (10_000 = 100%). */
  bonusBp: number;
  /** "YYYY-MM" placed in service. */
  inService: string;
  /** "YYYY-MM-DD" sold or scrapped, if it was. */
  disposedOn: string | null;
};

export type TaxYear = {
  year: number;
  /** Section 179 and bonus, both in the year placed in service. */
  section179: bigint;
  bonus: bigint;
  /** Regular MACRS depreciation. */
  macrs: bigint;
  total: bigint;
  /** Tax basis left at the end of the year (cost less everything taken). */
  left: bigint;
  /** The table percentage used, as text ("14.29%"), or a note. */
  rateText: string;
};

const pct = (rate: number, unit: number) => {
  const decimals = unit === 100_000 ? 3 : 2;
  return `${(rate / (unit / 100)).toFixed(decimals)}%`;
};

/** Half up for a non-negative bigint product. */
const mulDiv = (a: bigint, b: bigint, d: bigint) => (a * b * 2n + d) / (2n * d);

/** The tax depreciation of an asset year by year, from the year it was placed in service. */
export function taxSchedule(a: TaxAssetInput): TaxYear[] {
  const [y0, m0] = a.inService.split("-").map(Number);
  const s179 = a.section179 > a.cost ? a.cost : a.section179 < 0n ? 0n : a.section179;
  const bonus = mulDiv(a.cost - s179, BigInt(Math.max(0, Math.min(10_000, a.bonusBp))), 10_000n);
  const basis = a.cost - s179 - bonus;
  const dispYear = a.disposedOn ? Number(a.disposedOn.slice(0, 4)) : null;
  const dispMonth = a.disposedOn ? Number(a.disposedOn.slice(5, 7)) : null;

  // Regular MACRS per year before any disposal.
  let amounts: { amount: bigint; rateText: string }[];
  if (basis <= 0n) amounts = [];
  else if (isRealProperty(a.cls)) {
    // Straight line, mid-month: the first year counts (12 − month + 0.5) months.
    const months = a.cls === "39" ? 468n : 330n;
    const halfMonthsFirst = BigInt(2 * (12 - m0) + 1);
    amounts = [];
    let taken = 0n;
    for (let k = 0; taken < basis; k++) {
      const through = k === 0 ? halfMonthsFirst : halfMonthsFirst + BigInt(24 * k);
      const due = through >= months * 2n ? basis : mulDiv(basis, through, months * 2n);
      amounts.push({ amount: due - taken, rateText: k === 0 ? `${12 - m0}.5 months` : "12 months" });
      taken = due;
    }
  } else {
    const quarter = a.convention === "MID_QUARTER" ? (quarterOf(m0) as 1 | 2 | 3 | 4) : null;
    const { unit, rates } = macrsTable(a.cls, quarter);
    let taken = 0n;
    amounts = rates.map((r, i) => {
      const amount = i === rates.length - 1 ? basis - taken : mulDiv(basis, BigInt(r), BigInt(unit));
      taken += amount;
      return { amount, rateText: pct(r, unit) };
    });
  }

  const out: TaxYear[] = [];
  let left = a.cost;
  for (let i = 0; i < amounts.length; i++) {
    const year = y0 + i;
    if (dispYear !== null && year > dispYear) break;
    let { amount, rateText } = amounts[i];
    if (dispYear === year) {
      if (i === 0) {
        // Placed in service and disposed of in the same year: no MACRS depreciation (Pub. 946).
        amount = 0n;
        rateText = "Disposed of the same year";
      } else if (isRealProperty(a.cls)) {
        amount = mulDiv(amount, BigInt(2 * dispMonth! - 1), 24n);
        rateText = `${dispMonth! - 1}.5 months (disposed)`;
      } else if (a.convention === "MID_QUARTER") {
        amount = mulDiv(amount, BigInt(2 * quarterOf(dispMonth!) - 1), 8n);
        rateText = `${rateText} × ${2 * quarterOf(dispMonth!) - 1}/8 (disposed)`;
      } else {
        amount = mulDiv(amount, 1n, 2n);
        rateText = `${rateText} × ½ (disposed)`;
      }
    }
    const first = i === 0;
    const total = amount + (first ? s179 + bonus : 0n);
    left -= total;
    out.push({ year, section179: first ? s179 : 0n, bonus: first ? bonus : 0n, macrs: amount, total, left, rateText });
  }
  // Section 179 or bonus covering everything still shows the year placed in service.
  if (out.length === 0) out.push({ year: y0, section179: s179, bonus, macrs: 0n, total: s179 + bonus, left: a.cost - s179 - bonus, rateText: "" });
  return out;
}

/**
 * The mid-quarter test: when more than 40% of the year's personal property (cost less section 179) was
 * placed in service in October–December, the IRS requires the mid-quarter convention for all of it.
 */
export function midQuarterRequired(assets: readonly { cls: TaxClass; cost: bigint; section179: bigint; inService: string }[], year: number): { required: boolean; lastQuarterBp: number } {
  let all = 0n;
  let last = 0n;
  for (const a of assets) {
    if (isRealProperty(a.cls) || Number(a.inService.slice(0, 4)) !== year) continue;
    const basis = a.cost - (a.section179 > a.cost ? a.cost : a.section179);
    all += basis;
    if (Number(a.inService.slice(5, 7)) >= 10) last += basis;
  }
  if (all <= 0n) return { required: false, lastQuarterBp: 0 };
  const bp = Number((last * 10_000n) / all);
  return { required: last * 10n > all * 4n, lastQuarterBp: bp };
}

export type TaxForm = { taxClass: string; convention: string; section179: string; bonus: string };

/** Reads the tax depreciation form: class (blank = not tracked), convention, section 179 and bonus %. */
export function readTaxDepreciation(
  form: TaxForm,
  cost: bigint,
  parseCents: (text: string) => bigint | null,
): { cls: TaxClass; convention: TaxConvention; section179: bigint; bonusBp: number } | null | { error: string } {
  const cls = taxClasses.find((c) => c.value === form.taxClass.trim())?.value;
  if (!form.taxClass.trim()) return null;
  if (!cls) return { error: "Choose the asset's MACRS class." };
  const convention: TaxConvention = form.convention === "MID_QUARTER" && !isRealProperty(cls) ? "MID_QUARTER" : "HALF_YEAR";
  const s179Text = form.section179.trim();
  const section179 = s179Text ? parseCents(s179Text) : 0n;
  if (section179 === null || section179 < 0n) return { error: "Section 179: give an amount, or leave it blank." };
  if (section179 > cost) return { error: "Section 179 can't be more than the asset's cost." };
  if (section179 > 0n && isRealProperty(cls)) return { error: "Section 179 isn't allowed on residential rental or nonresidential real property here: use 15-year qualified improvement property for improvements." };
  const bonusText = form.bonus.trim().replace(/%$/, "");
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(bonusText || "0");
  const bonusBp = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN;
  if (!Number.isFinite(bonusBp) || bonusBp > 10_000) return { error: "Bonus depreciation: a percent from 0 to 100." };
  if (bonusBp > 0 && isRealProperty(cls)) return { error: "Bonus depreciation isn't allowed on 27.5 or 39-year property." };
  return { cls, convention, section179, bonusBp };
}

export type TaxYearRow = { cls: TaxClass; count: number; basis: bigint; macrs: bigint };
export type TaxYearSummary = {
  year: number;
  section179: bigint;
  bonus: bigint;
  /** MACRS on property placed in service this year, by class (Form 4562 line 19 / 20). */
  newByClass: TaxYearRow[];
  /** MACRS on property placed in service in earlier years (line 17). */
  earlier: bigint;
  total: bigint;
  /** Per asset, for the download. */
  assets: { id: string; name: string; cls: TaxClass; inService: string; year: TaxYear }[];
};

/** A tax year's depreciation across a company's assets. */
export function taxYearSummary(assets: readonly { id: string; name: string; input: TaxAssetInput }[], year: number): TaxYearSummary {
  const byClass = new Map<TaxClass, TaxYearRow>();
  let section179 = 0n;
  let bonus = 0n;
  let earlier = 0n;
  const rows: TaxYearSummary["assets"] = [];
  for (const a of assets) {
    const y = taxSchedule(a.input).find((s) => s.year === year);
    if (!y) continue;
    rows.push({ id: a.id, name: a.name, cls: a.input.cls, inService: a.input.inService, year: y });
    section179 += y.section179;
    bonus += y.bonus;
    if (Number(a.input.inService.slice(0, 4)) === year) {
      const r = byClass.get(a.input.cls) ?? { cls: a.input.cls, count: 0, basis: 0n, macrs: 0n };
      r.count += 1;
      r.basis += a.input.cost - y.section179 - y.bonus;
      r.macrs += y.macrs;
      byClass.set(a.input.cls, r);
    } else earlier += y.macrs;
  }
  const order = taxClasses.map((c) => c.value);
  const newByClass = [...byClass.values()].sort((a, b) => order.indexOf(a.cls) - order.indexOf(b.cls));
  const total = section179 + bonus + earlier + newByClass.reduce((t, r) => t + r.macrs, 0n);
  return { year, section179, bonus, newByClass, earlier, total, assets: rows };
}
