/**
 * The staff app (pure, no database): employees sign in on their phone with a one-time link sent
 * to the email on their employee page, and see only their own schedule, who they work with, and
 * shift swaps. Secrets (link and session) are random; only their SHA-256 is stored. Data side in
 * ./staff-auth-data.ts; the pages are under src/app/staff.
 */
import { createHash, randomBytes } from "node:crypto";
import { readableShift } from "./schedule";
import { overlaps, type DatedShift } from "./swaps";

export const STAFF_LINK_MINUTES = 30;
export const STAFF_SESSION_DAYS = 60;
export const STAFF_LINKS_PER_HOUR = 3;
export const STAFF_COOKIE = "augustan_staff";
/** How far ahead staff see their published shifts. */
export const STAFF_DAYS_AHEAD = 27;

export const newStaffSecret = () => randomBytes(32).toString("base64url");
export const staffDigest = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const isStaffSecret = (s: string) => /^[A-Za-z0-9_-]{43}$/.test(s);

/** A plain email address (lower case), or null. */
export function readStaffEmail(text: string): string | null {
  const e = text.trim().toLowerCase();
  return e.length <= 200 && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(e) ? e : null;
}

/** Whether another sign-in link may be sent: at most 3 an hour per person. */
export function mayGetLink(recentCreatedAt: readonly Date[], now: Date): boolean {
  return recentCreatedAt.filter((d) => now.getTime() - d.getTime() < 3_600_000).length < STAFF_LINKS_PER_HOUR;
}

/** Whether a link can still be used. */
export function linkUsable(link: { expiresAt: Date; usedAt: Date | null } | null, now: Date): boolean {
  return !!link && !link.usedAt && link.expiresAt > now;
}

export function staffLinkEmail(p: { firstName: string; company: string; url: string }) {
  return {
    subject: `Your schedule at ${p.company}`,
    text:
      `Hi ${p.firstName},\n\n` +
      `Open this link on your phone to see your schedule at ${p.company}:\n\n${p.url}\n\n` +
      `It works once and for ${STAFF_LINK_MINUTES} minutes. After that your phone stays signed in; you can ask for a new link any time on the sign-in page.\n\n` +
      `If you didn't ask for this, you can ignore it.`,
  };
}

/** "Sam R.": what coworkers see of each other. */
export const shortName = (first: string, last: string) => `${first.trim()}${last.trim() ? ` ${last.trim()[0].toUpperCase()}.` : ""}`;

export type PlacedShift = DatedShift & { locationId: string };

/** Coworkers at the same shop whose shifts overlap this one (also past midnight), earliest first. */
export function workingWith(mine: PlacedShift, others: readonly (PlacedShift & { name: string })[]): { name: string; time: string }[] {
  return others
    .filter((o) => o.locationId === mine.locationId && overlaps(mine, o))
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.name.localeCompare(b.name))
    .map((o) => ({ name: o.name, time: `${o.date === mine.date ? "" : "day before, "}${readableShift({ start: o.start, end: o.end, breakMinutes: 0 })}` }));
}
