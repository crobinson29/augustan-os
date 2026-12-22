import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { readEmailAddress } from "@/lib/email-format";
import type { MemberContext } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { staffShiftsEmail, weekDays } from "./schedule";

const day = (d: string) => new Date(`${d}T00:00:00Z`);

/**
 * Emails everyone with scheduled shifts at a shop in a published week their own shifts for that
 * week (at every shop), to the email on their employee page. No pay. Outbox kind
 * "schedule:<shop>:<week>:<employee>:<published time>", so pressing again only retries failures,
 * and publishing again (after changes) sends the new version.
 */
export async function emailWeekToStaff(
  ctx: MemberContext,
  locationId: string,
  first: string,
): Promise<{ error: string } | { sent: number; skipped: number; failed: number; noEmail: string[] }> {
  if (!emailConfigured()) return { error: "Email isn't set up (Settings → Email)." };
  const shop = await db.location.findFirst({ where: { id: locationId, entity: { organizationId: ctx.organization.id } }, include: { entity: true } });
  if (!shop) return { error: "Shop not found." };
  const week = await db.scheduleWeek.findUnique({ where: { locationId_weekStart: { locationId, weekStart: day(first) } } });
  if (!week?.publishedAt) return { error: "Publish the week first." };
  const days = weekDays(first);
  const range = { gte: day(first), lte: day(days[6]) };
  const here = await db.shift.findMany({ where: { locationId, kind: "SCHEDULED", date: range }, select: { employeeId: true } });
  const ids = [...new Set(here.map((s) => s.employeeId))];
  const people = await db.employee.findMany({ where: { id: { in: ids }, entityId: shop.entityId }, select: { id: true, firstName: true, email: true } });
  const shifts = await db.shift.findMany({
    where: { employeeId: { in: people.map((p) => p.id) }, kind: "SCHEDULED", date: range, entityId: shop.entityId },
    include: { location: { select: { name: true } } },
  });
  const stamp = week.publishedAt.getTime();
  const kindOf = (id: string) => `schedule:${locationId}:${first}:${id}:${stamp}`;
  const done = new Set(
    (await db.outboundEmail.findMany({ where: { organizationId: ctx.organization.id, kind: { in: people.map((p) => kindOf(p.id)) }, sentAt: { not: null } }, select: { kind: true } })).map((e) => e.kind),
  );
  const company = shop.entity.legalName ?? shop.entity.name;
  let sent = 0, skipped = 0, failed = 0;
  const noEmail: string[] = [];
  for (const p of people) {
    if (done.has(kindOf(p.id))) { skipped++; continue; }
    const to = readEmailAddress(p.email);
    if (!to) { noEmail.push(p.firstName); continue; }
    const msg = staffShiftsEmail({
      firstName: p.firstName,
      company,
      shopName: shop.name,
      days,
      shifts: shifts.filter((s) => s.employeeId === p.id).map((s) => ({ date: toDateInput(s.date), start: s.startMinute, end: s.endMinute, breakMinutes: s.breakMinutes, shopName: s.location.name })),
    });
    const r = await sendEmail({ organizationId: ctx.organization.id, kind: kindOf(p.id), to: [to], ...msg, replyTo: readEmailAddress(ctx.user.email) ?? undefined });
    if (r.sent) sent++; else failed++;
    await new Promise((res) => setTimeout(res, 550));
  }
  await recordAudit(db, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "export", objectType: "ScheduleWeek", objectId: week.id, after: { weekStart: first, emailed: sent, failed, noEmail: noEmail.length } });
  return { sent, skipped, failed, noEmail };
}
