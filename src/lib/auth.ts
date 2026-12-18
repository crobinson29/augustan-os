import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/lib/db";

/**
 * Sign-in configuration (Better Auth). Users sign up and sign in with email + password.
 * Passwords are stored only as one-way hashes. Sessions last 7 days and are kept in
 * a secure, http-only cookie that page scripts cannot read.
 *
 * Needs BETTER_AUTH_SECRET and BETTER_AUTH_URL in .env. Open sign-up only works when
 * ALLOW_SIGNUP="true" (on your own computer); online, admins add people from Settings.
 */
/** Whether anyone may create an account (true only when ALLOW_SIGNUP="true"). */
export function signUpAllowed(): boolean {
  return process.env.ALLOW_SIGNUP === "true";
}

export const auth = betterAuth({
  database: prismaAdapter(db, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
    disableSignUp: !signUpAllowed(),
  },
  advanced: {
    database: {
      // Our tables use UUID ids.
      generateId: "uuid",
    },
  },
  // Must be the last plugin: lets server actions set the sign-in cookie.
  plugins: [nextCookies()],
});
