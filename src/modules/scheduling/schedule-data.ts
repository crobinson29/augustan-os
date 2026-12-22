import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { ShiftKind } from "@/generated/prisma/enums";
import type { MemberContext } from "@/lib/session";
import { budgetForPeriod } from "@/modules/finance/budgets";
import { budgetAmountsFor } from "@/modules/finance/budget-data";
import { dailyFigures } from "@/modules/finance/flash-data";
import { profitAndLoss } from "@/modules/finance/reports";
import { dayText } from "@/modules/payroll/payroll-data";
import { employedDuring } from "@/modules/payroll/pay-runs";
import {
  addDays,
  checkSchedule,
  copyWeek,
  costShifts,
  forecastFor,
  laborByDay,
  parseCell,
  weekDays,
  type EmployeeInfo,
  type PlannedShift,
} from "./schedule";
import { timecardsFromSchedule } from "./timecards";
import { availabilityProblems } from "./availability";
import { availabilityFor } from "./availability-data";

const day = (d: string) => new Date(`${d}T00:00:00Z`);

type ShiftRow = { employeeId: string; locationId: string; date: Date; startMinute: number; endMinute: number; breakMinutes: number };

function planned(r: ShiftRow): PlannedShift {
  return { employeeId: r.employeeId, locationId: r.locationId, date: dayText(r.date), start: r.startMinute, end: r.endMinute, breakMinutes: r.breakMinutes };
}

/** Pay history for the given people, as rateOn reads it. */
async function peopleInfo(ids: string[]): Promise<Map<string, EmployeeInfo & { jobTitle: string; locationId: string }>> {
  const rows = await db.employee.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      jobTitle: true,
      locationId: true,
      payChanges: { select: { kind: true, effectiveOn: true, newRate: true, createdAt: true } },
    },
  });
  return new Map(
    rows.map((e) => [
      e.id,
      {
        id: e.id,
        name: `${e.firstName} ${e.lastName}`,
        jobTitle: e.jobTitle,
        locationId: e.locationId,
        history: e.payChanges.map((c) => ({ kind: c.kind, effectiveOn: dayText(c.effectiveOn), newRate: c.newRate, createdAt: c.createdAt })),
      },
    ]),
  );
}

/** Everyone whose home shop this is and who works there some day of the week, plus anyone with shifts here. */
async function weekPeople(entityId: string, locationId: string, first: string, shiftIds: string[]) {
  const last = addDays(first, 6);
  const home = await db.employee.findMany({
    where: { entityId, locationId },
    select: { id: true, hiredOn: true, terminatedOn: true },
  });
  const ids = new Set(home.filter((e) => employedDuring({ hiredOn: dayText(e.hiredOn), terminatedOn: e.terminatedOn ? dayText(e.terminatedOn) : null }, first, last)).map((e) => e.id));
  for (const id of shiftIds) ids.add(id);
  const info = await peopleInfo([...ids]);
  return [...info.values()].sort(
    (a, b) => Number(b.locationId === locationId) - Number(a.locationId === locationId) || managerFirst(a.jobTitle) - managerFirst(b.jobTitle) || a.name.localeCompare(b.name),
  );
}

const managerFirst = (title: string) => (/manager/i.test(title) ? 0 : 1);

/** Net sales per day for one shop (last year, for the forecast) and its budget per day. */
async function salesForecast(entityId: string, locationId: string, days: string[]) {
  const from = addDays(days[0], -364);
  const to = addDays(days.at(-1)!, -364);
  const [daily, budget] = await Promise.all([
    dailyFigures(entityId, from, to),
    budgetAmountsFor({ entityIds: [entityId], from: days[0], to: days.at(-1)!, shop: locationId }),
  ]);
  const lastYear = new Map([...(daily.get(locationId) ?? new Map()).entries()].map(([d, f]) => [d, f.netSales as bigint]));
  const own = budget.filter((b) => b.locationId === locationId && (b.group === "REVENUE" || b.group === "CONTRA_REVENUE"));
  const budgetForDay = (d: string) => (own.length ? profitAndLoss(budgetForPeriod(own, d, d)).netSales.total : null);
  return days.map((d) => ({ date: d, forecast: forecastFor(d, lastYear, budgetForDay) }));
}

/** Everything the schedule page shows for one shop and week (Monday `first`). */
export async function loadWeek(entityId: string, locationId: string, first: string, extraIds: string[] = [], kind: ShiftKind = "SCHEDULED") {
  const days = weekDays(first);
  const last = days[6];
  const here = await db.shift.findMany({
    where: { locationId, kind, date: { gte: day(first), lte: day(last) } },
    orderBy: [{ date: "asc" }, { startMinute: "asc" }],
  });
  const people = await weekPeople(entityId, locationId, first, [...new Set([...here.map((s) => s.employeeId), ...extraIds])]);
  const elsewhere = await db.shift.findMany({
    where: { employeeId: { in: people.map((p) => p.id) }, kind, locationId: { not: locationId }, date: { gte: day(first), lte: day(last) } },
    include: { location: { select: { name: true, code: true } } },
  });
  const shifts = here.map(planned);
  const all = [...shifts, ...elsewhere.map(planned)];
  // Overtime counts all shops together, so cost everything and keep this shop's shifts.
  const costs = costShifts(all, people).filter((c) => c.locationId === locationId);
  const [week, forecast, avail] = await Promise.all([
    db.scheduleWeek.findUnique({ where: { locationId_weekStart: { locationId, weekStart: day(first) } } }),
    salesForecast(entityId, locationId, days),
    kind === "SCHEDULED" ? availabilityFor(people.map((p) => p.id), first, last) : Promise.resolve(null),
  ]);
  const unavailable = avail ? availabilityProblems(shifts, new Map(people.map((p) => [p.id, p.name])), avail.availability, avail.timeOff) : [];
  return {
    days,
    people,
    shifts,
    elsewhere: elsewhere.map((s) => ({ ...planned(s), shop: s.location.code ?? s.location.name })),
    costs,
    labor: laborByDay(costs, days),
    forecast,
    problems: [...checkSchedule(all, people, first), ...unavailable],
    week: week
      ? {
          savedAt: week.savedAt,
          publishedAt: week.publishedAt,
          timecardsSavedAt: week.timecardsSavedAt,
          timecardsApprovedAt: week.timecardsApprovedAt,
        }
      : null,
  };
}

/** Reads the grid's cells (`c_<employeeId>_<date>`) into shifts; the first unreadable cell is an error. */
export function readGrid(
  cells: Map<string, string>,
  people: readonly { id: string; name: string }[],
  days: readonly string[],
  locationId: string,
): { shifts: PlannedShift[] } | { error: string } {
  const shifts: PlannedShift[] = [];
  for (const p of people) {
    for (const d of days) {
      const read = parseCell(cells.get(`c_${p.id}_${d}`) ?? "");
      if ("error" in read) return { error: `${p.name}, ${d}: ${read.error}` };
      for (const s of read.shifts) shifts.push({ ...s, employeeId: p.id, date: d, locationId });
    }
  }
  return { shifts };
}

async function replaceWeek(
  ctx: MemberContext,
  entityId: string,
  locationId: string,
  first: string,
  shifts: PlannedShift[],
  action: string,
  kind: ShiftKind = "SCHEDULED",
) {
  const last = addDays(first, 6);
  await db.$transaction(async (tx) => {
    const removed = await tx.shift.deleteMany({ where: { locationId, kind, date: { gte: day(first), lte: day(last) } } });
    if (shifts.length) {
      await tx.shift.createMany({
        data: shifts.map((s) => ({
          kind,
          entityId,
          locationId,
          employeeId: s.employeeId,
          date: day(s.date),
          startMinute: s.start,
          endMinute: s.end,
          breakMinutes: s.breakMinutes,
        })),
      });
    }
    // Saving timecards again takes away their approval: someone has to check them again.
    const saved = kind === "SCHEDULED" ? { savedAt: new Date() } : { timecardsSavedAt: new Date(), timecardsApprovedAt: null, timecardsApprovedById: null };
    const week = await tx.scheduleWeek.upsert({
      where: { locationId_weekStart: { locationId, weekStart: day(first) } },
      create: { locationId, weekStart: day(first), ...saved },
      update: saved,
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "ScheduleWeek",
      objectId: week.id,
      before: { shifts: removed.count },
      after: { weekStart: first, ...(kind === "WORKED" ? { timecards: true } : {}), shifts: shifts.length, how: action },
    });
  });
}

/**
 * Saves a shop's week from the grid. Blocking problems (overlaps, someone not employed
 * that day) stop the save; warnings don't.
 */
export async function saveWeek(
  ctx: MemberContext,
  entityId: string,
  locationId: string,
  first: string,
  rowIds: string[],
  cells: Map<string, string>,
  kind: ShiftKind = "SCHEDULED",
): Promise<{ error: string } | { saved: number }> {
  // The page's rows: this shop's staff plus anyone it lists from another shop of this company.
  const own = await db.employee.findMany({ where: { id: { in: rowIds }, entityId }, select: { id: true } });
  const rows = await weekPeople(entityId, locationId, first, own.map((e) => e.id));
  const read = readGrid(cells, rows, weekDays(first), locationId);
  if ("error" in read) return read;
  const elsewhere = await db.shift.findMany({
    where: { employeeId: { in: rows.map((p) => p.id) }, kind, locationId: { not: locationId }, date: { gte: day(first), lte: day(addDays(first, 6)) } },
  });
  const blockers = checkSchedule([...read.shifts, ...elsewhere.map(planned)], rows, first).filter((p) => p.blocks);
  if (blockers.length) return { error: blockers.map((b) => b.message).join(" ") };
  await replaceWeek(ctx, entityId, locationId, first, read.shifts, "saved", kind);
  return { saved: read.shifts.length };
}

/** Copies the week before into an empty week. */
export async function copyLastWeek(
  ctx: MemberContext,
  entityId: string,
  locationId: string,
  first: string,
): Promise<{ error: string } | { saved: number; skipped: string[] }> {
  const count = await db.shift.count({ where: { locationId, kind: "SCHEDULED", date: { gte: day(first), lte: day(addDays(first, 6)) } } });
  if (count > 0) return { error: "This week already has shifts. Clear them first to copy last week." };
  const before = addDays(first, -7);
  const rows = await db.shift.findMany({ where: { locationId, kind: "SCHEDULED", date: { gte: day(before), lte: day(addDays(before, 6)) } } });
  if (rows.length === 0) return { error: "Last week has no shifts to copy." };
  const info = await peopleInfo([...new Set(rows.map((r) => r.employeeId))]);
  const copied = copyWeek(rows.map(planned), [...info.values()]);
  const elsewhere = await db.shift.findMany({
    where: { employeeId: { in: [...info.keys()] }, kind: "SCHEDULED", locationId: { not: locationId }, date: { gte: day(first), lte: day(addDays(first, 6)) } },
  });
  const blockers = checkSchedule([...copied.shifts, ...elsewhere.map(planned)], [...info.values()], first).filter((p) => p.blocks);
  if (blockers.length) return { error: `Can't copy: ${blockers.map((b) => b.message).join(" ")}` };
  await replaceWeek(ctx, entityId, locationId, first, copied.shifts, "copied from last week");
  return { saved: copied.shifts.length, skipped: copied.skipped };
}

/** Marks a week as published (shared with staff). Saving again after keeps the date and shows "changed since". */
export async function publishWeek(ctx: MemberContext, locationId: string, first: string) {
  const week = await db.scheduleWeek.upsert({
    where: { locationId_weekStart: { locationId, weekStart: day(first) } },
    create: { locationId, weekStart: day(first), savedAt: new Date(), publishedAt: new Date(), publishedById: ctx.user.id },
    update: { publishedAt: new Date(), publishedById: ctx.user.id },
  });
  await recordAudit(db, {
    organizationId: ctx.organization.id,
    actorId: ctx.user.id,
    action: "update",
    objectType: "ScheduleWeek",
    objectId: week.id,
    after: { weekStart: first, published: true },
  });
}

/** Scheduled wages per shop on one day (overtime worked out over that Monday week). */
export async function scheduledLaborOn(entityId: string, date: string, kind: ShiftKind = "SCHEDULED"): Promise<Map<string, { minutes: number; wages: bigint }>> {
  const first = addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  const rows = await db.shift.findMany({ where: { entityId, kind, date: { gte: day(first), lte: day(date) } } });
  const info = await peopleInfo([...new Set(rows.map((r) => r.employeeId))]);
  const costs = costShifts(rows.map(planned), [...info.values()]).filter((c) => c.date === date);
  const out = new Map<string, { minutes: number; wages: bigint }>();
  for (const c of costs) {
    const t = out.get(c.locationId) ?? { minutes: 0, wages: 0n };
    out.set(c.locationId, { minutes: t.minutes + c.minutes, wages: t.wages + c.wages });
  }
  return out;
}

/** Scheduled minutes and wages per day and shop ("date|locationId") over a date range (overtime over each Monday week). */
export async function scheduledLaborRange(entityId: string, from: string, to: string): Promise<Map<string, { minutes: number; wages: bigint }>> {
  const first = addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7));
  const rows = await db.shift.findMany({ where: { entityId, kind: "SCHEDULED", date: { gte: day(first), lte: day(to) } } });
  const info = await peopleInfo([...new Set(rows.map((r) => r.employeeId))]);
  const out = new Map<string, { minutes: number; wages: bigint }>();
  for (const c of costShifts(rows.map(planned), [...info.values()])) {
    if (c.date < from || c.date > to) continue;
    const k = `${c.date}|${c.locationId}`;
    const t = out.get(k) ?? { minutes: 0, wages: 0n };
    out.set(k, { minutes: t.minutes + c.minutes, wages: t.wages + c.wages });
  }
  return out;
}

/** Each person's shifts (all shops) in a date range, for filling a pay run's hours. */
export async function shiftsByEmployee(entityId: string, from: string, to: string, kind: ShiftKind = "SCHEDULED"): Promise<Map<string, PlannedShift[]>> {
  const rows = await db.shift.findMany({ where: { entityId, kind, date: { gte: day(from), lte: day(to) } } });
  const out = new Map<string, PlannedShift[]>();
  for (const r of rows) out.set(r.employeeId, [...(out.get(r.employeeId) ?? []), planned(r)]);
  return out;
}

export async function setTargetLabor(ctx: MemberContext, entityId: string, bp: number | null) {
  const before = await db.entity.findUniqueOrThrow({ where: { id: entityId }, select: { targetLaborBp: true } });
  await db.entity.update({ where: { id: entityId }, data: { targetLaborBp: bp } });
  await recordAudit(db, {
    organizationId: ctx.organization.id,
    actorId: ctx.user.id,
    action: "update",
    objectType: "Entity",
    objectId: entityId,
    before: { targetLaborBp: before.targetLaborBp },
    after: { targetLaborBp: bp },
  });
}

// ─── Timecards (shifts of kind WORKED) ──────────────────────────────────────

/** Starts a shop-week's timecards as a copy of its schedule (only while it has none). */
export async function copyScheduleToTimecards(
  ctx: MemberContext,
  entityId: string,
  locationId: string,
  first: string,
): Promise<{ error: string } | { saved: number }> {
  const range = { gte: day(first), lte: day(addDays(first, 6)) };
  if ((await db.shift.count({ where: { locationId, kind: "WORKED", date: range } })) > 0) {
    return { error: "This week already has timecards. Change them in the grid." };
  }
  const rows = await db.shift.findMany({ where: { locationId, kind: "SCHEDULED", date: range } });
  if (rows.length === 0) return { error: "Nothing is scheduled this week to copy." };
  await replaceWeek(ctx, entityId, locationId, first, timecardsFromSchedule(rows.map(planned)), "copied from the schedule", "WORKED");
  return { saved: rows.length };
}

/** An admin or owner approves a shop-week's timecards; pay runs fill hours from approved weeks. */
export async function approveTimecards(ctx: MemberContext, locationId: string, first: string): Promise<{ error: string } | { approved: true }> {
  const week = await db.scheduleWeek.findUnique({ where: { locationId_weekStart: { locationId, weekStart: day(first) } } });
  if (!week?.timecardsSavedAt) return { error: "Save this week's timecards first." };
  if (addDays(first, 6) >= new Date().toISOString().slice(0, 10)) return { error: "Approve a week once it's over." };
  await db.$transaction(async (tx) => {
    await tx.scheduleWeek.update({ where: { id: week.id }, data: { timecardsApprovedAt: new Date(), timecardsApprovedById: ctx.user.id } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "approve",
      objectType: "ScheduleWeek",
      objectId: week.id,
      after: { weekStart: first, timecards: true },
    });
  });
  return { approved: true };
}

/** "locationId:monday" → whether that shop-week's timecards are approved, for weeks touching a date range. */
export async function timecardApprovals(entityId: string, from: string, to: string): Promise<Map<string, boolean>> {
  const rows = await db.scheduleWeek.findMany({
    where: { location: { entityId }, weekStart: { gte: day(addDays(from, -6)), lte: day(to) } },
    select: { locationId: true, weekStart: true, timecardsApprovedAt: true },
  });
  return new Map(rows.map((r) => [`${r.locationId}:${dayText(r.weekStart)}`, r.timecardsApprovedAt !== null]));
}
