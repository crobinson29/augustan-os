import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { updatingPage } from "@/lib/maintenance";
import { currentMaintenance } from "@/lib/maintenance-data";
import { auth } from "@/lib/auth";
import { recordRoute } from "@/lib/record-routes";
import { organizationOf, recordInOrganization } from "@/lib/record-access-data";

/**
 * A quick first check on every page request:
 * 1. While a new version of the site is going live, everyone gets the "Updating" page
 *    and sign-in is shut (src/lib/maintenance.ts).
 * 2. Visitors without a sign-in cookie are sent to the sign-in page.
 * 3. An address that opens one record by its ID (src/lib/record-routes.ts) answers 404 when
 *    the record is not in the signed-in user's organization.
 *
 * Step 2 only checks that the cookie exists, not that it is valid. The real check
 * happens on the server in `src/lib/session.ts` before any business data is read.
 */
// /clock/<code> is the time clock tablet: no one signs in there, the code and PINs are checked
// by the page (src/modules/scheduling/time-clock-data.ts).
const publicPaths = ["/sign-in", "/sign-up", "/clock"];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if ((await currentMaintenance()) === "updating") {
    const headers = { "Retry-After": "30", "Cache-Control": "no-store" };
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ message: "Augustan is updating. Try again in a few minutes." }, { status: 503, headers });
    }
    return new NextResponse(updatingPage(), {
      status: 503,
      headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
    });
  }

  if (pathname.startsWith("/api/auth/")) return NextResponse.next();
  if (publicPaths.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }
  if (!getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }

  // 3. A record opened by its ID that isn't in the user's organization: 404 now, because
  //    once the page starts streaming its status can only be 200.
  const record = recordRoute(pathname);
  if (record) {
    const session = await auth.api.getSession({ headers: request.headers });
    // No valid session: the page itself sends them to sign in.
    if (session) {
      const organizationId = await organizationOf(session.user.id);
      if (!organizationId || !(await recordInOrganization(record.kind, record.id, organizationId))) {
        return NextResponse.rewrite(new URL("/record-not-found", request.url), { status: 404 });
      }
    }
  }
  return NextResponse.next();
}

export const config = {
  // Skip the nightly jobs (they check CRON_SECRET and the Updating flag themselves),
  // Next.js internals and static files. Sign-in API calls are included so they can be
  // shut during an update, and are otherwise let through.
  matcher: ["/((?!api/cron|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
