/**
 * EVERY payroll tax rate and limit Augustan uses, one entry per calendar year.
 * Update this file once a year (December), from the sources named next to each value,
 * and have the accountant check it. A pay date in a year missing here is refused.
 *
 * Money is whole cents (bigint); rates are basis points (620 = 6.20%).
 * Payroll here only CALCULATES: nothing is paid or filed automatically.
 */

/** One row of an IRS annual percentage-method table (Pub. 15-T, Worksheet 1A). */
export type FederalBracket = {
  /** "At least" (column A), cents. */
  from: bigint;
  /** Tentative amount to withhold (column C), cents. */
  base: bigint;
  /** "Plus this percentage" (column D), basis points. */
  rateBps: number;
};

export type FilingStatus = "SINGLE" | "MARRIED_JOINT" | "HEAD_OF_HOUSEHOLD";


export type YearRates = {
  year: number;
  /** Where each number came from, shown with the rates so they can be checked. */
  sources: string[];
  federal: {
    /** Annual percentage-method tables: standard, and the Form W-4 Step 2 checkbox ones. */
    standard: Record<FilingStatus, FederalBracket[]>;
    step2Checkbox: Record<FilingStatus, FederalBracket[]>;
    /** Worksheet 1A line 1g: taken off annual wages when the Step 2 box is NOT checked. */
    line1g: { marriedJoint: bigint; other: bigint };
    /** Worksheet 1A line 1k: taken off annual wages for each allowance on a 2019 or earlier W-4. */
    allowance: bigint;
  };
  socialSecurity: { rateBps: number; wageBase: bigint };
  medicare: { rateBps: number; additionalRateBps: number; additionalOver: bigint };
  futa: { rateBps: number; wageBase: bigint };
  illinois: {
    rateBps: number;
    /** IL-W-4 Line 1 and Line 2 allowances, per year. */
    line1Allowance: bigint;
    line2Allowance: bigint;
    /** Unemployment insurance (IDES): the employer's own rate comes on IDES's yearly notice. */
    unemploymentWageBase: bigint;
    unemploymentDefaultRateBps: number;
  };
  /** Minimum wage and state income tax for every state and DC. */
  states: Record<StateCode, StateRates>;
  /** The federal minimum wage: no employer covered by federal law pays less. */
  federalMinimumWage: bigint;
  /** Hours over this in one workweek are paid at 1.5 times (federal and Illinois). */
  overtimeAfterHoursPerWeek: number;
};

const d = (dollars: number) => BigInt(Math.round(dollars * 100));
const table = (rows: [number, number, number][]): FederalBracket[] =>
  rows.map(([from, base, percent]) => ({ from: d(from), base: d(base), rateBps: percent * 100 }));

// ─── States: minimum wage and state income tax ──────────────────────────────

/** The 50 states and DC. */
export type StateCode =
  | "AL" | "AK" | "AZ" | "AR" | "CA" | "CO" | "CT" | "DE" | "DC" | "FL" | "GA" | "HI" | "ID" | "IL" | "IN" | "IA" | "KS"
  | "KY" | "LA" | "ME" | "MD" | "MA" | "MI" | "MN" | "MS" | "MO" | "MT" | "NE" | "NV" | "NH" | "NJ" | "NM" | "NY" | "NC"
  | "ND" | "OH" | "OK" | "OR" | "PA" | "RI" | "SC" | "SD" | "TN" | "TX" | "UT" | "VT" | "VA" | "WA" | "WV" | "WI" | "WY";

/** A state tax bracket: the rate on yearly taxable income above `over`. */
export type StateBracket = { over: bigint; rateBps: number };

export type StateIncomeTax =
  | { kind: "none" }
  /** Illinois's own withholding formula (IL-700-T), checked against the state's page. */
  | { kind: "illinois" }
  /**
   * An ESTIMATE from the state's 2026 tax brackets: yearly wages − standard deduction −
   * personal exemption, taxed by bracket, less any personal credit, ÷ pay periods. Each
   * state's official withholding tables can differ a little: check before relying on it.
   */
  | {
      kind: "brackets";
      single: StateBracket[];
      married: StateBracket[];
      standardDeduction: { single: bigint; married: bigint };
      exemption: { single: bigint; married: bigint };
      /** Personal credits taken off the yearly tax (some states give credits, not exemptions). */
      credit: { single: bigint; married: bigint };
      /** Head of household's own standard deduction and exemption (else the single ones). */
      headOfHousehold?: { standardDeduction: bigint; exemption: bigint };
      /** Yearly amount off per allowance / personal exemption on the state's form. */
      perAllowance?: bigint;
      /** Yearly amount off per dependent on the state's form. */
      perDependent?: bigint;
      /** The state's formula rounds each paycheck's withholding to whole dollars. */
      roundToDollar?: boolean;
      /** Set when checked against the state's own withholding formula: then it is not an estimate. */
      source?: string;
      note?: string;
    };

export type StateRates = {
  name: string;
  /** The minimum wage most employers there must pay (never below the federal $7.25). */
  minimumWage: bigint;
  /** Lowest cash wage for tipped staff, or null when the state's rules vary too much to give one. */
  tippedCashWage: bigint | null;
  minimumWageNote?: string;
  incomeTax: StateIncomeTax;
};

type Row = [over: number, percent: number];
const brackets = (rows: Row[]): StateBracket[] => rows.map(([over, percent]) => ({ over: d(over), rateBps: Math.round(percent * 100) }));
const none = { kind: "none" } as const;
/** Builds a bracket estimate; `married` defaults to the single brackets ("same" on the source table). */
function est(
  single: Row[],
  o: {
    married?: Row[];
    std?: [number, number];
    ex?: [number, number];
    credit?: [number, number];
    note?: string;
    /** Head of household: [standard deduction, exemption]. */
    hoh?: [number, number];
    perAllowance?: number;
    perDependent?: number;
    roundToDollar?: boolean;
    source?: string;
  } = {},
): StateIncomeTax {
  return {
    ...(o.hoh ? { headOfHousehold: { standardDeduction: d(o.hoh[0]), exemption: d(o.hoh[1]) } } : {}),
    ...(o.perAllowance ? { perAllowance: d(o.perAllowance) } : {}),
    ...(o.perDependent ? { perDependent: d(o.perDependent) } : {}),
    ...(o.roundToDollar ? { roundToDollar: true } : {}),
    ...(o.source ? { source: o.source } : {}),
    kind: "brackets",
    single: brackets(single),
    married: brackets(o.married ?? single),
    standardDeduction: { single: d(o.std?.[0] ?? 0), married: d(o.std?.[1] ?? 0) },
    exemption: { single: d(o.ex?.[0] ?? 0), married: d(o.ex?.[1] ?? 0) },
    credit: { single: d(o.credit?.[0] ?? 0), married: d(o.credit?.[1] ?? 0) },
    note: o.note,
  };
}
const st = (name: string, minimumWage: number, tipped: number | null, incomeTax: StateIncomeTax, minimumWageNote?: string): StateRates => ({
  name,
  minimumWage: d(minimumWage),
  tippedCashWage: tipped === null ? null : d(tipped),
  minimumWageNote,
  incomeTax,
});

/**
 * 2026. Minimum wages: US Department of Labor state tables (dol.gov/agencies/whd/minimum-wage/state
 * and .../state/minimum-wage/tipped, updated November 5, 2026). Income tax: Tax Foundation,
 * "State Individual Income Tax Rates and Brackets, 2026" (data as of February 11, 2026; a few
 * amounts are 2025 figures the states hadn't updated yet). Local (city/county) taxes not included.
 */
const states2026: Record<StateCode, StateRates> = {
  AL: st("Alabama", 7.25, 2.13, est([[0, 2], [500, 4], [3_000, 5]], { married: [[0, 2], [1_000, 4], [6_000, 5]], std: [3_000, 8_500], ex: [1_500, 3_000], note: "Alabama's standard deduction shrinks at higher incomes and federal tax is deductible." }), "No state law: federal minimum applies."),
  AK: st("Alaska", 14, 14, none, "No tip credit."),
  AZ: st("Arizona", 15.15, 12.15, est([[0, 2.5]], { std: [8_350, 16_700] })),
  AR: st("Arkansas", 11, 2.63, est([[0, 2], [4_600, 3.9]], { std: [2_470, 4_940], credit: [29, 58], note: "Arkansas uses a separate table for incomes of $92,300 or less." }), "Employers with 4 or more employees."),
  CA: st("California", 16.9, 16.9, est([[0, 1], [11_079, 2], [26_264, 4], [41_452, 6], [57_542, 8], [72_724, 9.3], [371_479, 10.3], [445_771, 11.3], [742_953, 12.3], [1_000_000, 13.3]], { married: [[0, 1], [22_158, 2], [52_528, 4], [82_904, 6], [115_084, 8], [145_448, 9.3], [742_958, 10.3], [891_542, 11.3], [1_000_000, 12.3], [1_485_906, 13.3]], std: [5_540, 11_080], credit: [153, 306] }), "No tip credit. Many cities are higher."),
  CO: st("Colorado", 15.16, 12.14, est([[0, 4.4]], { std: [16_100, 32_200] })),
  CT: st("Connecticut", 16.94, 6.38, est([[0, 2], [10_000, 4.5], [50_000, 5.5], [100_000, 6], [200_000, 6.5], [250_000, 6.9], [500_000, 6.99]], { married: [[0, 2], [20_000, 4.5], [100_000, 5.5], [200_000, 6], [400_000, 6.5], [500_000, 6.9], [1_000_000, 6.99]], ex: [15_000, 24_000], note: "Connecticut's exemption phases out and it adds personal credits by income." }), "Tipped $6.38 in hotels and restaurants, $8.23 for bartenders."),
  DE: st("Delaware", 15, 2.23, est([[2_000, 2.2], [5_000, 3.9], [10_000, 4.8], [20_000, 5.2], [25_000, 5.55], [60_000, 6.6]], { std: [3_250, 6_500], credit: [110, 220] })),
  DC: st("District of Columbia", 18.4, 10.3, est([[0, 4], [10_000, 6], [40_000, 6.5], [60_000, 8.5], [250_000, 9.25], [500_000, 9.75], [1_000_000, 10.75]], { std: [16_100, 32_200] }), "Changes each July 1."),
  FL: st("Florida", 15, 11.98, none),
  GA: st("Georgia", 7.25, 2.13, est([[0, 5.19]], { std: [12_000, 24_000] }), "State law is $5.15; federal $7.25 applies to most employers."),
  HI: st("Hawaii", 16, 14.75, est([[0, 1.4], [9_600, 3.2], [14_400, 5.5], [19_200, 6.4], [24_000, 6.8], [36_000, 7.2], [48_000, 7.6], [125_000, 7.9], [175_000, 8.25], [225_000, 9], [275_000, 10], [325_000, 11]], { married: [[0, 1.4], [19_200, 3.2], [28_800, 5.5], [38_400, 6.4], [48_000, 6.8], [72_000, 7.2], [96_000, 7.6], [250_000, 7.9], [350_000, 8.25], [450_000, 9], [550_000, 10], [650_000, 11]], std: [4_400, 8_800], ex: [1_144, 2_288] }), "Tip credit only if wage plus tips is $7.00 above the minimum."),
  ID: st("Idaho", 7.25, 3.35, est([[4_811, 5.3]], { married: [[9_622, 5.3]], std: [16_100, 32_200] })),
  IL: st("Illinois", 15, 9, { kind: "illinois" }, "Employers with 4 or more employees. Chicago and Cook County are higher."),
  // Indiana DOR Departmental Notice #1: $1,000 per WH-4 personal exemption, $1,500 per dependent; rate from in.gov.
  IN: st("Indiana", 7.25, 2.13, est([[0, 2.95]], { perAllowance: 1_000, perDependent: 1_500, source: "Indiana DOR Departmental Notice #1 and in.gov tax rates (2.95% for 2026)", note: "Indiana counties add their own income tax (not included)." })),
  IA: st("Iowa", 7.25, 4.35, est([[0, 3.8]], { std: [16_100, 32_200], credit: [40, 80] })),
  KS: st("Kansas", 7.25, 2.13, est([[0, 5.2], [23_000, 5.58]], { married: [[0, 5.2], [46_000, 5.58]], std: [3_605, 8_240], ex: [9_160, 18_320] })),
  // Kentucky DOR 2026 withholding formula, 42A003 (TCF)(10-2025): $3,360 standard deduction, 3.5%, no allowances.
  KY: st("Kentucky", 7.25, 2.13, est([[0, 3.5]], { std: [3_360, 3_360], hoh: [3_360, 0], source: "Kentucky DOR withholding formula 42A003 (TCF)(10-2025)", note: "Some Kentucky cities and counties add an occupational tax (not included)." })),
  LA: st("Louisiana", 7.25, 2.13, est([[0, 3]], { std: [12_875, 25_750] }), "No state law: federal minimum applies."),
  ME: st("Maine", 15.1, 7.55, est([[0, 5.8], [27_399, 6.75], [64_849, 7.15]], { married: [[0, 5.8], [54_849, 6.75], [129_749, 7.15]], std: [8_350, 16_700], ex: [5_300, 10_600] })),
  MD: st("Maryland", 15, 3.63, est([[0, 2], [1_000, 3], [2_000, 4], [3_000, 4.75], [100_000, 5], [125_000, 5.25], [150_000, 5.5], [250_000, 5.75], [500_000, 6.25], [1_000_000, 6.5]], { married: [[0, 2], [1_000, 3], [2_000, 4], [3_000, 4.75], [150_000, 5], [175_000, 5.25], [225_000, 5.5], [300_000, 5.75], [600_000, 6.25], [1_200_000, 6.5]], std: [3_350, 6_700], ex: [3_200, 6_400], note: "Maryland counties add about 2.25–3.3% on top." })),
  MA: st("Massachusetts", 15, 6.75, est([[0, 5], [1_083_150, 9]], { ex: [4_400, 8_800] })),
  MI: st("Michigan", 13.73, 5.49, est([[0, 4.25]], { ex: [5_900, 11_800], note: "Some Michigan cities (e.g. Detroit) add a city income tax." }), "Rises to $15.00 on January 1, 2027."),
  MN: st("Minnesota", 11.41, 11.41, est([[0, 5.35], [33_310, 6.8], [109_430, 7.85], [203_150, 9.85]], { married: [[0, 5.35], [48_700, 6.8], [193_480, 7.85], [337_930, 9.85]], std: [15_300, 30_600] }), "No tip credit. Minneapolis and St. Paul are higher."),
  // Mississippi DOR computer payroll flowchart for 2026 (revised 8/13/25): standard deduction $2,300 / $4,600 /
  // head of family $3,400; exemptions as on Form 89-350 ($6,000 / $12,000 / $8,000 + $1,500 per dependent);
  // 4% over $10,000; withholding rounded to whole dollars.
  MS: st("Mississippi", 7.25, 2.13, est([[10_000, 4]], { std: [2_300, 4_600], ex: [6_000, 12_000], hoh: [3_400, 8_000], perDependent: 1_500, roundToDollar: true, source: "Mississippi DOR computer payroll flowchart for 2026 (revised 8/13/25)", note: "Married with both spouses working uses $2,300: enter it as Single on the state form, or add extra withholding." }), "No state law: federal minimum applies."),
  MO: st("Missouri", 15, 7.5, est([[1_348, 2], [2_696, 2.5], [4_044, 3], [5_392, 3.5], [6_740, 4], [8_088, 4.5], [9_436, 4.7]], { std: [16_100, 32_200], note: "Kansas City and St. Louis add a 1% earnings tax." }), "Small retail/service businesses (under $500,000) are exempt."),
  MT: st("Montana", 10.85, 10.85, est([[0, 4.7], [47_500, 5.65]], { married: [[0, 4.7], [95_000, 5.65]], std: [16_100, 32_200] }), "Businesses over $110,000 a year; no tip credit."),
  NE: st("Nebraska", 15, 2.13, est([[0, 2.46], [4_130, 3.51], [24_760, 4.55]], { married: [[0, 2.46], [8_250, 3.51], [49_530, 4.55]], std: [8_850, 17_700], credit: [176, 352] }), "Employers with 4 or more employees."),
  NV: st("Nevada", 12, 12, none, "No tip credit."),
  NH: st("New Hampshire", 7.25, 3.27, none),
  NJ: st("New Jersey", 15.92, 6.05, est([[0, 1.4], [20_000, 1.75], [35_000, 3.5], [40_000, 5.53], [75_000, 6.37], [500_000, 8.97], [1_000_000, 10.75]], { married: [[0, 1.4], [20_000, 1.75], [50_000, 2.45], [70_000, 3.5], [80_000, 5.53], [150_000, 6.37], [500_000, 8.97], [1_000_000, 10.75]], ex: [1_000, 2_000] }), "$15.23 for employers with fewer than 6 employees and seasonal staff."),
  NM: st("New Mexico", 12, 3, est([[0, 1.5], [5_500, 3.2], [16_500, 4.3], [33_500, 4.7], [66_500, 4.9], [210_000, 5.9]], { married: [[0, 1.5], [8_000, 3.2], [25_000, 4.3], [50_000, 4.7], [100_000, 4.9], [315_000, 5.9]], std: [16_100, 32_200] })),
  NY: st("New York", 16, null, est([[0, 3.9], [8_500, 4.4], [11_700, 5.15], [13_900, 5.4], [80_650, 5.9], [215_400, 6.85], [1_077_550, 9.65], [5_000_000, 10.3], [25_000_000, 10.9]], { married: [[0, 3.9], [17_150, 4.4], [23_600, 5.15], [27_900, 5.4], [161_550, 5.9], [323_200, 6.85], [2_155_350, 9.65], [5_000_000, 10.3], [25_000_000, 10.9]], std: [8_000, 16_050], note: "New York City and Yonkers add their own income tax." }), "$17.00 in New York City, Long Island and Westchester. Tipped wages vary by region and industry: check NY DOL."),
  // NC-30 structure: withholding rate = income tax rate + 0.1%; $12,750 standard deduction (married too), $19,125 head
  // of household, $2,500 per NC-4 allowance, rounded to whole dollars. 2026's NC-30 not read from the state yet.
  NC: st("North Carolina", 7.25, 2.13, est([[0, 4.09]], { std: [12_750, 12_750], hoh: [19_125, 0], perAllowance: 2_500, roundToDollar: true })),
  ND: st("North Dakota", 7.25, 4.86, est([[48_475, 1.95], [244_825, 2.5]], { married: [[80_975, 1.95], [298_075, 2.5]], std: [16_100, 32_200] })),
  OH: st("Ohio", 11, 5.5, est([[26_050, 2.75]], { ex: [2_400, 4_800], note: "Most Ohio cities add a city income tax." }), "Employers with $405,000+ in gross receipts; smaller ones $7.25."),
  OK: st("Oklahoma", 7.25, 2.13, est([[3_750, 2.5], [4_900, 3.5], [7_200, 4.5]], { married: [[7_500, 2.5], [9_800, 3.5], [14_400, 4.5]], std: [6_350, 12_700], ex: [1_000, 2_000] }), "Employers with 10+ full-time staff at one place or over $100,000 in sales."),
  OR: st("Oregon", 15.55, 15.55, est([[0, 4.75], [4_550, 6.75], [11_400, 8.75], [125_000, 9.9]], { married: [[0, 4.75], [9_100, 6.75], [22_800, 8.75], [250_000, 9.9]], std: [2_910, 5_820], credit: [256, 512], note: "Federal tax is partly deductible in Oregon; Portland-area transit and local taxes not included." }), "Standard rate; Portland metro $16.80, rural counties $14.55. No tip credit. Changes each July 1."),
  PA: st("Pennsylvania", 7.25, 2.83, est([[0, 3.07]], { source: "PA Department of Revenue, Employer Withholding: flat 3.07% of compensation", note: "Pennsylvania cities and school districts add a local earned income tax (not included)." })),
  RI: st("Rhode Island", 16, 3.89, est([[0, 3.75], [82_050, 4.75], [186_450, 5.99]], { std: [11_200, 22_400], ex: [5_250, 10_500] })),
  SC: st("South Carolina", 7.25, 2.13, est([[0, 0], [3_640, 3], [18_230, 6]], { std: [8_350, 16_700] }), "No state law: federal minimum applies."),
  SD: st("South Dakota", 11.85, 5.93, none),
  TN: st("Tennessee", 7.25, 2.13, none, "No state law: federal minimum applies."),
  TX: st("Texas", 7.25, 2.13, none),
  UT: st("Utah", 7.25, 2.13, est([[0, 4.5]], { credit: [966, 1_932], note: "Utah's personal credit phases out as income rises." })),
  VT: st("Vermont", 14.42, 7.21, est([[0, 3.35], [49_400, 6.6], [119_700, 7.6], [249_700, 8.75]], { married: [[0, 3.35], [82_500, 6.6], [199_450, 7.6], [304_000, 8.75]], std: [7_650, 15_300], ex: [5_300, 10_600] }), "Employers with 2 or more employees."),
  VA: st("Virginia", 12.77, 2.13, est([[0, 2], [3_000, 3], [5_000, 5], [17_000, 5.75]], { std: [8_750, 17_500], ex: [930, 1_860] })),
  WA: st("Washington", 17.13, 17.13, none, "No tip credit. Seattle and some cities are higher."),
  WV: st("West Virginia", 8.75, 2.62, est([[0, 2.22], [10_000, 2.96], [25_000, 3.33], [40_000, 4.44], [60_000, 4.82]], { ex: [2_000, 4_000] }), "Employers with 6 or more employees at one place."),
  WI: st("Wisconsin", 7.25, 2.33, est([[0, 3.5], [15_110, 4.4], [51_950, 5.3], [332_720, 7.65]], { married: [[0, 3.5], [20_150, 4.4], [69_260, 5.3], [443_630, 7.65]], std: [13_960, 25_840], ex: [700, 1_400] })),
  WY: st("Wyoming", 7.25, 2.13, none, "State law is $5.15; federal $7.25 applies to most employers."),
};

/** A state's 2027 minimum wage, keeping its 2026 income tax (2027 brackets aren't published yet). */
const raise = (base: StateRates, minimumWage: number, tipped: number | null, minimumWageNote?: string): StateRates => ({
  ...base,
  minimumWage: d(minimumWage),
  tippedCashWage: tipped === null ? null : d(tipped),
  minimumWageNote: minimumWageNote ?? base.minimumWageNote,
});

/**
 * 2027. Minimum wages that change on January 1, 2027: Michigan from the US Department of Labor
 * (updated November 5, 2026); the others from Job.com (October 23, 2026) and GovDocs (December 2026),
 * which agree, except Arizona and Vermont (GovDocs only) and a few tipped wages: check each state's
 * labor department. Oregon and DC change July 1 (not known yet). Income tax: the 2026 brackets
 * (ESTIMATES) until the Tax Foundation's 2027 table is out (usually February).
 */
const states2027: Record<StateCode, StateRates> = {
  ...states2026,
  AZ: raise(states2026.AZ, 15.65, 12.65, "2027 rate from one source only: check the Industrial Commission of Arizona."),
  CA: raise(states2026.CA, 17.4, 17.4),
  CO: raise(states2026.CO, 15.71, 12.69),
  CT: raise(states2026.CT, 17.48, 6.38),
  ME: raise(states2026.ME, 15.7, 7.85),
  MI: raise(states2026.MI, 15, 6.3, "Tipped wage rises each year until 2031."),
  MN: raise(states2026.MN, 11.87, 11.87),
  MT: raise(states2026.MT, 11.2, 11.2),
  NE: raise(states2026.NE, 15.26, 2.13),
  NJ: raise(states2026.NJ, 16.48, 6.61, "$16.25 for employers with fewer than 6 employees and seasonal staff."),
  OH: raise(states2026.OH, 11.4, 5.7, "Employers with $419,000+ in gross receipts; smaller ones $7.25."),
  RI: raise(states2026.RI, 17, 3.89),
  SD: raise(states2026.SD, 12.3, 6.15),
  VT: raise(states2026.VT, 14.91, 7.46, "2027 rate from one source only: check the Vermont Department of Labor."),
  VA: raise(states2026.VA, 13.75, 2.13, "Rises to $15.00 on January 1, 2028."),
  WA: raise(states2026.WA, 17.73, 17.73),
  // Mississippi House Bill 1 (2025), Miss. Code § 27-7-5: 4% in 2026, 3.75% in 2027 on taxable
  // income over $10,000. Deductions and exemptions unchanged. Check DOR Pub. 89-700 for 2027.
  // Same formula as 2026 until the 2027 flowchart is out, so still labelled an estimate.
  MS: { ...states2026.MS, incomeTax: est([[10_000, 3.75]], { std: [2_300, 4_600], ex: [6_000, 12_000], hoh: [3_400, 8_000], perDependent: 1_500, roundToDollar: true }) },
  // 2027 standard deduction not published by Kentucky yet: the 2026 formula, labelled an estimate.
  KY: { ...states2026.KY, incomeTax: est([[0, 3.5]], { std: [3_360, 3_360], hoh: [3_360, 0], note: "Some Kentucky cities and counties add an occupational tax (not included)." }) },
  // NC-30 for 2027 (Web 12-26): 3.49% + 0.1% = 3.59%.
  NC: { ...states2026.NC, incomeTax: est([[0, 3.59]], { std: [12_750, 12_750], hoh: [19_125, 0], perAllowance: 2_500, roundToDollar: true, source: "North Carolina NC-30 Income Tax Withholding Tables and Instructions for Employers, 2027" }) },
  // Indiana Departmental Notice #1 (R48/01-27), effective January 1, 2027: 2.90%.
  IN: { ...states2026.IN, incomeTax: est([[0, 2.9]], { perAllowance: 1_000, perDependent: 1_500, source: "Indiana DOR Departmental Notice #1 (R48/01-27)", note: "Indiana counties add their own income tax (not included)." }) },
};

export const payrollRates: Record<number, YearRates> = {
  2026: {
    year: 2026,
    sources: [
      "IRS Publication 15-T (2026), Worksheet 1A (page 10; lines 1j–1l, $4,300 per allowance, for 2019 or earlier W-4s) and the 2026 Percentage Method Tables for Automated Payroll Systems (page 12).",
      "Social Security wage base $184,500 for 2026 (Social Security Administration, October 2025); rates from IRS Topic 751.",
      "FUTA: 6.0% less the 5.4% state credit = 0.6% on the first $7,000 (IRS Form 940).",
      "Illinois: 2026 IL-700-T (tax.illinois.gov): 4.95%; IL-W-4 Line 1 $2,925, Line 2 $1,000.",
      "Illinois unemployment (IDES) 2026: wage base $14,250; 3.35% is only a placeholder for a new employer: use the rate on your IDES notice.",
      "Illinois minimum wage 2026: $15.00, tipped $9.00 (Illinois Department of Labor). Chicago and Cook County are higher.",
      "All states' minimum wages: US Department of Labor state tables, updated November 5, 2026.",
      "Other states' income tax: Tax Foundation, State Individual Income Tax Rates and Brackets, 2026. These are ESTIMATES until each state's withholding tables are checked.",
    ],
    federal: {
      standard: {
        MARRIED_JOINT: table([
          [0, 0, 0],
          [19_300, 0, 10],
          [44_100, 2_480, 12],
          [120_100, 11_600, 22],
          [230_700, 35_932, 24],
          [422_850, 82_048, 32],
          [531_750, 116_896, 35],
          [788_000, 206_583.5, 37],
        ]),
        SINGLE: table([
          [0, 0, 0],
          [7_500, 0, 10],
          [19_900, 1_240, 12],
          [57_900, 5_800, 22],
          [113_200, 17_966, 24],
          [209_275, 41_024, 32],
          [263_725, 58_448, 35],
          [648_100, 192_979.25, 37],
        ]),
        HEAD_OF_HOUSEHOLD: table([
          [0, 0, 0],
          [15_550, 0, 10],
          [33_250, 1_770, 12],
          [83_000, 7_740, 22],
          [121_250, 16_155, 24],
          [217_300, 39_207, 32],
          [271_750, 56_631, 35],
          [656_150, 191_171, 37],
        ]),
      },
      step2Checkbox: {
        MARRIED_JOINT: table([
          [0, 0, 0],
          [16_100, 0, 10],
          [28_500, 1_240, 12],
          [66_500, 5_800, 22],
          [121_800, 17_966, 24],
          [217_875, 41_024, 32],
          [272_325, 58_448, 35],
          [400_450, 103_291.75, 37],
        ]),
        SINGLE: table([
          [0, 0, 0],
          [8_050, 0, 10],
          [14_250, 620, 12],
          [33_250, 2_900, 22],
          [60_900, 8_983, 24],
          [108_938, 20_512, 32],
          [136_163, 29_224, 35],
          [328_350, 96_489.63, 37],
        ]),
        HEAD_OF_HOUSEHOLD: table([
          [0, 0, 0],
          [12_075, 0, 10],
          [20_925, 885, 12],
          [45_800, 3_870, 22],
          [64_925, 8_077.5, 24],
          [112_950, 19_603.5, 32],
          [140_175, 28_315.5, 35],
          [332_375, 95_585.5, 37],
        ]),
      },
      line1g: { marriedJoint: d(12_900), other: d(8_600) },
      allowance: d(4_300),
    },
    socialSecurity: { rateBps: 620, wageBase: d(184_500) },
    medicare: { rateBps: 145, additionalRateBps: 90, additionalOver: d(200_000) },
    futa: { rateBps: 60, wageBase: d(7_000) },
    illinois: {
      rateBps: 495,
      line1Allowance: d(2_925),
      line2Allowance: d(1_000),
      unemploymentWageBase: d(14_250),
      unemploymentDefaultRateBps: 335,
    },
    states: states2026,
    federalMinimumWage: d(7.25),
    overtimeAfterHoursPerWeek: 40,
  },
  2027: {
    year: 2027,
    sources: [
      "IRS Publication 15-T (2027), dated December 2, 2026: Worksheet 1A (page 10; lines 1j–1l, $4,300 per allowance, for 2019 or earlier W-4s) and the 2027 Percentage Method Tables for Automated Payroll Systems (page 12). Checked row by row against the PDF on December 20, 2026.",
      "Social Security wage base $192,300 for 2027 (Social Security Administration, October 14, 2026); rates unchanged (IRS Topic 751).",
      "FUTA: 6.0% less the 5.4% state credit = 0.6% on the first $7,000 (IRS Form 940).",
      "Illinois: 2027 IL-700-T (tax.illinois.gov, R-12/26): 4.95%; IL-W-4 Line 1 $3,025, Line 2 $1,000.",
      "Illinois unemployment (IDES EA-50, 2027): wage base $14,592; 3.75% is the new-employer entry rate: use the rate on your IDES notice.",
      "Illinois minimum wage 2027: $15.00, tipped $9.00 (unchanged; Chicago and Cook County are higher).",
      "Minimum wages changing January 1, 2027: US Department of Labor (Michigan), Job.com and GovDocs (the rest); Arizona and Vermont from one source only.",
      "Mississippi 2027: 3.75% over $10,000 (House Bill 1 of 2025, Miss. Code § 27-7-5; down from 4% in 2026). Standard deduction and exemptions unchanged. ESTIMATE until checked against DOR Pub. 89-700.",
      "Other states' income tax: the 2026 brackets (Tax Foundation) until 2027's are published. ESTIMATES until each state's withholding tables are checked.",
    ],
    federal: {
      standard: {
        MARRIED_JOINT: table([
          [0, 0, 0],
          [20_300, 0, 10],
          [45_900, 2_560, 12],
          [124_350, 11_974, 22],
          [238_550, 37_098, 24],
          [436_950, 84_714, 32],
          [549_400, 120_698, 35],
          [813_950, 213_290.5, 37],
        ]),
        SINGLE: table([
          [0, 0, 0],
          [8_000, 0, 10],
          [20_800, 1_280, 12],
          [60_025, 5_987, 22],
          [117_125, 18_549, 24],
          [216_325, 42_357, 32],
          [272_550, 60_349, 35],
          [669_375, 199_237.75, 37],
        ]),
        HEAD_OF_HOUSEHOLD: table([
          [0, 0, 0],
          [16_325, 0, 10],
          [34_575, 1_825, 12],
          [85_975, 7_993, 22],
          [125_425, 16_672, 24],
          [224_625, 40_480, 32],
          [280_875, 58_480, 35],
          [677_675, 197_360, 37],
        ]),
      },
      step2Checkbox: {
        MARRIED_JOINT: table([
          [0, 0, 0],
          [16_600, 0, 10],
          [29_400, 1_280, 12],
          [68_625, 5_987, 22],
          [125_725, 18_549, 24],
          [224_925, 42_357, 32],
          [281_150, 60_349, 35],
          [413_425, 106_645.25, 37],
        ]),
        SINGLE: table([
          [0, 0, 0],
          [8_300, 0, 10],
          [14_700, 640, 12],
          [34_313, 2_993.5, 22],
          [62_863, 9_274.5, 24],
          [112_463, 21_178.5, 32],
          [140_575, 30_174.5, 35],
          [338_988, 99_618.88, 37],
        ]),
        HEAD_OF_HOUSEHOLD: table([
          [0, 0, 0],
          [12_463, 0, 10],
          [21_588, 912.5, 12],
          [47_288, 3_996.5, 22],
          [67_013, 8_336, 24],
          [116_613, 20_240, 32],
          [144_738, 29_240, 35],
          [343_138, 98_680, 37],
        ]),
      },
      line1g: { marriedJoint: d(12_900), other: d(8_600) },
      allowance: d(4_300),
    },
    socialSecurity: { rateBps: 620, wageBase: d(192_300) },
    medicare: { rateBps: 145, additionalRateBps: 90, additionalOver: d(200_000) },
    futa: { rateBps: 60, wageBase: d(7_000) },
    illinois: {
      rateBps: 495,
      line1Allowance: d(3_025),
      line2Allowance: d(1_000),
      unemploymentWageBase: d(14_592),
      unemploymentDefaultRateBps: 375,
    },
    states: states2027,
    federalMinimumWage: d(7.25),
    overtimeAfterHoursPerWeek: 40,
  },
};

/** Pay frequency the pilot uses (the owners pay every two weeks). */
export const DEFAULT_PAY_FREQUENCY = "BIWEEKLY" as const;

/** The rates for a pay date's year, or null when this file has no entry for it yet. */
export function ratesFor(payDate: string): YearRates | null {
  return payrollRates[Number(payDate.slice(0, 4))] ?? null;
}

/**
 * The rates for a date's year, or the newest year in this file when that year hasn't been
 * added yet (`stale` true, so screens can say so). For checks like the minimum wage on
 * employee screens; pay runs must use `ratesFor` and refuse a missing year.
 */
export function ratesOrLatest(date: string): { rates: YearRates; year: number; stale: boolean } {
  const wanted = Number(date.slice(0, 4));
  if (payrollRates[wanted]) return { rates: payrollRates[wanted], year: wanted, stale: false };
  const year = Math.max(...Object.keys(payrollRates).map(Number));
  return { rates: payrollRates[year], year, stale: true };
}
