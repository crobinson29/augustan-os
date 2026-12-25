import "server-only";
import { db } from "@/lib/db";
import { addDays, weekStart } from "@/modules/finance/flash";
import { dayText } from "@/modules/payroll/payroll-data";
import { hoursText, paidMinutes, readableShift } from "./schedule";
import { shortName, STAFF_DAYS_AHEAD, workingWith } from "./staff-app";
import { swapView, type SwapActor, type TabletSchedule } from "./swap-data";
import { localTime } from "./time-clock";
import { saveTexts } from "./texts-data";
import type { StaffMember } from "./staff-auth-data";
export { smsConfigured } from "@/lib/sms";

// What a person signed in to the staff app sees: their own shifts in published weeks for the next
// four weeks (every shop of their company), who works with them on each (first name and last
// initial, same shop, overlapping times), and their shift swaps. Never pay, never other people's
// whole schedules, never anything outside the schedule.

const day = (d: string) => new Date(`${d}T00:00:00Z`);

export type StaffDay = {
  date: string;
  label: string;
  shifts: { id: string; shop: string; time: string; hours: string; with: { name: string; time: string }[]; offered: boolean; canOffer: boolean }[];
};

export async function loadStaffHome(actor: SwapActor, now = new Date()): Promise<{ today: string; days: StaffDay[]; weekHours: string; swaps: TabletSchedule }> {
  const { date: today } = localTime(now, actor.timeZone);
  const until = addDays(today, STAFF_DAYS_AHEAD);
  const own = await db.shift.findMany({
    where: { employeeId: actor.person.id, entityId: actor.entityId, kind: "SCHEDULED", date: { gte: day(today), lte: day(until) } },
    orderBy: [{ date: "asc" }, { startMinute: "asc" }],
    include: { location: { select: { name: true } } },
  });
  const shopIds = [...new Set(own.map((s) => s.locationId))];
  const weeks = await db.scheduleWeek.findMany({
    where: { locationId: { in: shopIds }, weekStart: { gte: day(weekStart(today)), lte: day(until) }, publishedAt: { not: null } },
    select: { locationId: true, weekStart: true },
  });
  const published = new Set(weeks.map((w) => `${w.locationId}|${dayText(w.weekStart)}`));
  const isPublished = (locationId: string, date: string) => published.has(`${locationId}|${weekStart(date)}`);
  const visible = own.filter((s) => isPublished(s.locationId, dayText(s.date)));

  const others = visible.length
    ? await db.shift.findMany({
        where: {
          entityId: actor.entityId,
          kind: "SCHEDULED",
          locationId: { in: shopIds },
          employeeId: { not: actor.person.id },
          date: { gte: day(addDays(dayText(visible[0].date), -1)), lte: day(dayText(visible[visible.length - 1].date)) },
        },
        select: { locationId: true, date: true, startMinute: true, endMinute: true, breakMinutes: true, employee: { select: { firstName: true, lastName: true } } },
      })
    : [];
  const coworkers = others
    .filter((o) => isPublished(o.locationId, dayText(o.date)))
    .map((o) => ({ name: shortName(o.employee.firstName, o.employee.lastName), locationId: o.locationId, date: dayText(o.date), start: o.startMinute, end: o.endMinute, breakMinutes: o.breakMinutes }));

  const swaps = await swapView(actor, now);
  const swapInfo = new Map(swaps.shifts.map((s) => [s.id, s]));
  const byDate = new Map<string, StaffDay>();
  for (const s of visible) {
    const date = dayText(s.date);
    const t = { start: s.startMinute, end: s.endMinute, breakMinutes: s.breakMinutes };
    const d = byDate.get(date) ?? { date, label: day(date).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }), shifts: [] };
    d.shifts.push({
      id: s.id,
      shop: s.location.name,
      time: readableShift(t),
      hours: hoursText(paidMinutes(t)),
      with: workingWith({ ...t, date, locationId: s.locationId }, coworkers),
      offered: swapInfo.get(s.id)?.offered ?? false,
      canOffer: swapInfo.get(s.id)?.canOffer ?? false,
    });
    byDate.set(date, d);
  }
  const thisWeekEnd = addDays(weekStart(today), 6);
  const weekMinutes = visible.filter((s) => dayText(s.date) <= thisWeekEnd).reduce((a, s) => a + paidMinutes({ start: s.startMinute, end: s.endMinute, breakMinutes: s.breakMinutes }), 0);
  return { today, days: [...byDate.values()], weekHours: hoursText(weekMinutes), swaps };
}

/** The signed-in person's own schedule-text number and choice. */
export async function loadStaffTexts(staff: StaffMember) {
  return db.employee.findFirst({ where: { id: staff.person.id, entityId: staff.entityId }, select: { phone: true, textsOptInAt: true, textsOptOutAt: true } });
}

/** The signed-in person turns their own schedule texts on or off. */
export const saveOwnTexts = (staff: StaffMember, input: { phone: string; on: boolean }) =>
  saveTexts({ employeeId: staff.person.id, organizationId: staff.organizationId }, input, "staff", null);
