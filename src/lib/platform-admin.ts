import "server-only";
import { notFound } from "next/navigation";
import { isPlatformAdmin } from "@/lib/platform-admins";
import { getCurrentUser, type CurrentUser } from "@/lib/session";

export { isPlatformAdmin } from "@/lib/platform-admins";

/**
 * Platform admins run Augustan itself (division prices and costs), across all organizations. They
 * are named only by email in PLATFORM_ADMIN_EMAILS (src/lib/platform-admins.ts). Everyone else,
 * signed in or not, gets "not found", so customers never learn the page exists. The account must
 * already exist with that email (emails are unique, so nobody else can sign up with it afterwards).
 */
export async function requirePlatformAdmin(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user || !isPlatformAdmin(user.email)) notFound();
  return user;
}
