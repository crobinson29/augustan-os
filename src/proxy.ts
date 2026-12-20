import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * A quick first check on every page request: visitors without a sign-in cookie are
 * sent to the sign-in page.
 *
 * This only checks that the cookie exists, not that it is valid. The real check
 * happens on the server in `src/lib/session.ts` before any business data is read.
 */
const publicPaths = ["/sign-in", "/sign-up"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (publicPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }
  if (!getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Skip sign-in API calls, the nightly jobs (they check CRON_SECRET themselves), Next.js
  // internals and static files.
  matcher: ["/((?!api/auth|api/cron|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
