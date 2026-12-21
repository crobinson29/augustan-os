import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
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
export async function loadWeek(entityId: string, locationId: string, first: string, extraIds: string[] = []) {
  const days = weekDays(first);
  const last = days[6];
  const here = await db.shift.findMany({
    where: { locationId, date: { gte: day(first), lte: day(last) } },
    orderBy: [{ date: "asc" }, { startMinute: "asc" }],
  });
  const people = await weekPeople(entityId, locationId, first, [...new Set([...here.map((s) => s.employeeId), ...extraIds])]);
  const elsewhere = await db.shift.findMany({
    where: { employeeId: { in: people.map((p) => p.id) }, locationId: { not: locationId }, date: { gte: day(first), lte: day(last) } },
    include: { location: { select: { name: true, code: true } } },
  });
  const shifts = here.map(planned);
  const all = [...shifts, ...elsewhere.map(planned)];
  // Overtime counts all shops together, so cost everything and keep this shop's shifts.
  const costs = costShifts(all, people).filter((c) => c.locationId === locationId);
  const [week, forecast] = await Promise.all([
    db.scheduleWeek.findUnique({ where: { locationId_weekStart: { locationId, weekStart: day(first) } } }),
    salesForecast(entityId, locationId, days),
  ]);
  return {
    days,
    people,
    shifts,
    elsewhere: elsewhere.map((s) => ({ ...planned(s), shop: s.location.code ?? s.location.name })),
    costs,
    labor: laborByDay(costs, days),
    forecast,
    problems: checkSchedule(all, people, first),
    week: week ? { savedAt: week.savedAt, publishedAt: week.publishedAt } : null,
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
) {
  const last = addDays(first, 6);
  await db.$transaction(async (tx) => {
    const removed = await tx.shift.deleteMany({ where: { locationId, date: { gte: day(first), lte: day(last) } } });
    if (shifts.length) {
      await tx.shift.createMany({
        data: shifts.map((s) => ({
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
    const week = await tx.scheduleWeek.upsert({
      where: { locationId_weekStart: { locationId, weekStart: day(first) } },
      create: { locationId, weekStart: day(first), savedAt: new Date() },
      update: { savedAt: new Date() },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "ScheduleWeek",
      objectId: week.id,
      before: { shifts: removed.count },
      after: { weekStart: first, shifts: shifts.length, how: action },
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
): Promise<{ error: string } | { saved: number }> {
  // The page's rows: this shop's staff plus anyone it lists from another shop of this company.
  const own = await db.employee.findMany({ where: { id: { in: rowIds }, entityId }, select: { id: true } });
  const rows = await weekPeople(entityId, locationId, first, own.map((e) => e.id));
  const read = readGrid(cells, rows, weekDays(first), locationId);
  if ("error" in read) return read;
  const elsewhere = await db.shift.findMany({
    where: { employeeId: { in: rows.map((p) => p.id) }, locationId: { not: locationId }, date: { gte: day(first), lte: day(addDays(first, 6)) } },
  });
  const blockers = checkSchedule([...read.shifts, ...elsewhere.map(planned)], rows, first).filter((p) => p.blocks);
  if (blockers.length) return { error: blockers.map((b) => b.message).join(" ") };
  await replaceWeek(ctx, entityId, locationId, first, read.shifts, "saved");
  return { saved: read.shifts.length };
}

/** Copies the week before into an empty week. */
export async function copyLastWeek(
  ctx: MemberContext,
  entityId: string,
  locationId: string,
  first: string,
): Promise<{ error: string } | { saved: number; skipped: string[] }> {
  const count = await db.shift.count({ where: { locationId, date: { gte: day(first), lte: day(addDays(first, 6)) } } });
  if (count > 0) return { error: "This week already has shifts. Clear them first to copy last week." };
  const before = addDays(first, -7);
  const rows = await db.shift.findMany({ where: { locationId, date: { gte: day(before), lte: day(addDays(before, 6)) } } });
  if (rows.length === 0) return { error: "Last week has no shifts to copy." };
  const info = await peopleInfo([...new Set(rows.map((r) => r.employeeId))]);
  const copied = copyWeek(rows.map(planned), [...info.values()]);
  const elsewhere = await db.shift.findMany({
    where: { employeeId: { in: [...info.keys()] }, locationId: { not: locationId }, date: { gte: day(first), lte: day(addDays(first, 6)) } },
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
export async function scheduledLaborOn(entityId: string, date: string): Promise<Map<string, { minutes: number; wages: bigint }>> {
  const first = addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  const rows = await db.shift.findMany({ where: { entityId, date: { gte: day(first), lte: day(date) } } });
  const info = await peopleInfo([...new Set(rows.map((r) => r.employeeId))]);
  const costs = costShifts(rows.map(planned), [...info.values()]).filter((c) => c.date === date);
  const out = new Map<string, { minutes: number; wages: bigint }>();
  for (const c of costs) {
    const t = out.get(c.locationId) ?? { minutes: 0, wages: 0n };
    out.set(c.locationId, { minutes: t.minutes + c.minutes, wages: t.wages + c.wages });
  }
  return out;
}

/** Each person's shifts (all shops) in a date range, for filling a pay run's hours. */
export async function shiftsByEmployee(entityId: string, from: string, to: string): Promise<Map<string, PlannedShift[]>> {
  const rows = await db.shift.findMany({ where: { entityId, date: { gte: day(from), lte: day(to) } } });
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
