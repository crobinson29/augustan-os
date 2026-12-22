import "server-only";
import { auth } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { withoutLink } from "@/lib/email-format";
import type { MemberContext } from "@/lib/session";
import { dayText } from "@/modules/payroll/payroll-data";
import {
  isStaffSecret,
  linkUsable,
  mayGetLink,
  newStaffSecret,
  readStaffEmail,
  STAFF_LINK_MINUTES,
  STAFF_SESSION_DAYS,
  staffDigest,
  staffLinkEmail,
} from "./staff-app";
import type { SwapActor } from "./swap-data";

// The database side of staff app sign-in (rules in staff-app.ts). Staff have no password and no
// Better Auth account: a one-time link to the email on their employee page opens a session of
// their own (table staff_sessions), which only the /staff pages accept. It never reaches any
// finance or management page, which all need a Better Auth member.

const todayText = (now: Date) => now.toISOString().slice(0, 10);
const stillEmployed = (e: { terminatedOn: Date | null }, now: Date) => !e.terminatedOn || dayText(e.terminatedOn) >= todayText(now);

/** The site's own address (https://…), from Better Auth's settings. */
export async function siteOrigin(): Promise<string> {
  return new URL((await auth.$context).baseURL).origin;
}

async function sendLink(employee: { id: string; firstName: string; email: string; entity: { name: string; organizationId: string } }, now: Date): Promise<{ sent: boolean; error?: string }> {
  const recent = await db.staffLoginToken.findMany({ where: { employeeId: employee.id, createdAt: { gte: new Date(now.getTime() - 3_600_000) } }, select: { createdAt: true } });
  if (!mayGetLink(recent.map((r) => r.createdAt), now)) return { sent: false, error: "Three links were already sent in the last hour." };
  const secret = newStaffSecret();
  await db.staffLoginToken.create({ data: { employeeId: employee.id, digest: staffDigest(secret), expiresAt: new Date(now.getTime() + STAFF_LINK_MINUTES * 60_000) } });
  const url = `${await siteOrigin()}/staff/link/${secret}`;
  const email = staffLinkEmail({ firstName: employee.firstName, company: employee.entity.name, url });
  const r = await sendEmail({ organizationId: employee.entity.organizationId, kind: `staff-link:${employee.id}`, to: [employee.email], ...email, savedText: withoutLink(email.text, url) });
  return r.sent ? { sent: true } : { sent: false, error: r.error };
}

/**
 * The sign-in page: emails a link to every current employee with this email whose organization
 * has the staff app on. The answer is the same whether or not anyone matched.
 */
export async function requestStaffLink(typed: string, now = new Date()): Promise<void> {
  const email = readStaffEmail(typed);
  if (!email || !emailConfigured()) return;
  const people = await db.employee.findMany({
    where: { email: { equals: email, mode: "insensitive" }, entity: { organization: { staffAppEnabled: true } } },
    select: { id: true, firstName: true, email: true, terminatedOn: true, entity: { select: { name: true, organizationId: true } } },
    take: 5,
  });
  for (const p of people.filter((p) => stillEmployed(p, now))) await sendLink(p, now);
}

/** Admins: email a sign-in link to one person, or to everyone working who has an email. */
export async function inviteStaff(ctx: MemberContext, employeeId: string | null, now = new Date()): Promise<{ error: string } | { message: string }> {
  const org = await db.organization.findUnique({ where: { id: ctx.organization.id }, select: { staffAppEnabled: true } });
  if (!org?.staffAppEnabled) return { error: "Turn the staff app on first." };
  if (!emailConfigured()) return { error: "Email isn't set up, so links can't be sent (Settings → Email)." };
  const people = await db.employee.findMany({
    where: { entity: { organizationId: ctx.organization.id }, ...(employeeId ? { id: employeeId } : {}), NOT: { email: "" } },
    select: { id: true, firstName: true, lastName: true, email: true, terminatedOn: true, entity: { select: { name: true, organizationId: true } } },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  const working = people.filter((p) => stillEmployed(p, now) && readStaffEmail(p.email));
  if (employeeId && working.length === 0) return { error: "That person isn't working here now or has no email on their employee page." };
  let sent = 0;
  const failed: string[] = [];
  for (const p of working) {
    const r = await sendLink(p, now);
    if (r.sent) sent++;
    else failed.push(`${p.firstName} ${p.lastName}${r.error ? ` (${r.error})` : ""}`);
  }
  await recordAudit(db, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "StaffAppInvite", objectId: employeeId ?? ctx.organization.id, after: { sent, failed: failed.length } });
  if (failed.length) return { error: `Sent ${sent}. Not sent: ${failed.join(", ")}.` };
  return { message: sent === 1 ? "Sign-in link sent." : `Sign-in links sent to ${sent} people.` };
}

/** Uses a link: marks it used and opens a 60-day session. Returns the session secret for the cookie. */
export async function redeemStaffLink(secret: string, now = new Date()): Promise<{ error: string } | { session: string }> {
  const expired = { error: "This link has expired or was already used. Ask for a new one below." };
  if (!isStaffSecret(secret)) return expired;
  return db.$transaction(async (tx) => {
    const link = await tx.staffLoginToken.findUnique({ where: { digest: staffDigest(secret) }, include: { employee: { select: { id: true, terminatedOn: true, entity: { select: { organization: { select: { staffAppEnabled: true } } } } } } } });
    if (!link || !linkUsable(link, now)) return expired;
    // Claimed once, even if two taps arrive together.
    const claimed = await tx.staffLoginToken.updateMany({ where: { id: link.id, usedAt: null }, data: { usedAt: now } });
    if (claimed.count !== 1) return expired;
    if (!link.employee.entity.organization.staffAppEnabled || !stillEmployed(link.employee, now)) return { error: "The staff app isn't open for you. Ask your manager." };
    const session = newStaffSecret();
    await tx.staffSession.create({ data: { employeeId: link.employeeId, digest: staffDigest(session), expiresAt: new Date(now.getTime() + STAFF_SESSION_DAYS * 86_400_000), lastSeenAt: now } });
    return { session };
  });
}

export type StaffMember = SwapActor & { lastName: string; company: string; shop: string; sessionId: string };

/** The time zone for a shop: its time clock's, else the POS connection's, else UTC. */
async function shopTimeZone(organizationId: string, locationId: string): Promise<string> {
  const [clock, pos] = await Promise.all([
    db.timeClock.findFirst({ where: { locationId, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { timeZone: true } }),
    db.toastConnection.findUnique({ where: { organizationId }, select: { timeZone: true } }),
  ]);
  return clock?.timeZone ?? pos?.timeZone ?? "UTC";
}

/** The person a staff session cookie belongs to, or null (expired, signed out, no longer employed, app turned off). */
export async function staffFromSession(secret: string | undefined, now = new Date()): Promise<StaffMember | null> {
  if (!secret || !isStaffSecret(secret)) return null;
  const s = await db.staffSession.findUnique({
    where: { digest: staffDigest(secret) },
    include: { employee: { select: { id: true, firstName: true, lastName: true, terminatedOn: true, entityId: true, locationId: true, location: { select: { name: true } }, entity: { select: { name: true, organizationId: true, organization: { select: { staffAppEnabled: true } } } } } } },
  });
  if (!s || s.expiresAt <= now) return null;
  const e = s.employee;
  if (!e.entity.organization.staffAppEnabled || !stillEmployed(e, now)) return null;
  if (now.getTime() - s.lastSeenAt.getTime() > 3_600_000) await db.staffSession.update({ where: { id: s.id }, data: { lastSeenAt: now } });
  return {
    organizationId: e.entity.organizationId,
    entityId: e.entityId,
    locationId: e.locationId,
    timeZone: await shopTimeZone(e.entity.organizationId, e.locationId),
    person: { id: e.id, firstName: e.firstName },
    via: { staffApp: "phone" },
    lastName: e.lastName,
    company: e.entity.name,
    shop: e.location.name,
    sessionId: s.id,
  };
}

export async function endStaffSession(secret: string | undefined): Promise<void> {
  if (secret && isStaffSecret(secret)) await db.staffSession.deleteMany({ where: { digest: staffDigest(secret) } });
}

// ─── Admins (Schedule → Staff app) ───────────────────────────────────────────

export async function loadStaffApp(organizationId: string, now = new Date()) {
  const [org, people] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId }, select: { staffAppEnabled: true } }),
    db.employee.findMany({
      where: { entity: { organizationId }, OR: [{ terminatedOn: null }, { terminatedOn: { gte: new Date(`${todayText(now)}T00:00:00Z`) } }] },
      select: { id: true, firstName: true, lastName: true, email: true, location: { select: { name: true } }, staffSessions: { where: { expiresAt: { gt: now } }, select: { lastSeenAt: true } } },
      orderBy: [{ location: { name: "asc" } }, { firstName: "asc" }, { lastName: "asc" }],
    }),
  ]);
  return {
    enabled: !!org?.staffAppEnabled,
    emailOn: emailConfigured(),
    people: people.map((p) => ({
      id: p.id,
      name: `${p.firstName} ${p.lastName}`,
      shop: p.location.name,
      hasEmail: !!readStaffEmail(p.email),
      phones: p.staffSessions.length,
      lastSeen: p.staffSessions.reduce<Date | null>((a, s) => (!a || s.lastSeenAt > a ? s.lastSeenAt : a), null),
    })),
  };
}

export async function setStaffApp(ctx: MemberContext, enabled: boolean): Promise<void> {
  await db.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { staffAppEnabled: true } });
    await tx.organization.update({ where: { id: ctx.organization.id }, data: { staffAppEnabled: enabled } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "StaffApp", objectId: ctx.organization.id, before: { enabled: before.staffAppEnabled }, after: { enabled } });
  });
}

/** Signs one person's phones out of the staff app. */
export async function signOutStaffPhones(ctx: MemberContext, employeeId: string): Promise<{ error: string } | { message: string }> {
  const e = await db.employee.findFirst({ where: { id: employeeId, entity: { organizationId: ctx.organization.id } }, select: { id: true, firstName: true } });
  if (!e) return { error: "That person wasn't found." };
  const r = await db.staffSession.deleteMany({ where: { employeeId: e.id } });
  await recordAudit(db, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "StaffSession", objectId: e.id, after: { phones: r.count } });
  return { message: `${e.firstName} is signed out of the staff app on every phone.` };
}
