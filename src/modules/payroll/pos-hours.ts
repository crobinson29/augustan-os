// Payroll hours check: the POS's time entries (clock in / out) for a week, set against Augustan's own
// payroll preparation (timecards, the schedule, pay runs), person by person, with the exceptions to look
// at. Pure functions, no database or network; tests in tests/pos-hours.test.ts.
//
// The rule throughout: missing, unreadable or incomplete data is never counted as zero. A shop whose time
// entries couldn't be read is listed as missing and the totals say they're incomplete; an open clock-in has
// no hours yet, not 0 hours. POS time entries help prepare payroll; they aren't the finished payroll.

const DAY = 86_400_000;
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
/** Hours that differ by more than this (per person, over the period) are an exception. */
export const TOLERANCE_MINUTES = 15;
/** The longest period checked at once (the POS gives at most 30 days per request; two requests are made). */
export const MAX_DAYS = 31;

export type Period = { from: string; to: string };

/** Monday of the week a day falls in. */
export const mondayOf = (d: string) => addDays(d, -((weekday(d) + 6) % 7));

/** The most recently completed Monday–Sunday week before `today`. */
export function lastCompletedWeek(today: string): Period {
  const thisMonday = mondayOf(today);
  return { from: addDays(thisMonday, -7), to: addDays(thisMonday, -1) };
}

/**
 * Which period a question means: "last week" / nothing (the last completed week, `assumed` says so),
 * "this week" (Monday to yesterday), a date (its Monday–Sunday week), or a range of up to 31 days.
 */
export function readHoursPeriod(text: string | undefined, today: string): (Period & { assumed: boolean; label: string }) | { error: string } {
  const t = (text ?? "").trim().toLowerCase();
  const label = (p: Period) => `${fmtDay(p.from)} to ${fmtDay(p.to)}`;
  if (!t || /^(?:last|previous|the last|most recent|last completed|last full) week$/.test(t)) {
    const p = lastCompletedWeek(today);
    return { ...p, assumed: !t, label: label(p) };
  }
  if (/^(?:this|current) week$/.test(t)) {
    const from = mondayOf(today);
    const to = addDays(today, -1);
    if (to < from) return { error: "This week has only just started: nothing is finished yet. Ask about last week instead." };
    return { from, to, assumed: false, label: `${label({ from, to })} (this week so far)` };
  }
  const range = /(\d{4}-\d{2}-\d{2})\s*(?:to|until|through|–|-)\s*(\d{4}-\d{2}-\d{2})/.exec(t);
  if (range) {
    const [from, to] = [range[1], range[2]];
    if (!valid(from) || !valid(to) || to < from) return { error: "That date range doesn't read right: give the first and last day, e.g. 2026-12-07 to 2026-12-13." };
    if ((Date.parse(to) - Date.parse(from)) / DAY + 1 > MAX_DAYS) return { error: `That's more than ${MAX_DAYS} days: ask about a week or a pay period at a time.` };
    if (from >= today) return { error: "That period hasn't happened yet." };
    const end = to >= today ? addDays(today, -1) : to;
    return { from, to: end, assumed: false, label: label({ from, to: end }) + (end !== to ? " (up to yesterday)" : "") };
  }
  const one = /(\d{4}-\d{2}-\d{2})/.exec(t);
  if (one && valid(one[1])) {
    const from = mondayOf(one[1]);
    const to = addDays(from, 6);
    if (from >= today) return { error: "That week hasn't started yet." };
    const end = to >= today ? addDays(today, -1) : to;
    return { from, to: end, assumed: false, label: label({ from, to: end }) + (end !== to ? " (up to yesterday)" : "") };
  }
  return { error: `I couldn't tell which week "${text}" means: say "last week", "this week", a date such as 2026-12-07, or a range.` };
}

const valid = (d: string) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
export const fmtDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The request ranges for the POS: at most 30 days each, a day wider on both sides (entries are then kept by business date). */
export function requestRanges(p: Period): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let from = addDays(p.from, -1); from <= addDays(p.to, 1); from = addDays(from, 29)) {
    const last = addDays(from, 28) < addDays(p.to, 1) ? addDays(from, 28) : addDays(p.to, 1);
    out.push({ start: `${from}T00:00:00.000-0000`, end: `${addDays(last, 1)}T00:00:00.000-0000` });
    if (last >= addDays(p.to, 1)) break;
  }
  return out;
}

// ─── Reading the POS's answers ────────────────────────────────────────────────

export type PosTimeEntry = {
  id: string;
  employeeId: string;
  /** YYYY-MM-DD. */
  businessDate: string;
  /** Minutes worked as the POS counts them (regular + overtime, unpaid breaks taken off); null while still clocked in. */
  minutes: number | null;
  /** Hourly wage the POS has on the entry, in cents (null when not given). */
  posWage: bigint | null;
};
export type PosEmployee = { id: string; firstName: string; lastName: string; chosenName: string; email: string; externalId: string };

const str = (v: unknown, max = 120) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const refGuid = (v: unknown) => (v && typeof v === "object" ? str((v as { guid?: unknown }).guid) : "");

/** Toast-style time entries (GET /labor/v1/timeEntries): deleted ones and those outside the period are left out. */
export function readTimeEntries(json: unknown, p: Period): { entries: PosTimeEntry[]; unreadable: number } | { error: string } {
  if (!Array.isArray(json)) return { error: "The POS's time entries answer wasn't a list." };
  const entries: PosTimeEntry[] = [];
  let unreadable = 0;
  for (const raw of json) {
    if (!raw || typeof raw !== "object") {
      unreadable += 1;
      continue;
    }
    const e = raw as Record<string, unknown>;
    if (e.deleted === true) continue;
    const id = str(e.guid);
    const employeeId = refGuid(e.employeeReference);
    const bd = str(e.businessDate);
    const businessDate = /^\d{8}$/.test(bd) ? `${bd.slice(0, 4)}-${bd.slice(4, 6)}-${bd.slice(6, 8)}` : /^\d{4}-\d{2}-\d{2}$/.test(bd) ? bd : "";
    if (!id || !employeeId || !businessDate) {
      unreadable += 1;
      continue;
    }
    if (businessDate < p.from || businessDate > p.to) continue;
    const open = e.outDate === null || e.outDate === undefined || e.outDate === "";
    const regular = num(e.regularHours);
    const overtime = num(e.overtimeHours) ?? 0;
    const minutes = open ? null : regular === null ? null : Math.round((regular + overtime) * 60);
    if (!open && minutes === null) {
      unreadable += 1;
      continue;
    }
    const wage = num(e.hourlyWage);
    entries.push({ id, employeeId, businessDate, minutes, posWage: wage === null ? null : BigInt(Math.round(wage * 100)) });
  }
  return { entries, unreadable };
}

/** Toast-style employees (GET /labor/v1/employees). Deleted ones are kept, so their old entries still get a name. */
export function readPosEmployees(json: unknown): PosEmployee[] | { error: string } {
  if (!Array.isArray(json)) return { error: "The POS's employee list wasn't a list." };
  return json
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object")
    .map((e) => ({
      id: str(e.guid),
      firstName: str(e.firstName, 60),
      lastName: str(e.lastName, 60),
      chosenName: str(e.chosenName, 60),
      email: str(e.email, 200).toLowerCase(),
      externalId: str(e.externalEmployeeId, 60),
    }))
    .filter((e) => e.id);
}

/** The calendar day an instant falls on in a time zone ("" when either can't be read). */
function localDay(iso: string, timeZone: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  } catch {
    return "";
  }
}

/**
 * Square timecards (POST /v2/labor/timecards/search): the business date is the day the timecard started
 * in its own time zone (else the connection's); minutes are clock-out less clock-in less unpaid breaks;
 * an OPEN timecard (still clocked in) has no minutes yet. The hourly rate counts only in the books' currency.
 */
export function readSquareTimecards(json: unknown, p: Period, defaultTimeZone: string, currency: string): { entries: PosTimeEntry[]; unreadable: number } | { error: string } {
  if (!Array.isArray(json)) return { error: "Square's timecards answer wasn't a list." };
  const entries: PosTimeEntry[] = [];
  let unreadable = 0;
  for (const raw of json) {
    if (!raw || typeof raw !== "object") {
      unreadable += 1;
      continue;
    }
    const e = raw as Record<string, unknown>;
    const id = str(e.id);
    const employeeId = str(e.team_member_id) || str(e.employee_id);
    const startAt = str(e.start_at, 40);
    const businessDate = localDay(startAt, str(e.timezone, 60) || defaultTimeZone) || localDay(startAt, defaultTimeZone);
    if (!id || !employeeId || !businessDate) {
      unreadable += 1;
      continue;
    }
    if (businessDate < p.from || businessDate > p.to) continue;
    const endAt = str(e.end_at, 40);
    const open = str(e.status) === "OPEN" || !endAt;
    let minutes: number | null = null;
    if (!open) {
      const worked = (Date.parse(endAt) - Date.parse(startAt)) / 60_000;
      let unpaid = 0;
      let bad = !Number.isFinite(worked) || worked < 0;
      for (const b of Array.isArray(e.breaks) ? e.breaks : []) {
        if (!b || typeof b !== "object") continue;
        const br = b as Record<string, unknown>;
        if (br.is_paid === true) continue;
        const bs = Date.parse(str(br.start_at, 40));
        const be = Date.parse(str(br.end_at, 40));
        if (Number.isNaN(bs) || Number.isNaN(be) || be < bs) bad = true;
        else unpaid += (be - bs) / 60_000;
      }
      if (bad) {
        unreadable += 1;
        continue;
      }
      minutes = Math.max(0, Math.round(worked - unpaid));
    }
    const rate = (e.wage as { hourly_rate?: { amount?: unknown; currency?: unknown } } | undefined)?.hourly_rate;
    const amount = num(rate?.amount);
    const posWage = amount !== null && Number.isInteger(amount) && str(rate?.currency) === currency ? BigInt(amount) : null;
    entries.push({ id, employeeId, businessDate, minutes, posWage });
  }
  return { entries, unreadable };
}

/** Square team members (POST /v2/team-members/search), inactive ones kept so their old timecards get a name. */
export function readSquareTeamMembers(json: unknown): PosEmployee[] | { error: string } {
  if (!Array.isArray(json)) return { error: "Square's team member list wasn't a list." };
  return json
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === "object")
    .map((e) => ({
      id: str(e.id),
      firstName: str(e.given_name, 60),
      lastName: str(e.family_name, 60),
      chosenName: "",
      email: str(e.email_address, 200).toLowerCase(),
      externalId: str(e.reference_id, 60),
    }))
    .filter((e) => e.id);
}

// ─── Matching POS staff to Augustan employees ────────────────────────────────

export type StaffMember = { id: string; firstName: string; lastName: string; email: string | null; locationId: string };
const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");

/**
 * Each POS employee's Augustan employee: by email, then by the POS's external employee ID (if it's the
 * Augustan id), then by first + last name (or chosen + last name). Two Augustan people with the same name
 * is "ambiguous": no guess.
 */
export function matchStaff(pos: readonly PosEmployee[], staff: readonly StaffMember[]): Map<string, { employeeId: string } | { ambiguous: true }> {
  const out = new Map<string, { employeeId: string } | { ambiguous: true }>();
  const byEmail = new Map<string, StaffMember[]>();
  const byName = new Map<string, StaffMember[]>();
  for (const s of staff) {
    if (s.email) byEmail.set(s.email.toLowerCase(), [...(byEmail.get(s.email.toLowerCase()) ?? []), s]);
    const key = squash(s.firstName) + "|" + squash(s.lastName);
    byName.set(key, [...(byName.get(key) ?? []), s]);
  }
  for (const p of pos) {
    const pick = (list: StaffMember[] | undefined) => (list && list.length === 1 ? { employeeId: list[0].id } : list && list.length > 1 ? ({ ambiguous: true } as const) : null);
    const found =
      (p.email ? pick(byEmail.get(p.email)) : null) ??
      (p.externalId && staff.some((s) => s.id === p.externalId) ? { employeeId: p.externalId } : null) ??
      pick(byName.get(squash(p.firstName) + "|" + squash(p.lastName))) ??
      (p.chosenName ? pick(byName.get(squash(p.chosenName) + "|" + squash(p.lastName))) : null);
    if (found) out.set(p.id, found);
  }
  return out;
}

export const posName = (p: PosEmployee | undefined) => (p ? `${p.chosenName || p.firstName} ${p.lastName}`.trim() || "No name" : "Unknown person");

// ─── The check ───────────────────────────────────────────────────────────────

/** What happened when the POS was asked for a shop's time entries. */
export type ShopPull =
  | { shopId: string; shopName: string; status: "ok"; entries: PosTimeEntry[]; employees: PosEmployee[]; unreadable: number }
  | { shopId: string; shopName: string; status: "not_linked" | "error" | "unsupported" | "no_connection" | "out_of_time"; message: string };

export type HoursInput = {
  period: Period;
  shops: readonly ShopPull[];
  staff: readonly (StaffMember & { name: string })[];
  /** Minutes on Augustan timecards (worked shifts) per employee per shop, in the period. */
  timecards: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** Shops (ids) that have any timecards in the period, and whether every week of it is approved there. */
  timecardShops: ReadonlyMap<string, { approved: boolean }>;
  /** Scheduled minutes per employee in the period (all shops). */
  scheduled: ReadonlyMap<string, number>;
  /** A pay run whose period or one of its weeks is exactly this period: hours per employee in hundredths. */
  payRun: { label: string; status: "DRAFT" | "APPROVED"; hours: ReadonlyMap<string, number> } | null;
  /** Why no pay run is compared (e.g. "Pay run Nov 29 to Dec 12 uses weeks starting Sunday"), when there's one nearby. */
  payRunNote: string | null;
  /** Hourly rate per employee on the period's last day (cents), only when the person may see pay. */
  rates: ReadonlyMap<string, bigint> | null;
};

export type HoursRow = {
  name: string;
  employeeId: string | null;
  shopNames: string[];
  /** Minutes: null where the source had nothing to compare (not zero). */
  pos: number | null;
  open: number;
  timecards: number | null;
  scheduled: number | null;
  payRun: number | null;
  wages: bigint | null;
};

export type Exception = { severity: "bad" | "warn"; text: string };

export type HoursCheck = {
  status: "complete" | "incomplete" | "unavailable";
  rows: HoursRow[];
  exceptions: Exception[];
  /** Shops whose time entries came in, and those that didn't (with why). */
  covered: string[];
  missing: { shop: string; why: string }[];
  /** timecardsAll: minutes on Augustan timecards at every shop, whether or not its POS entries came in (null when none). */
  totals: { pos: number; timecards: number | null; timecardsAll: number | null; payRun: number | null; wages: bigint | null };
};

export const hoursText = (minutes: number) => `${(minutes / 60).toFixed(2)} h`;

/** Sets the POS's time entries against timecards, the schedule and the pay run, and lists what doesn't agree. */
export function checkHours(input: HoursInput): HoursCheck {
  const covered = input.shops.filter((s): s is Extract<ShopPull, { status: "ok" }> => s.status === "ok");
  const missing = input.shops.filter((s) => s.status !== "ok").map((s) => ({ shop: s.shopName, why: (s as { message: string }).message }));
  const exceptions: Exception[] = [];
  for (const m of missing) exceptions.push({ severity: "bad", text: `${m.shop}: no time entries (${m.why}). Its hours are missing, not zero.` });

  const staffById = new Map(input.staff.map((s) => [s.id, s]));
  const coveredIds = new Set(covered.map((s) => s.shopId));
  type Acc = { name: string; employeeId: string | null; shops: Set<string>; pos: number; open: number };
  const people = new Map<string, Acc>();
  const keyFor = (employeeId: string | null, posId: string) => employeeId ?? `pos:${posId}`;

  for (const shop of covered) {
    const posPeople = new Map(shop.employees.map((e) => [e.id, e]));
    const matches = matchStaff(shop.employees, input.staff);
    if (shop.unreadable > 0) exceptions.push({ severity: "warn", text: `${shop.shopName}: ${shop.unreadable} time entr${shop.unreadable === 1 ? "y" : "ies"} couldn't be read and ${shop.unreadable === 1 ? "is" : "are"} left out.` });
    const ambiguousSeen = new Set<string>();
    for (const e of shop.entries) {
      const m = matches.get(e.employeeId);
      const employeeId = m && "employeeId" in m ? m.employeeId : null;
      if (m && "ambiguous" in m && !ambiguousSeen.has(e.employeeId)) {
        ambiguousSeen.add(e.employeeId);
        exceptions.push({ severity: "warn", text: `${shop.shopName}: ${posName(posPeople.get(e.employeeId))} in the POS matches more than one employee in Augustan by name: give them different emails to tell them apart.` });
      }
      const k = keyFor(employeeId, e.employeeId);
      const acc = people.get(k) ?? { name: employeeId ? staffById.get(employeeId)!.name : posName(posPeople.get(e.employeeId)), employeeId, shops: new Set<string>(), pos: 0, open: 0 };
      acc.shops.add(shop.shopName);
      if (e.minutes === null) acc.open += 1;
      else acc.pos += e.minutes;
      people.set(k, acc);
    }
  }

  // People on timecards (at shops whose entries came in) or the pay run with no POS entries.
  const shopName = new Map(input.shops.map((s) => [s.shopId, s.shopName]));
  for (const [employeeId, byShop] of input.timecards) {
    for (const [shopId, minutes] of byShop) {
      if (!coveredIds.has(shopId) || minutes <= 0) continue;
      const k = keyFor(employeeId, "");
      if (!people.has(k)) people.set(k, { name: staffById.get(employeeId)?.name ?? "Unknown employee", employeeId, shops: new Set([shopName.get(shopId) ?? ""]), pos: 0, open: 0 });
    }
  }
  if (input.payRun) {
    for (const [employeeId, h] of input.payRun.hours) {
      if (h <= 0 || people.has(employeeId)) continue;
      const s = staffById.get(employeeId);
      if (s && coveredIds.has(s.locationId)) people.set(employeeId, { name: s.name, employeeId, shops: new Set([shopName.get(s.locationId) ?? ""]), pos: 0, open: 0 });
    }
  }

  const anyTimecards = [...input.timecardShops.keys()].some((id) => coveredIds.has(id));
  const rows: HoursRow[] = [];
  for (const acc of people.values()) {
    const tc = acc.employeeId ? [...(input.timecards.get(acc.employeeId) ?? new Map<string, number>()).entries()].filter(([id]) => coveredIds.has(id)).reduce((a, [, m]) => a + m, 0) : 0;
    const timecards = anyTimecards && acc.employeeId ? tc : null;
    const scheduled = acc.employeeId ? input.scheduled.get(acc.employeeId) ?? 0 : null;
    const payRun = input.payRun && acc.employeeId ? Math.round(((input.payRun.hours.get(acc.employeeId) ?? 0) * 60) / 100) : null;
    const rate = acc.employeeId && input.rates ? input.rates.get(acc.employeeId) ?? null : null;
    const wages = rate !== null && acc.open === 0 ? wagesFor(acc.pos, rate, input.period) : null;
    rows.push({ name: acc.name, employeeId: acc.employeeId, shopNames: [...acc.shops].filter(Boolean).sort(), pos: acc.pos, open: acc.open, timecards, scheduled, payRun, wages });

    // Exceptions for this person.
    if (!acc.employeeId) exceptions.push({ severity: "bad", text: `${acc.name} (${[...acc.shops].join(", ")}) has ${hoursText(acc.pos)} in the POS but no matching employee in Augustan: add them on Payroll, or give both the same email.` });
    if (acc.open > 0) exceptions.push({ severity: "bad", text: `${acc.name}: ${acc.open} clock-in${acc.open === 1 ? "" : "s"} with no clock-out in the POS. Those hours aren't known yet, so their total is incomplete: fix the time entry in the POS.` });
    if (timecards !== null && Math.abs(acc.pos - timecards) > TOLERANCE_MINUTES && acc.open === 0) {
      exceptions.push({
        severity: "warn",
        text: timecards === 0 ? `${acc.name}: ${hoursText(acc.pos)} in the POS but no Augustan timecard.` : acc.pos === 0 ? `${acc.name}: ${hoursText(timecards)} on Augustan timecards but no time entries in the POS.` : `${acc.name}: POS ${hoursText(acc.pos)} vs timecards ${hoursText(timecards)} (${diffText(acc.pos - timecards)}).`,
      });
    }
    if (payRun !== null && Math.abs(acc.pos - payRun) > TOLERANCE_MINUTES && acc.open === 0) {
      exceptions.push({ severity: "warn", text: `${acc.name}: POS ${hoursText(acc.pos)} vs ${input.payRun!.label} ${hoursText(payRun)} (${diffText(acc.pos - payRun)}).` });
    }
    if (isOneWeek(input.period) && acc.pos > 40 * 60) exceptions.push({ severity: "warn", text: `${acc.name}: ${hoursText(acc.pos)} in the week: ${hoursText(acc.pos - 40 * 60)} of overtime.` });
  }
  for (const [shopId, t] of input.timecardShops) {
    if (coveredIds.has(shopId) && !t.approved) exceptions.push({ severity: "warn", text: `${shopName.get(shopId) ?? "A shop"}: timecards for the period aren't approved yet.` });
  }
  rows.sort((a, b) => (a.shopNames[0] ?? "").localeCompare(b.shopNames[0] ?? "") || a.name.localeCompare(b.name));
  exceptions.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "bad" ? -1 : 1));

  const sum = (f: (r: HoursRow) => number | null) => rows.reduce<number | null>((a, r) => (f(r) === null ? a : (a ?? 0) + (f(r) as number)), null);
  const wagesKnown = input.rates !== null && rows.every((r) => r.wages !== null);
  const status = covered.length === 0 ? "unavailable" : missing.length > 0 || rows.some((r) => r.open > 0) ? "incomplete" : "complete";
  return {
    status,
    rows,
    exceptions,
    covered: covered.map((s) => s.shopName),
    missing,
    totals: {
      pos: rows.reduce((a, r) => a + (r.pos ?? 0), 0),
      timecards: anyTimecards ? sum((r) => r.timecards) : null,
      timecardsAll: input.timecards.size === 0 ? null : [...input.timecards.values()].reduce((a, byShop) => a + [...byShop.values()].reduce((b, m) => b + m, 0), 0),
      payRun: input.payRun ? sum((r) => r.payRun) : null,
      wages: wagesKnown ? rows.reduce((a, r) => a + (r.wages ?? 0n), 0n) : null,
    },
  };
}

const diffText = (m: number) => `${m > 0 ? "POS higher by" : "POS lower by"} ${hoursText(Math.abs(m))}`;
const isOneWeek = (p: Period) => (Date.parse(p.to) - Date.parse(p.from)) / DAY === 6;

/** Wages estimate: hours × rate, minutes past 40 at 1.5× when the period is one week. Rounded half up to the cent. */
export function wagesFor(minutes: number, rate: bigint, p: Period): bigint {
  const overtime = isOneWeek(p) ? Math.max(0, minutes - 40 * 60) : 0;
  const regular = minutes - overtime;
  const tenths = BigInt(regular) * rate * 10n + BigInt(overtime) * rate * 15n; // cents × minutes × 10
  return (tenths + 300n) / 600n;
}

/**
 * The pay run to compare with: one whose period is exactly this period (its total hours), or one of whose
 * weeks is (that week's hours). Otherwise a note about the nearest one, so the person knows which week to ask for.
 */
export function payRunFor(
  p: Period,
  runs: readonly { periodStart: string; periodEnd: string; status: "DRAFT" | "APPROVED"; lines: readonly { employeeId: string; weekHours: readonly number[]; regularHours: number; overtimeHours: number }[] }[],
): { run: HoursInput["payRun"]; note: string | null } {
  for (const r of runs) {
    const label = `${r.status === "DRAFT" ? "draft " : ""}pay run ${fmtDay(r.periodStart)} to ${fmtDay(r.periodEnd)}`;
    if (r.periodStart === p.from && r.periodEnd === p.to) {
      return { run: { label, status: r.status, hours: new Map(r.lines.map((l) => [l.employeeId, l.regularHours + l.overtimeHours])) }, note: null };
    }
    for (let i = 0; addDays(r.periodStart, 7 * i) <= r.periodEnd; i++) {
      if (addDays(r.periodStart, 7 * i) === p.from && addDays(r.periodStart, 7 * i + 6) === p.to) {
        return { run: { label: `${label}, week ${i + 1}`, status: r.status, hours: new Map(r.lines.map((l) => [l.employeeId, l.weekHours[i] ?? 0])) }, note: null };
      }
    }
  }
  const near = runs.find((r) => r.periodStart <= p.to && r.periodEnd >= p.from);
  if (!near) return { run: null, note: null };
  const weekStarts = new Date(`${near.periodStart}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return {
    run: null,
    note: `The ${near.status === "DRAFT" ? "draft " : ""}pay run ${fmtDay(near.periodStart)} to ${fmtDay(near.periodEnd)} counts weeks from ${weekStarts}, so it isn't compared with this period: ask for ${near.periodStart} to ${near.periodEnd} to check it.`,
  };
}
