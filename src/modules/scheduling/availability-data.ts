import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { dayText } from "@/modules/payroll/payroll-data";
import { employedDuring } from "@/modules/payroll/pay-runs";
import { availabilityText, GRID_WEEKDAYS, readAvailabilityCell, readTimeOff, type TimeOff, type Window, type WeekAvailability } from "./availability";

// The database side of availability and time off (rules in availability.ts). Every function checks
// the people belong to the signed-in organization.

const day = (d: string) => new Date(`${d}T00:00:00Z`);

/** Availability and time off overlapping [from, to] for some people, as availabilityProblems reads them. */
export async function availabilityFor(employeeIds: string[], from: string, to: string) {
  const [rows, off] = await Promise.all([
    db.employeeAvailability.findMany({ where: { employeeId: { in: employeeIds } } }),
    db.employeeTimeOff.findMany({ where: { employeeId: { in: employeeIds }, fromDate: { lte: day(to) }, toDate: { gte: day(from) } } }),
  ]);
  const availability = new Map<string, WeekAvailability>();
  for (const r of rows) {
    const week = availability.get(r.employeeId) ?? new Map<number, Window[]>();
    const list = week.get(r.weekday) ?? [];
    if (!(r.startMinute === 0 && r.endMinute === 0)) list.push({ start: r.startMinute, end: r.endMinute });
    week.set(r.weekday, list);
    availability.set(r.employeeId, week);
  }
  const timeOff: TimeOff[] = off.map((t) => ({ id: t.id, employeeId: t.employeeId, from: dayText(t.fromDate), to: dayText(t.toDate), note: t.note }));
  return { availability, timeOff };
}

/** A shop's staff working now (home shop), each weekday's box text, and time off from today on. */
export async function loadAvailability(organizationId: string, locationId: string, today: string) {
  const shop = await db.location.findFirst({ where: { id: locationId, entity: { organizationId } }, select: { id: true, entityId: true } });
  if (!shop) return null;
  const staff = (
    await db.employee.findMany({
      where: { locationId, entityId: shop.entityId },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: { id: true, firstName: true, lastName: true, hiredOn: true, terminatedOn: true },
    })
  ).filter((e) => employedDuring({ hiredOn: dayText(e.hiredOn), terminatedOn: e.terminatedOn ? dayText(e.terminatedOn) : null }, today, today));
  const ids = staff.map((e) => e.id);
  const { availability } = await availabilityFor(ids, today, today);
  const off = await db.employeeTimeOff.findMany({ where: { employeeId: { in: ids }, toDate: { gte: day(today) } }, orderBy: { fromDate: "asc" } });
  const names = new Map(staff.map((e) => [e.id, `${e.firstName} ${e.lastName}`]));
  return {
    staff: staff.map((e) => ({
      id: e.id,
      name: names.get(e.id)!,
      cells: Object.fromEntries(GRID_WEEKDAYS.map((w) => [w, availabilityText(availability.get(e.id)?.get(w))])) as Record<number, string>,
    })),
    timeOff: off.map((t) => ({ id: t.id, employeeId: t.employeeId, name: names.get(t.employeeId) ?? "", from: dayText(t.fromDate), to: dayText(t.toDate), note: t.note })),
  };
}

/** Saves the shop's availability grid (`a_<employeeId>_<weekday>`); the first unreadable box is an error and nothing is saved. */
export async function saveAvailability(ctx: MemberContext, locationId: string, get: (key: string) => string, today: string): Promise<{ error: string } | { saved: number }> {
  const data = await loadAvailability(ctx.organization.id, locationId, today);
  if (!data) return { error: "That shop wasn't found." };
  const rows: { employeeId: string; weekday: number; startMinute: number; endMinute: number }[] = [];
  let changed = 0;
  for (const person of data.staff) {
    let personChanged = false;
    for (const w of GRID_WEEKDAYS) {
      const text = get(`a_${person.id}_${w}`);
      const read = readAvailabilityCell(text);
      if ("error" in read) return { error: `${person.name}: ${read.error}` };
      if (availabilityText(read.windows) !== person.cells[w]) personChanged = true;
      if (read.windows === null) continue;
      if (read.windows.length === 0) rows.push({ employeeId: person.id, weekday: w, startMinute: 0, endMinute: 0 });
      for (const win of read.windows) rows.push({ employeeId: person.id, weekday: w, startMinute: win.start, endMinute: win.end });
    }
    if (personChanged) changed++;
  }
  await db.$transaction(async (tx) => {
    await tx.employeeAvailability.deleteMany({ where: { employeeId: { in: data.staff.map((s) => s.id) } } });
    if (rows.length) await tx.employeeAvailability.createMany({ data: rows });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "EmployeeAvailability", objectId: locationId, after: { people: data.staff.length, changed } });
  });
  return { saved: changed };
}

export async function addTimeOff(ctx: MemberContext, employeeId: string, input: { from: string; to: string; note: string }): Promise<{ error: string } | { done: true }> {
  const person = await db.employee.findFirst({ where: { id: employeeId, entity: { organizationId: ctx.organization.id } }, select: { id: true } });
  if (!person) return { error: "Choose who is off." };
  const read = readTimeOff(input);
  if ("error" in read) return read;
  await db.$transaction(async (tx) => {
    const row = await tx.employeeTimeOff.create({ data: { employeeId: person.id, fromDate: day(read.from), toDate: day(read.to), note: read.note, createdById: ctx.user.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "EmployeeTimeOff", objectId: row.id, after: { employee: person.id, from: read.from, to: read.to } });
  });
  return { done: true };
}

export async function removeTimeOff(ctx: MemberContext, id: string): Promise<{ error: string } | { done: true }> {
  const row = await db.employeeTimeOff.findFirst({ where: { id, employee: { entity: { organizationId: ctx.organization.id } } } });
  if (!row) return { error: "That time off wasn't found." };
  await db.$transaction(async (tx) => {
    await tx.employeeTimeOff.delete({ where: { id: row.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "EmployeeTimeOff", objectId: row.id, before: { employee: row.employeeId, from: dayText(row.fromDate), to: dayText(row.toDate) } });
  });
  return { done: true };
}
