import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import type { Role } from "@/generated/prisma/enums";

/**
 * The one place the app finds out who is signed in and what they may do.
 * Every page and action that touches business data goes through these functions,
 * so access rules can't be forgotten in one spot.
 */

export type CurrentUser = { id: string; name: string; email: string };

/** The signed-in user, or null. Checked once per request even if called many times. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email } = session.user;
  return { id, name, email };
});

/** The signed-in user; sends visitors to the sign-in page. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  return user;
}

export type MemberContext = {
  user: CurrentUser;
  organization: { id: string; name: string; slug: string; baseCurrency: string };
  role: Role;
};

/**
 * The signed-in user plus the organization they are working in and their role there.
 * Sends visitors to sign in, and new users with no organization to set one up.
 */
export const requireMember = cache(async (): Promise<MemberContext> => {
  const user = await requireUser();
  // For now a user works in their first organization. Switching between several
  // organizations comes later.
  const membership = await db.membership.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "asc" },
    include: { organization: { select: { id: true, name: true, slug: true, baseCurrency: true } } },
  });
  if (!membership) redirect("/onboarding");
  return { user, organization: membership.organization, role: membership.role };
});

/** Like requireMember, but also refuses users whose role is below `required`. */
export async function requireRole(required: Role): Promise<MemberContext> {
  const ctx = await requireMember();
  if (!hasRole(ctx.role, required)) {
    throw new Error(`This needs the ${required.toLowerCase()} role or higher.`);
  }
  return ctx;
}
