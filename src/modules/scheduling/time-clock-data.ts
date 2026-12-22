import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { appKey } from "@/lib/secret-box";
import type { MemberContext } from "@/lib/session";
import { isTimeZone } from "@/modules/finance/toast-api";
import { weekStart } from "@/modules/finance/flash";
import {
  actionLabels,
  actionsFor,
  afterWrongPin,
  clockText,
  endBreak,
  isClockToken,
  isLocked,
  isMissed,
  localTime,
  newClockToken,
  pinDigest,
  punchShift,
  punchState,
  readPin,
  tokenDigest,
  type ClockAction,
  type PunchState,
} from "./time-clock";

// The database side of the time clock (rules in time-clock.ts). The tablet has no signed-in
// person: everything it does starts from the clock link's code, and then the employee's PIN.

/** Key for PIN digests. Changing BETTER_AUTH_SECRET means setting everyone's PIN again. */
const pinKey = () => appKey("time-clock-pin");
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);

// ─── Set-up (signed in, admins and owners) ───────────────────────────────────

/** Adds a time clock for a shop; the link's code is returned once and never stored. */
export async function createTimeClock(
  ctx: MemberContext,
  locationId: string,
  name: string,
  timeZone: string,
): Promise<{ error: string } | { token: string }> {
  const shop = await db.location.findFirst({
    where: { id: locationId, archivedAt: null, entity: { organizationId: ctx.organization.id } },
    select: { id: true, entityId: true },
  });
  if (!shop) return { error: "Choose a shop." };
  const label = name.trim().slice(0, 60);
  if (!label) return { error: "Give the clock a name, like \"Front counter tablet\"." };
  if (!isTimeZone(timeZone)) return { error: "Choose the shop's time zone." };
  const token = newClockToken();
  await db.$transaction(async (tx) => {
    const clock = await tx.timeClock.create({
      data: { entityId: shop.entityId, locationId: shop.id, name: label, timeZone, tokenDigest: tokenDigest(token), createdById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "TimeClock",
      objectId: clock.id,
      after: { name: label, locationId: shop.id, timeZone },
    });
  });
  return { token };
}

/** Turns a clock off: its link stops working. */
export async function revokeTimeClock(ctx: MemberContext, clockId: string): Promise<{ error: string } | { done: true }> {
  const clock = await db.timeClock.findFirst({
    where: { id: clockId, revokedAt: null, entity: { organizationId: ctx.organization.id } },
    select: { id: true, name: true },
  });
  if (!clock) return { error: "That time clock wasn't found or is already off." };
  await db.$transaction(async (tx) => {
    await tx.timeClock.update({ where: { id: clock.id }, data: { revokedAt: new Date() } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "archive",
      objectType: "TimeClock",
      objectId: clock.id,
      after: { name: clock.name, turnedOff: true },
    });
  });
  return { done: true };
}

/** Sets (or with null removes) an employee's PIN. The PIN itself is never stored or audited. */
export async function setClockPin(
  ctx: MemberContext,
  employeeId: string,
  typed: string | null,
): Promise<{ error: string } | { done: "set" | "removed" }> {
  const employee = await db.employee.findFirst({
    where: { id: employeeId, entity: { organizationId: ctx.organization.id } },
    select: { id: true, entityId: true, clockPin: { select: { id: true } } },
  });
  if (!employee) return { error: "That person wasn't found." };
  if (typed === null) {
    if (!employee.clockPin) return { done: "removed" };
    await db.$transaction(async (tx) => {
      await tx.timeClockPin.delete({ where: { employeeId: employee.id } });
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "TimeClockPin", objectId: employee.id, after: { pin: "removed" } });
    });
    return { done: "removed" };
  }
  const read = readPin(typed);
  if ("error" in read) return read;
  const digest = pinDigest(read.pin, pinKey(), employee.entityId);
  const taken = await db.timeClockPin.findFirst({ where: { entityId: employee.entityId, digest, NOT: { employeeId: employee.id } }, select: { id: true } });
  if (taken) return { error: "Someone else at this company has that PIN. Choose another." };
  await db.$transaction(async (tx) => {
    await tx.timeClockPin.upsert({
      where: { employeeId: employee.id },
      create: { entityId: employee.entityId, employeeId: employee.id, digest, setById: ctx.user.id },
      update: { digest, setAt: new Date(), setById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "TimeClockPin",
      objectId: employee.id,
      after: { pin: employee.clockPin ? "changed" : "set" },
    });
  });
  return { done: "set" };
}

/** A shop's clocks, who is clocked in there now, and clock-ins forgotten in the last 14 days. */
export async function timeClockOverview(entityId: string, locationId: string, now = new Date()) {
  const clocks = await db.timeClock.findMany({
    where: { entityId, locationId, revokedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, timeZone: true, createdAt: true, lastUsedAt: true, lockedUntil: true },
  });
  const zone = clocks[0]?.timeZone ?? "UTC";
  const person = { select: { firstName: true, lastName: true } } as const;
  const open = await db.timePunch.findMany({
    where: { locationId, outAt: null, missed: false },
    orderBy: { inAt: "asc" },
    select: { id: true, inAt: true, breakStartedAt: true, breakMinutes: true, employee: person, timeClock: { select: { timeZone: true } } },
  });
  const since = new Date(now.getTime() - 14 * 86_400_000);
  const forgotten = await db.timePunch.findMany({
    where: { locationId, outAt: null, inAt: { gte: since } },
    orderBy: { inAt: "desc" },
    select: { id: true, inAt: true, missed: true, breakStartedAt: true, breakMinutes: true, employee: person, timeClock: { select: { timeZone: true } } },
  });
  const when = (p: { inAt: Date; timeClock: { timeZone: string } | null }) => {
    const t = localTime(p.inAt, p.timeClock?.timeZone ?? zone);
    return { date: t.date, time: clockText(t.minute) };
  };
  const name = (p: { employee: { firstName: string; lastName: string } }) => `${p.employee.firstName} ${p.employee.lastName}`;
  return {
    clocks,
    clockedIn: open.filter((p) => !isMissed(p, now)).map((p) => ({ id: p.id, name: name(p), ...when(p), onBreak: p.breakStartedAt !== null })),
    forgotten: forgotten.filter((p) => p.missed || isMissed(p, now)).map((p) => ({ id: p.id, name: name(p), ...when(p) })),
  };
}

/** Which of these employees have a PIN, and since when. */
export async function pinsSet(employeeIds: string[]): Promise<Map<string, Date>> {
  const rows = await db.timeClockPin.findMany({ where: { employeeId: { in: employeeIds } }, select: { employeeId: true, setAt: true } });
  return new Map(rows.map((r) => [r.employeeId, r.setAt]));
}

// ─── The tablet (no one signed in) ───────────────────────────────────────────

/** The clock a link code opens, or null (unknown, turned off, or not a code at all). */
export async function clockForToken(token: string) {
  if (!isClockToken(token)) return null;
  return db.timeClock.findFirst({
    where: { tokenDigest: tokenDigest(token), revokedAt: null, location: { archivedAt: null } },
    select: {
      id: true,
      name: true,
      timeZone: true,
      entityId: true,
      locationId: true,
      failedPins: true,
      lockedUntil: true,
      location: { select: { name: true } },
      entity: { select: { name: true, organizationId: true } },
    },
  });
}
type Clock = NonNullable<Awaited<ReturnType<typeof clockForToken>>>;

const GONE = "This time clock is turned off. Ask a manager for the new link.";
const WRONG = "That PIN didn't match anyone. Try again.";

function lockedMessage(until: Date, now: Date): string {
  const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  return `Too many wrong PINs. The clock is locked for ${minutes} more minute${minutes === 1 ? "" : "s"}.`;
}

/** The employee a PIN belongs to at the clock's company (employed today), counting wrong PINs. */
async function personFor(clock: Clock, typed: string, now: Date): Promise<{ error: string } | { id: string; firstName: string }> {
  if (isLocked(clock.lockedUntil, now)) return { error: lockedMessage(clock.lockedUntil!, now) };
  const pin = /^\d{4,6}$/.test(typed.trim()) ? typed.trim() : null;
  const found = pin
    ? await db.timeClockPin.findUnique({
        where: { entityId_digest: { entityId: clock.entityId, digest: pinDigest(pin, pinKey(), clock.entityId) } },
        select: { employee: { select: { id: true, firstName: true, hiredOn: true, terminatedOn: true } } },
      })
    : null;
  const today = localTime(now, clock.timeZone).date;
  const employee = found?.employee;
  const employed = employee && dayText(employee.hiredOn) <= today && (!employee.terminatedOn || dayText(employee.terminatedOn) >= today);
  if (!employee || !employed) {
    const next = afterWrongPin(clock.failedPins, now);
    await db.timeClock.update({ where: { id: clock.id }, data: next });
    return { error: next.lockedUntil ? lockedMessage(next.lockedUntil, now) : WRONG };
  }
  if (clock.failedPins > 0) await db.timeClock.update({ where: { id: clock.id }, data: { failedPins: 0 } });
  return { id: employee.id, firstName: employee.firstName };
}

export type ClockGreeting = { firstName: string; state: PunchState; since: string | null; actions: ClockAction[] };

/** After the PIN: who it is, where they are (in, on a break, out) and the buttons they get. */
export async function greet(token: string, typed: string, now = new Date()): Promise<{ error: string } | ClockGreeting> {
  const clock = await clockForToken(token);
  if (!clock) return { error: GONE };
  const person = await personFor(clock, typed, now);
  if ("error" in person) return person;
  const open = await db.timePunch.findFirst({ where: { employeeId: person.id, outAt: null, missed: false }, orderBy: { inAt: "desc" } });
  const state = punchState(open, now);
  const since = open && state !== "out" ? clockText(localTime(state === "break" ? open.breakStartedAt! : open.inAt, clock.timeZone).minute) : null;
  return { firstName: person.firstName, state, since, actions: actionsFor(state) };
}

/** Clocks in, starts or ends a break, or clocks out. Clocking out makes the worked shift. */
export async function punch(token: string, typed: string, action: ClockAction, now = new Date()): Promise<{ error: string } | { message: string }> {
  const clock = await clockForToken(token);
  if (!clock) return { error: GONE };
  const person = await personFor(clock, typed, now);
  if ("error" in person) return person;
  const time = clockText(localTime(now, clock.timeZone).minute);

  return db.$transaction(async (tx) => {
    // One person at a time: two quick taps (or two tablets) can't make two clock-ins.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`punch:${person.id}`}))`;
    let open = await tx.timePunch.findFirst({ where: { employeeId: person.id, outAt: null, missed: false }, orderBy: { inAt: "desc" } });
    if (open && isMissed(open, now)) {
      await tx.timePunch.update({ where: { id: open.id }, data: { missed: true } });
      open = null;
    }
    const state = punchState(open, now);
    if (!actionsFor(state).includes(action)) {
      const where = state === "out" ? "You're not clocked in." : state === "in" ? "You're already clocked in." : "You're on a break.";
      return { error: `${where} Enter your PIN again to see your choices.` };
    }
    const audit = (objectId: string, after: Record<string, string | number | null>) =>
      recordAudit(tx, {
        organizationId: clock.entity.organizationId,
        actorId: null,
        action: action === "in" ? "create" : "update",
        objectType: "TimePunch",
        objectId,
        after: { employeeId: person.id, timeClockId: clock.id, did: actionLabels[action], ...after },
      });
    await tx.timeClock.update({ where: { id: clock.id }, data: { lastUsedAt: now } });

    if (action === "in") {
      const created = await tx.timePunch.create({
        data: { entityId: clock.entityId, locationId: clock.locationId, employeeId: person.id, timeClockId: clock.id, inAt: now },
      });
      await audit(created.id, { at: now.toISOString() });
      return { message: `Clocked in at ${time}. Have a good shift, ${person.firstName}!` };
    }
    const current = open!;
    if (action === "break-start") {
      await tx.timePunch.update({ where: { id: current.id }, data: { breakStartedAt: now } });
      await audit(current.id, { at: now.toISOString() });
      return { message: `Break started at ${time}, ${person.firstName}. Clock back in with "End break".` };
    }
    if (action === "break-end") {
      const breakMinutes = endBreak(current, now);
      await tx.timePunch.update({ where: { id: current.id }, data: { breakStartedAt: null, breakMinutes } });
      await audit(current.id, { at: now.toISOString(), breakMinutes });
      return { message: `Break ended at ${time}. Welcome back, ${person.firstName}.` };
    }

    // Clocking out.
    const made = punchShift(current, now, clock.timeZone);
    if ("error" in made) {
      await tx.timePunch.update({ where: { id: current.id }, data: { outAt: now, breakStartedAt: null } });
      await audit(current.id, { at: now.toISOString(), shift: "none (under a minute)" });
      return { message: `Clocked out at ${time}. That was under a minute, so no timecard was made.` };
    }
    const shift = await tx.shift.create({
      data: {
        kind: "WORKED",
        entityId: current.entityId,
        locationId: current.locationId,
        employeeId: person.id,
        date: day(made.date),
        startMinute: made.shift.start,
        endMinute: made.shift.end,
        breakMinutes: made.shift.breakMinutes,
      },
    });
    await tx.timePunch.update({
      where: { id: current.id },
      data: { outAt: now, breakStartedAt: null, breakMinutes: made.shift.breakMinutes, shiftId: shift.id },
    });
    // The week's timecards changed: they need approving (again) before a pay run uses them.
    const monday = day(weekStart(made.date));
    const saved = { timecardsSavedAt: now, timecardsApprovedAt: null, timecardsApprovedById: null };
    await tx.scheduleWeek.upsert({
      where: { locationId_weekStart: { locationId: current.locationId, weekStart: monday } },
      create: { locationId: current.locationId, weekStart: monday, ...saved },
      update: saved,
    });
    await audit(current.id, { at: now.toISOString(), shiftId: shift.id, date: made.date, minutes: made.shift.end - made.shift.start - made.shift.breakMinutes });
    const worked = made.shift.end - made.shift.start - made.shift.breakMinutes;
    const hours = `${Math.floor(worked / 60)} h ${String(worked % 60).padStart(2, "0")} min`;
    return { message: `Clocked out at ${time}: ${hours} worked. Thanks, ${person.firstName}!` };
  });
}

/** For other tablet features (shift swaps): the clock a code opens and the person a PIN belongs to, with the same lock rules. */
export async function tabletPerson(token: string, typed: string, now = new Date()): Promise<{ error: string } | { clock: Clock; person: { id: string; firstName: string } }> {
  const clock = await clockForToken(token);
  if (!clock) return { error: GONE };
  const person = await personFor(clock, typed, now);
  if ("error" in person) return person;
  return { clock, person };
}
