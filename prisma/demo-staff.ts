/**
 * The demo shops' staff (made-up people). Pure code, saved by prisma/seed.ts and tested in
 * tests/demo-staff.test.ts. Every run gives the same people.
 *
 * Each shop has 10–15 hourly staff working now: about half at the minimum wage, the rest
 * at minimum + $2 (they started at minimum and got a $2 raise), and one manager at
 * minimum + $8. The demo uses Mississippi, which follows the federal $7.25. Each shop also
 * has one seasonal worker whose job ended in September 2026, so "Terminated" has someone.
 */

export const DEMO_WORK_STATE = "MS" as const;
export const DEMO_MINIMUM_WAGE = 725n;
/** The demo employer's made-up address, printed on pay stubs. */
export const DEMO_EMPLOYER_ADDRESS = "100 Demo Street\nJackson, MS 39201";

/** Staff working now, per shop. Lakeside (S4) is the overstaffed shop, so it has the most. */
export const demoStaffCount: Record<string, number> = { S1: 13, S2: 11, S3: 14, S4: 15 };

const firstNames = [
  "Avery", "Jordan", "Riley", "Casey", "Morgan", "Taylor", "Quinn", "Reese", "Rowan", "Skyler", "Emerson", "Finley",
  "Harper", "Jamie", "Kendall", "Logan", "Parker", "Sawyer", "Blake", "Dakota", "Elliot", "Hayden", "Jesse", "Kai",
];
const lastNames = [
  "Abbott", "Barrow", "Calloway", "Dunmore", "Ellison", "Fairley", "Garland", "Hollis", "Ingram", "Jessup", "Kimbrough",
  "Lattimore", "Merritt", "Norwood", "Oakes", "Pruitt", "Quarles", "Rowland", "Sumrall", "Tillman", "Upshaw", "Vance",
];

export type DemoPayChange = {
  kind: "HIRE" | "PROMOTION" | "TERMINATION";
  effectiveOn: string;
  oldRate: bigint | null;
  newRate: bigint;
  oldTitle: string | null;
  newTitle: string;
  note: string;
};

export type DemoEmployee = {
  shopCode: string;
  firstName: string;
  lastName: string;
  jobTitle: string;
  hourlyRate: bigint;
  hiredOn: string;
  terminatedOn: string | null;
  terminationReason: string | null;
  filingStatus: "SINGLE" | "MARRIED_JOINT" | "HEAD_OF_HOUSEHOLD";
  /** A made-up home address ("Demo Lane"), for the pay stubs. */
  addressLine1: string;
  city: string;
  homeState: string;
  postalCode: string;
  changes: DemoPayChange[];
};

/** A day between Jan 2023 and Nov 2026 from a number, always the same for the same number. */
function dayFrom(n: number, from: string, spanDays: number): string {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (((n * 7919) % spanDays) + spanDays) % spanDays);
  return d.toISOString().slice(0, 10);
}

/** The demo staff for the given shop codes (shops without a count get none). */
export function buildDemoStaff(shopCodes: readonly string[]): DemoEmployee[] {
  const out: DemoEmployee[] = [];
  let person = 0;
  const nextName = () => {
    const i = person++;
    return { firstName: firstNames[i % firstNames.length], lastName: lastNames[(i * 5 + 3) % lastNames.length] };
  };
  const min = DEMO_MINIMUM_WAGE;

  const home = () => ({ addressLine1: `${100 + ((person * 37) % 900)} Demo Lane`, city: "Jackson", homeState: "MS", postalCode: `392${String(10 + (person % 80)).padStart(2, "0")}` });
  for (const shopCode of shopCodes) {
    const count = demoStaffCount[shopCode];
    if (!count) continue;
    const crew = count - 1;
    const atMinimum = Math.ceil(crew / 2);

    // The manager: hired at minimum + $8 before the demo books start.
    const managerHired = dayFrom(person + 11, "2022-03-01", 600);
    out.push({
      shopCode,
      ...home(),
      ...nextName(),
      jobTitle: "Manager",
      hourlyRate: min + 800n,
      hiredOn: managerHired,
      terminatedOn: null,
      terminationReason: null,
      filingStatus: person % 3 === 0 ? "MARRIED_JOINT" : "HEAD_OF_HOUSEHOLD",
      changes: [{ kind: "HIRE", effectiveOn: managerHired, oldRate: null, newRate: min + 800n, oldTitle: null, newTitle: "Manager", note: "" }],
    });

    for (let i = 0; i < crew; i++) {
      const raised = i >= atMinimum;
      const name = nextName();
      const hiredOn = raised ? dayFrom(person, "2023-01-15", 640) : dayFrom(person, "2025-03-01", 560);
      const changes: DemoPayChange[] = [
        { kind: "HIRE", effectiveOn: hiredOn, oldRate: null, newRate: min, oldTitle: null, newTitle: "Crew", note: "" },
      ];
      if (raised) {
        // The $2 raise came 6–12 months after they started.
        const d = new Date(`${hiredOn}T00:00:00Z`);
        d.setUTCMonth(d.getUTCMonth() + 6 + (person % 7));
        changes.push({
          kind: "PROMOTION",
          effectiveOn: d.toISOString().slice(0, 10),
          oldRate: min,
          newRate: min + 200n,
          oldTitle: "Crew",
          newTitle: "Shift lead",
          note: "Raise after training",
        });
      }
      out.push({
        shopCode,
        ...home(),
        ...name,
        jobTitle: raised ? "Shift lead" : "Crew",
        hourlyRate: raised ? min + 200n : min,
        hiredOn,
        terminatedOn: null,
        terminationReason: null,
        filingStatus: person % 5 === 0 ? "MARRIED_JOINT" : "SINGLE",
        changes,
      });
    }

    // A summer worker whose job ended after the season.
    const seasonal = nextName();
    out.push({
      shopCode,
      ...home(),
      ...seasonal,
      jobTitle: "Crew",
      hourlyRate: min,
      hiredOn: "2026-05-16",
      terminatedOn: "2026-09-12",
      terminationReason: "Seasonal end",
      filingStatus: "SINGLE",
      changes: [
        { kind: "HIRE", effectiveOn: "2026-05-16", oldRate: null, newRate: min, oldTitle: null, newTitle: "Crew", note: "Summer" },
        { kind: "TERMINATION", effectiveOn: "2026-09-12", oldRate: min, newRate: min, oldTitle: "Crew", newTitle: "Crew", note: "Seasonal end" },
      ],
    });
  }
  return out;
}

/**
 * The demo's two December 2026 pay runs (every two weeks, Sunday to Saturday): the first
 * approved and recorded in the books, the second a draft. They start after the demo books'
 * own payroll entries (which end on Nov 30), so no wages are counted twice.
 */
export const demoPayRuns = [
  { start: "2026-11-29", payDate: "2026-12-18", approve: true, seed: 1 },
  { start: "2026-12-13", payDate: "2026-12-31", approve: false, seed: 2 },
] as const;

export type DemoTimesheet = { weekHours: [number, number]; cardTips: bigint; cashTips: bigint };

/**
 * Made-up hours and tips for one person in one demo pay run (hours in hundredths). November
 * and December are slow, so crew work short shifts; managers work 40–44 hours a week (some overtime).
 * Tips are about $1.10 an hour on cards and $0.35 in cash.
 */
export function demoTimesheet(e: { jobTitle: string }, personIndex: number, seed: number): DemoTimesheet {
  const n = (k: number) => ((personIndex + 1) * 7919 + seed * 104729 + k * 31) % 1000;
  const week = (k: number) => {
    if (e.jobTitle === "Manager") return 4000 + (n(k) % 5) * 100;
    const [low, span] = e.jobTitle === "Shift lead" ? [1200, 800] : [800, 700];
    return low + Math.round(((n(k) % 100) / 100) * span / 25) * 25;
  };
  const weekHours: [number, number] = [week(1), week(2)];
  const hours = BigInt(weekHours[0] + weekHours[1]);
  return { weekHours, cardTips: (hours * 110n) / 100n, cashTips: (hours * 35n) / 100n };
}
