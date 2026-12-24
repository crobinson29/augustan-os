import "server-only";
import { db } from "@/lib/db";
import { ToastApiError, ToastClient, ToastTimeUp } from "@/modules/finance/toast-client";
import { toastSettingsFor } from "@/modules/finance/toast-sync";
import { paidMinutes } from "@/modules/scheduling/schedule";
import { shiftsByEmployee, timecardApprovals } from "@/modules/scheduling/schedule-data";
import { rateOn } from "./employees";
import { SquareClient } from "@/modules/finance/square-client";
import {
  addDays,
  checkHours,
  type HoursCheck,
  mondayOf,
  type Period,
  payRunFor,
  readPosEmployees,
  readSquareTeamMembers,
  readSquareTimecards,
  readTimeEntries,
  requestRanges,
  type ShopPull,
} from "./pos-hours";

// Loads everything the payroll hours check needs for one company and a period: the POS's time entries per
// linked shop (read-only; each shop's failure recorded, never turned into zero), Augustan's timecards,
// schedule and pay runs, and (for admins and owners) pay rates. Rules in pos-hours.ts.

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);
/** Time for the POS requests within one Ask Augustan request (the page allows 60 s). */
const POS_BUDGET_MS = 35_000;

export type HoursSources = {
  /** The POS connection: "none", the provider, and the time zone (for the answer's sources). */
  pos: { kind: "none" } | { kind: "problem"; message: string } | { kind: "connected"; provider: "TOAST" | "SQUARE" };
  timecardWeeks: number;
  scheduledShifts: number;
  payRuns: number;
};

export async function loadHoursCheck(
  organizationId: string,
  entityId: string,
  period: Period,
  seesPay: boolean,
): Promise<{ check: HoursCheck; sources: HoursSources; payRunNote: string | null; shops: { id: string; name: string }[] }> {
  const [entity, settings] = await Promise.all([
    db.entity.findFirstOrThrow({
      where: { id: entityId, organizationId },
      select: {
        currency: true,
        locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, toastGuid: true } },
        employees: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            locationId: true,
            payChanges: { select: { kind: true, effectiveOn: true, newRate: true, createdAt: true } },
          },
        },
      },
    }),
    toastSettingsFor(organizationId),
  ]);
  const shops = entity.locations;
  const staff = entity.employees.map((e) => ({ id: e.id, firstName: e.firstName, lastName: e.lastName, email: e.email, locationId: e.locationId, name: `${e.firstName} ${e.lastName}` }));

  // 1. The POS, shop by shop.
  let pos: HoursSources["pos"];
  const pulls: ShopPull[] = [];
  const hasConnection = await db.toastConnection.findUnique({ where: { organizationId }, select: { provider: true } });
  if (!hasConnection) {
    pos = { kind: "none" };
    for (const s of shops) pulls.push({ shopId: s.id, shopName: s.name, status: "no_connection", message: "the POS isn't connected" });
  } else if ("problem" in settings) {
    pos = { kind: "problem", message: settings.problem };
    for (const s of shops) pulls.push({ shopId: s.id, shopName: s.name, status: "error", message: settings.problem });
  } else {
    pos = { kind: "connected", provider: settings.provider === "SQUARE" ? "SQUARE" : "TOAST" };
    // Both POS clients share the deadline and 429 handling (PosHttpClient); each reads its own format.
    const fetchShop =
      settings.provider === "SQUARE"
        ? (() => {
            const client = new SquareClient(settings);
            client.deadline = Date.now() + POS_BUDGET_MS;
            return async (guid: string) => ({
              read: readSquareTimecards(await client.timecards(guid, period.from, period.to), period, settings.timeZone, entity.currency),
              people: readSquareTeamMembers(await client.teamMembers(guid)),
            });
          })()
        : (() => {
            const client = new ToastClient(settings);
            client.deadline = Date.now() + POS_BUDGET_MS;
            const ranges = requestRanges(period);
            return async (guid: string) => ({
              read: readTimeEntries(await client.timeEntries(guid, ranges), period),
              people: readPosEmployees(await client.employees(guid)),
            });
          })();
    for (const s of shops) {
      if (!s.toastGuid) {
        pulls.push({ shopId: s.id, shopName: s.name, status: "not_linked", message: "the shop isn't linked to a POS location under Settings → Connections" });
        continue;
      }
      try {
        const { read, people } = await fetchShop(s.toastGuid);
        if ("error" in read) pulls.push({ shopId: s.id, shopName: s.name, status: "error", message: read.error });
        else if ("error" in people) pulls.push({ shopId: s.id, shopName: s.name, status: "error", message: people.error });
        else pulls.push({ shopId: s.id, shopName: s.name, status: "ok", entries: read.entries, employees: people, unreadable: read.unreadable });
      } catch (e) {
        if (e instanceof ToastTimeUp) pulls.push({ shopId: s.id, shopName: s.name, status: "out_of_time", message: "the POS took too long: ask again to fetch the rest" });
        else pulls.push({ shopId: s.id, shopName: s.name, status: "error", message: e instanceof ToastApiError ? e.message : "the POS request failed" });
      }
    }
  }

  // 2. Augustan's side: timecards, schedule, pay runs.
  const [worked, scheduledShifts, approvals, runs] = await Promise.all([
    shiftsByEmployee(entityId, period.from, period.to, "WORKED"),
    shiftsByEmployee(entityId, period.from, period.to, "SCHEDULED"),
    timecardApprovals(entityId, period.from, period.to),
    db.payRun.findMany({
      where: { entityId, status: { in: ["DRAFT", "APPROVED"] }, periodStart: { lte: day(period.to) }, periodEnd: { gte: day(addDays(period.from, -30)) } },
      orderBy: { periodStart: "desc" },
      select: { periodStart: true, periodEnd: true, status: true, lines: { select: { employeeId: true, weekHours: true, regularHours: true, overtimeHours: true } } },
    }),
  ]);
  const timecards = new Map<string, Map<string, number>>();
  const timecardShops = new Map<string, { approved: boolean }>();
  let timecardWeeks = 0;
  for (const [employeeId, shifts] of worked) {
    const byShop = new Map<string, number>();
    for (const sh of shifts) {
      byShop.set(sh.locationId, (byShop.get(sh.locationId) ?? 0) + paidMinutes(sh));
      if (!timecardShops.has(sh.locationId)) timecardShops.set(sh.locationId, { approved: true });
    }
    timecards.set(employeeId, byShop);
  }
  for (const shopId of timecardShops.keys()) {
    let approved = true;
    for (let m = mondayOf(period.from); m <= period.to; m = addDays(m, 7)) {
      timecardWeeks += 1;
      if (approvals.get(`${shopId}:${m}`) !== true) approved = false;
    }
    timecardShops.set(shopId, { approved });
  }
  const scheduled = new Map<string, number>();
  let shiftCount = 0;
  for (const [employeeId, shifts] of scheduledShifts) {
    shiftCount += shifts.length;
    scheduled.set(employeeId, shifts.reduce((a, s) => a + paidMinutes(s), 0));
  }
  const pr = payRunFor(
    period,
    runs.map((r) => ({ periodStart: dayText(r.periodStart), periodEnd: dayText(r.periodEnd), status: r.status as "DRAFT" | "APPROVED", lines: r.lines })),
  );

  const rates = seesPay
    ? new Map(
        entity.employees
          .map((e) => [e.id, rateOn(e.payChanges.map((c) => ({ kind: c.kind, effectiveOn: dayText(c.effectiveOn), newRate: c.newRate, createdAt: c.createdAt })), period.to)] as const)
          .filter((x): x is readonly [string, bigint] => x[1] !== null),
      )
    : null;

  const check = checkHours({ period, shops: pulls, staff, timecards, timecardShops, scheduled, payRun: pr.run, payRunNote: pr.note, rates });
  return {
    check,
    sources: { pos, timecardWeeks, scheduledShifts: shiftCount, payRuns: runs.length },
    payRunNote: pr.note,
    shops: shops.map((s) => ({ id: s.id, name: s.name })),
  };
}
