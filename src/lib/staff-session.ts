import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { STAFF_COOKIE, STAFF_SESSION_DAYS } from "@/modules/scheduling/staff-app";
import { endStaffSession, staffFromSession, type StaffMember } from "@/modules/scheduling/staff-auth-data";

/**
 * Who is signed in to the staff app (/staff): an employee, from their own session cookie. This is
 * separate from requireMember: a staff session never opens any other page, and a member's sign-in
 * never opens the staff app. Every /staff page and action starts with requireStaff().
 */
export const requireStaff = cache(async (): Promise<StaffMember> => {
  await connection();
  const staff = await staffFromSession((await cookies()).get(STAFF_COOKIE)?.value);
  if (!staff) redirect("/staff/sign-in");
  return staff;
});

export async function setStaffCookie(secret: string) {
  (await cookies()).set(STAFF_COOKIE, secret, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/staff",
    maxAge: STAFF_SESSION_DAYS * 86_400,
  });
}

export async function clearStaffCookie() {
  const jar = await cookies();
  await endStaffSession(jar.get(STAFF_COOKIE)?.value);
  jar.delete({ name: STAFF_COOKIE, path: "/staff" });
}
