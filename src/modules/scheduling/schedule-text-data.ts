import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { sendText, smsConfigured } from "@/lib/sms";
import { readUsPhone, staffShiftsText } from "@/lib/sms-format";
import { toDateInput } from "@/modules/finance/journal";
import { weekDays } from "./schedule";

const day = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * Texts everyone with scheduled shifts at a shop in a published week their own shifts (at every
 * shop), only people who agreed to texts and haven't replied STOP. Outbox kind
 * "schedule-text:<shop>:<week>:<employee>:<published time>": pressing again only retries
 * failures, publishing again sends the new version. No pay.
 */
export async function textWeekToStaff(
  ctx: MemberContext,
  locationId: string,
  first: string,
): Promise<{ error: string } | { sent: number; skipped: number; failed: number; notAgreed: string[]; stopped: string[] }> {
  if (!smsConfigured()) return { error: "Texting isn't set up." };
  const shop = await db.location.findFirst({ where: { id: locationId, entity: { organizationId: ctx.organization.id } }, include: { entity: true } });
  if (!shop) return { error: "Shop not found." };
  const week = await db.scheduleWeek.findUnique({ where: { locationId_weekStart: { locationId, weekStart: day(first) } } });
  if (!week?.publishedAt) return { error: "Publish the week first." };
  const days = weekDays(first);
  const range = { gte: day(first), lte: day(days[6]) };
  const here = await db.shift.findMany({ where: { locationId, kind: "SCHEDULED", date: range }, select: { employeeId: true } });
  const people = await db.employee.findMany({
    where: { id: { in: [...new Set(here.map((s) => s.employeeId))] }, entityId: shop.entityId },
    select: { id: true, firstName: true, phone: true, textsOptInAt: true, textsOptOutAt: true },
  });
  const shifts = await db.shift.findMany({
    where: { employeeId: { in: people.map((p) => p.id) }, kind: "SCHEDULED", date: range, entityId: shop.entityId },
    include: { location: { select: { name: true } } },
  });
  const stamp = week.publishedAt.getTime();
  const kindOf = (id: string) => `schedule-text:${locationId}:${first}:${id}:${stamp}`;
  const done = new Set(
    (await db.outboundText.findMany({ where: { organizationId: ctx.organization.id, kind: { in: people.map((p) => kindOf(p.id)) }, sentAt: { not: null } }, select: { kind: true } })).map((t) => t.kind),
  );
  const company = shop.entity.name;
  let sent = 0, skipped = 0, failed = 0;
  const notAgreed: string[] = [];
  const stopped: string[] = [];
  for (const p of people) {
    if (done.has(kindOf(p.id))) { skipped++; continue; }
    const to = readUsPhone(p.phone);
    if (p.textsOptOutAt) { stopped.push(p.firstName); continue; }
    if (!to || !p.textsOptInAt) { notAgreed.push(p.firstName); continue; }
    const body = staffShiftsText({
      company,
      firstName: p.firstName,
      weekStart: first,
      shifts: shifts.filter((s) => s.employeeId === p.id).map((s) => ({ date: toDateInput(s.date), start: s.startMinute, end: s.endMinute, shopName: s.location.name })),
    });
    const r = await sendText({ organizationId: ctx.organization.id, kind: kindOf(p.id), to, body, employeeId: p.id });
    if (r.sent) sent++;
    else if (r.optedOut) {
      // They replied STOP at some point: recorded, and never retried.
      await db.employee.update({ where: { id: p.id }, data: { textsOptOutAt: new Date() } });
      stopped.push(p.firstName);
    } else failed++;
    await new Promise((res) => setTimeout(res, 250));
  }
  await recordAudit(db, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "export", objectType: "ScheduleWeek", objectId: week.id, after: { weekStart: first, texted: sent, failed, notAgreed: notAgreed.length, stopped: stopped.length } });
  return { sent, skipped, failed, notAgreed, stopped };
}
