import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { addDays, weekStart } from "@/modules/finance/flash";
import { dayText } from "@/modules/payroll/payroll-data";
import { employedDuring } from "@/modules/payroll/pay-runs";
import { offerProblem, overlaps, shiftLabel, SWAP_DAYS_AHEAD, takeProblem, type DatedShift } from "./swaps";
import { localTime } from "./time-clock";
import { tabletPerson } from "./time-clock-data";

// The database side of shift swaps (rules in swaps.ts). Tablet functions take the clock code and
// the PIN every time (no one is signed in there) and only act for the person whose PIN it is.
// Managers approve or decline from the Schedule page.

const day = (d: string) => new Date(`${d}T00:00:00Z`);
const datedOf = (r: { date: Date; startMinute: number; endMinute: number; breakMinutes: number }): DatedShift => ({ date: dayText(r.date), start: r.startMinute, end: r.endMinute, breakMinutes: r.breakMinutes });

async function publishedWeeks(locationIds: string[], from: string, to: string): Promise<Set<string>> {
  const weeks = await db.scheduleWeek.findMany({ where: { locationId: { in: locationIds }, weekStart: { gte: day(weekStart(from)), lte: day(to) }, publishedAt: { not: null } }, select: { locationId: true, weekStart: true } });
  return new Set(weeks.map((w) => `${w.locationId}|${dayText(w.weekStart)}`));
}

export type TabletSchedule = {
  shifts: { id: string; label: string; shop: string; offered: boolean; canOffer: boolean }[];
  mine: { id: string; label: string; status: string; with: string | null; canWithdraw: boolean }[];
  open: { id: string; label: string; from: string; canTake: boolean; why: string | null }[];
};

/** What the tablet shows after a PIN: their published shifts for two weeks, their swaps, and shifts coworkers offer at this shop. */
export async function tabletSchedule(token: string, typed: string, now = new Date()): Promise<{ error: string } | TabletSchedule> {
  const who = await tabletPerson(token, typed, now);
  if ("error" in who) return who;
  const { clock, person } = who;
  const { date: today, minute } = localTime(now, clock.timeZone);
  const until = addDays(today, SWAP_DAYS_AHEAD);
  const [own, swaps, open, me] = await Promise.all([
    db.shift.findMany({
      where: { employeeId: person.id, entityId: clock.entityId, kind: "SCHEDULED", date: { gte: day(today), lte: day(until) } },
      orderBy: [{ date: "asc" }, { startMinute: "asc" }],
      include: { location: { select: { name: true } } },
    }),
    db.shiftSwap.findMany({
      where: { entityId: clock.entityId, OR: [{ fromEmployeeId: person.id }, { toEmployeeId: person.id }], status: { in: ["OFFERED", "TAKEN"] } },
      orderBy: { date: "asc" },
      include: { fromEmployee: { select: { firstName: true } }, toEmployee: { select: { firstName: true } } },
    }),
    db.shiftSwap.findMany({
      where: { locationId: clock.locationId, status: "OFFERED", fromEmployeeId: { not: person.id }, date: { gte: day(today) } },
      orderBy: [{ date: "asc" }, { startMinute: "asc" }],
      include: { fromEmployee: { select: { firstName: true } } },
    }),
    db.employee.findUnique({ where: { id: person.id }, select: { hiredOn: true, terminatedOn: true } }),
  ]);
  const published = await publishedWeeks([...new Set(own.map((s) => s.locationId))], today, until);
  const visible = own.filter((s) => published.has(`${s.locationId}|${weekStart(dayText(s.date))}`));
  const offeredKey = new Set(swaps.filter((s) => s.fromEmployeeId === person.id).map((s) => `${s.locationId}|${dayText(s.date)}|${s.startMinute}`));
  const takerShifts = own.map(datedOf);
  return {
    shifts: visible.map((s) => {
      const d = datedOf(s);
      const offered = offeredKey.has(`${s.locationId}|${d.date}|${s.startMinute}`);
      return { id: s.id, label: shiftLabel(d), shop: s.location.name, offered, canOffer: !offered && offerProblem(d, today, minute, true) === null };
    }),
    mine: swaps.map((s) => {
      const offeredByMe = s.fromEmployeeId === person.id;
      return {
        id: s.id,
        label: shiftLabel(datedOf(s)),
        status: offeredByMe ? (s.status === "OFFERED" ? "Offered, nobody has taken it yet" : `${s.toEmployee?.firstName ?? "Someone"} took it: waiting for a manager`) : `You took it from ${s.fromEmployee.firstName}: waiting for a manager`,
        with: offeredByMe ? (s.toEmployee?.firstName ?? null) : s.fromEmployee.firstName,
        canWithdraw: true,
      };
    }),
    open: open.map((s) => {
      const d = datedOf(s);
      const employed = !!me && employedDuring({ hiredOn: dayText(me.hiredOn), terminatedOn: me.terminatedOn ? dayText(me.terminatedOn) : null }, d.date, d.date);
      const why = takeProblem({ offer: d, offeredBy: s.fromEmployeeId, taker: person.id, employed, takerShifts, today, nowMinute: minute });
      return { id: s.id, label: shiftLabel(d), from: s.fromEmployee.firstName, canTake: why === null, why };
    }),
  };
}

/** Offers one of the person's own upcoming shifts (published week). */
export async function offerShift(token: string, typed: string, shiftId: string, now = new Date()): Promise<{ error: string } | { message: string }> {
  const who = await tabletPerson(token, typed, now);
  if ("error" in who) return who;
  const { clock, person } = who;
  const { date: today, minute } = localTime(now, clock.timeZone);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`swap:${clock.entityId}`}))`;
    const s = await tx.shift.findFirst({ where: { id: shiftId, employeeId: person.id, entityId: clock.entityId, kind: "SCHEDULED" } });
    if (!s) return { error: "That shift wasn't found. Enter your PIN again." };
    const d = datedOf(s);
    const week = await tx.scheduleWeek.findUnique({ where: { locationId_weekStart: { locationId: s.locationId, weekStart: day(weekStart(d.date)) } }, select: { publishedAt: true } });
    const problem = offerProblem(d, today, minute, !!week?.publishedAt);
    if (problem) return { error: problem };
    const already = await tx.shiftSwap.findFirst({ where: { fromEmployeeId: person.id, locationId: s.locationId, date: s.date, startMinute: s.startMinute, status: { in: ["OFFERED", "TAKEN"] } } });
    if (already) return { error: "You've already offered that shift." };
    const swap = await tx.shiftSwap.create({
      data: { entityId: clock.entityId, locationId: s.locationId, date: s.date, startMinute: s.startMinute, endMinute: s.endMinute, breakMinutes: s.breakMinutes, fromEmployeeId: person.id },
    });
    await recordAudit(tx, { organizationId: clock.entity.organizationId, actorId: null, action: "create", objectType: "ShiftSwap", objectId: swap.id, after: { from: person.id, date: d.date, start: d.start, end: d.end, timeClockId: clock.id } });
    return { message: `Offered: ${shiftLabel(d)}. A coworker can take it here; a manager approves before it changes.` };
  });
}

/** Takes a shift a coworker offered at this shop. */
export async function takeOffer(token: string, typed: string, swapId: string, now = new Date()): Promise<{ error: string } | { message: string }> {
  const who = await tabletPerson(token, typed, now);
  if ("error" in who) return who;
  const { clock, person } = who;
  const { date: today, minute } = localTime(now, clock.timeZone);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`swap:${clock.entityId}`}))`;
    const swap = await tx.shiftSwap.findFirst({ where: { id: swapId, locationId: clock.locationId, status: "OFFERED" } });
    if (!swap) return { error: "That shift isn't on offer any more." };
    const d = datedOf(swap);
    const [me, mine] = await Promise.all([
      tx.employee.findFirst({ where: { id: person.id, entityId: clock.entityId }, select: { hiredOn: true, terminatedOn: true } }),
      tx.shift.findMany({ where: { employeeId: person.id, kind: "SCHEDULED", date: { gte: day(addDays(d.date, -1)), lte: day(addDays(d.date, 1)) } } }),
    ]);
    const employed = !!me && employedDuring({ hiredOn: dayText(me.hiredOn), terminatedOn: me.terminatedOn ? dayText(me.terminatedOn) : null }, d.date, d.date);
    const problem = takeProblem({ offer: d, offeredBy: swap.fromEmployeeId, taker: person.id, employed, takerShifts: mine.map(datedOf), today, nowMinute: minute });
    if (problem) return { error: problem };
    await tx.shiftSwap.update({ where: { id: swap.id }, data: { status: "TAKEN", toEmployeeId: person.id, takenAt: now } });
    await recordAudit(tx, { organizationId: clock.entity.organizationId, actorId: null, action: "update", objectType: "ShiftSwap", objectId: swap.id, after: { takenBy: person.id, timeClockId: clock.id } });
    return { message: `You took ${shiftLabel(d)}. It's yours once a manager approves.` };
  });
}

/** Withdraws: the person who offered takes it back, or the person who took it lets it go (back on offer). */
export async function withdrawSwap(token: string, typed: string, swapId: string, now = new Date()): Promise<{ error: string } | { message: string }> {
  const who = await tabletPerson(token, typed, now);
  if ("error" in who) return who;
  const { clock, person } = who;
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`swap:${clock.entityId}`}))`;
    const swap = await tx.shiftSwap.findFirst({ where: { id: swapId, entityId: clock.entityId, status: { in: ["OFFERED", "TAKEN"] }, OR: [{ fromEmployeeId: person.id }, { toEmployeeId: person.id }] } });
    if (!swap) return { error: "That swap wasn't found." };
    const offeredByMe = swap.fromEmployeeId === person.id;
    await tx.shiftSwap.update({ where: { id: swap.id }, data: offeredByMe ? { status: "WITHDRAWN" } : { status: "OFFERED", toEmployeeId: null, takenAt: null } });
    await recordAudit(tx, { organizationId: clock.entity.organizationId, actorId: null, action: "update", objectType: "ShiftSwap", objectId: swap.id, after: { withdrawnBy: person.id, timeClockId: clock.id } });
    return { message: offeredByMe ? "Your offer is withdrawn: the shift stays yours." : "You let it go: it's on offer again." };
  });
}

// ─── Managers ────────────────────────────────────────────────────────────────

/** Swaps waiting at a shop (taken ones first), for the Schedule page. */
export async function swapsForShop(organizationId: string, locationId: string, today: string) {
  const rows = await db.shiftSwap.findMany({
    where: { locationId, status: { in: ["OFFERED", "TAKEN"] }, date: { gte: day(today) }, fromEmployee: { entity: { organizationId } } },
    orderBy: [{ status: "desc" }, { date: "asc" }, { startMinute: "asc" }],
    include: { fromEmployee: { select: { firstName: true, lastName: true } }, toEmployee: { select: { firstName: true, lastName: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    label: shiftLabel(datedOf(r)),
    from: `${r.fromEmployee.firstName} ${r.fromEmployee.lastName}`,
    to: r.toEmployee ? `${r.toEmployee.firstName} ${r.toEmployee.lastName}` : null,
  }));
}

/** Approves (the shift moves to the person who took it) or declines a taken swap. */
export async function decideSwap(ctx: MemberContext, swapId: string, approve: boolean): Promise<{ error: string } | { message: string }> {
  return db.$transaction(async (tx) => {
    const swap = await tx.shiftSwap.findFirst({ where: { id: swapId, fromEmployee: { entity: { organizationId: ctx.organization.id } } } });
    if (!swap) return { error: "That swap wasn't found." };
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`swap:${swap.entityId}`}))`;
    const fresh = await tx.shiftSwap.findUniqueOrThrow({ where: { id: swap.id } });
    if (fresh.status !== "TAKEN" && !(fresh.status === "OFFERED" && !approve)) return { error: "Only a taken shift can be approved." };
    const d = datedOf(fresh);
    const audit = (after: Record<string, string>) => recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: approve ? "approve" : "reject", objectType: "ShiftSwap", objectId: fresh.id, after });
    if (!approve) {
      await tx.shiftSwap.update({ where: { id: fresh.id }, data: { status: "DECLINED", decidedById: ctx.user.id, decidedAt: new Date() } });
      await audit({ status: "DECLINED" });
      return { message: `Declined: ${shiftLabel(d)} stays as scheduled.` };
    }
    const shift = await tx.shift.findFirst({ where: { employeeId: fresh.fromEmployeeId, locationId: fresh.locationId, kind: "SCHEDULED", date: fresh.date, startMinute: fresh.startMinute, endMinute: fresh.endMinute } });
    if (!shift) {
      await tx.shiftSwap.update({ where: { id: fresh.id }, data: { status: "CANCELED", decidedById: ctx.user.id, decidedAt: new Date() } });
      await audit({ status: "CANCELED" });
      return { error: "That shift isn't on the schedule any more (the week was changed), so the swap is cancelled." };
    }
    const taker = await tx.employee.findFirst({ where: { id: fresh.toEmployeeId!, entityId: fresh.entityId }, select: { hiredOn: true, terminatedOn: true, firstName: true } });
    if (!taker || !employedDuring({ hiredOn: dayText(taker.hiredOn), terminatedOn: taker.terminatedOn ? dayText(taker.terminatedOn) : null }, d.date, d.date)) return { error: "The person who took it isn't on the staff that day." };
    const theirs = await tx.shift.findMany({ where: { employeeId: fresh.toEmployeeId!, kind: "SCHEDULED", date: { gte: day(addDays(d.date, -1)), lte: day(addDays(d.date, 1)) } } });
    if (theirs.some((s) => overlaps(d, datedOf(s)))) return { error: `${taker.firstName} now works at that time, so this can't be approved. Decline it instead.` };
    await tx.shift.update({ where: { id: shift.id }, data: { employeeId: fresh.toEmployeeId! } });
    await tx.scheduleWeek.upsert({
      where: { locationId_weekStart: { locationId: fresh.locationId, weekStart: day(weekStart(d.date)) } },
      create: { locationId: fresh.locationId, weekStart: day(weekStart(d.date)), savedAt: new Date() },
      update: { savedAt: new Date() },
    });
    await tx.shiftSwap.update({ where: { id: fresh.id }, data: { status: "APPROVED", decidedById: ctx.user.id, decidedAt: new Date() } });
    await audit({ status: "APPROVED", shift: shift.id, to: fresh.toEmployeeId! });
    return { message: `Approved: ${shiftLabel(d)} is now ${taker.firstName}'s. Publish the week again to let staff know.` };
  });
}
