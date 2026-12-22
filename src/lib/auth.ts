import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { db } from "@/lib/db";
import { emailConfigured } from "@/lib/email";
import { RESET_LINK_MINUTES } from "@/lib/email-format";
import { lockedMessage } from "@/lib/lockout";
import { activeLock, clearSignInLock, recordFailedSignIn } from "@/lib/lockout-data";
import { PASSWORD_MAX, PASSWORD_MIN, passwordProblem } from "@/lib/password-policy";
import { archiveCurrentChats } from "@/modules/os/chat-history";

/**
 * Sign-in configuration (Better Auth). Users sign up and sign in with email + password.
 * Passwords are stored only as one-way hashes. Sessions last 7 days and are kept in
 * a secure, http-only cookie that page scripts cannot read.
 *
 * Needs BETTER_AUTH_SECRET and BETTER_AUTH_URL in .env. Open sign-up only works when
 * ALLOW_SIGNUP="true" (on your own computer); online, admins add people from Settings.
 *
 * Two extra rules run inside every sign-in request, so no page can skip them:
 * - Passwords must pass `passwordProblem` (src/lib/password-policy.ts) whenever one is set.
 * - 5 failed sign-ins in a row lock the email for a while (src/lib/lockout.ts).
 */

/** Endpoints that set a password, and the field holding the new one. */
const passwordFields: Record<string, string> = {
  "/sign-up/email": "password",
  "/change-password": "newPassword",
  "/reset-password": "newPassword",
  "/set-password": "newPassword",
};

const textOf = (v: unknown) => (typeof v === "string" ? v : "");
/** Whether anyone may create an account (true only when ALLOW_SIGNUP="true"). */
export function signUpAllowed(): boolean {
  return process.env.ALLOW_SIGNUP === "true";
}

export const auth = betterAuth({
  database: prismaAdapter(db, { provider: "postgresql" }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: PASSWORD_MIN,
    maxPasswordLength: PASSWORD_MAX,
    disableSignUp: !signUpAllowed(),
    // "Forgot password?": a link by email (only once email is set up), good for an hour, used once.
    resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      if (!emailConfigured()) return;
      // Loaded here: password-links.ts uses this file.
      const { sendResetPasswordEmail } = await import("@/lib/password-links");
      await sendResetPasswordEmail(user, url);
    },
    onPasswordReset: async ({ user }) => {
      // The link reached their inbox, so the email is theirs; a lock from wrong guesses ends.
      await db.user.update({ where: { id: user.id }, data: { emailVerified: true } });
      await clearSignInLock(user.email);
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-out") {
        // The chat so far moves to Previous conversations. Never blocks signing out.
        const session = await getSessionFromCtx(ctx).catch(() => null);
        if (session) await archiveCurrentChats(session.user.id).catch((e) => console.error("Moving the chat to previous conversations failed:", e));
        return;
      }
      if (ctx.path === "/sign-in/email") {
        const lock = await activeLock(textOf(ctx.body?.email));
        if (lock?.lockedUntil) throw new APIError("TOO_MANY_REQUESTS", { message: lockedMessage(lock.lockedUntil, new Date()) });
        return;
      }
      const field = passwordFields[ctx.path];
      if (!field) return;
      // Changing a password: check it against the signed-in person's email and name too.
      const session = ctx.path === "/sign-up/email" ? null : await getSessionFromCtx(ctx).catch(() => null);
      const problem = passwordProblem(textOf(ctx.body?.[field]), {
        email: textOf(ctx.body?.email) || session?.user.email,
        name: textOf(ctx.body?.name) || session?.user.name,
      });
      if (problem) throw new APIError("BAD_REQUEST", { message: problem });
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/email") return;
      const email = textOf(ctx.body?.email);
      if (!email) return;
      const returned = ctx.context.returned;
      if (!isAPIError(returned)) {
        await clearSignInLock(email);
        // A chat left from a session that ended without signing out (e.g. a deploy) moves to Previous conversations.
        const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
        if (user) await archiveCurrentChats(user.id).catch((e) => console.error("Moving the chat to previous conversations failed:", e));
      }
      else if (returned.statusCode === 401) await recordFailedSignIn(email);
    }),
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
