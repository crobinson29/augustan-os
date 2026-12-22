import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loadStaffApp } from "@/modules/scheduling/staff-auth-data";
import { card, Notices, one, primary } from "../../inventory/shared";
import { ScheduleTabs } from "../schedule-tabs";
import { inviteStaffAction, setStaffAppAction, signOutStaffAction } from "./actions";

const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

export default function Page({ searchParams }: PageProps<"/schedule/staff-app">) {
  return (
    <>
      <PageHeader title="Schedule" description="Staff app: staff see their own shifts, who they work with, and swap shifts on their phones." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <StaffApp searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function StaffApp({ searchParams }: { searchParams: PageProps<"/schedule/staff-app">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const data = await loadStaffApp(organization.id);
  const isAdmin = hasRole(role, "ADMIN");
  const withEmail = data.people.filter((p) => p.hasEmail).length;

  return (
    <div className="mt-6 flex flex-col gap-4">
      <ScheduleTabs active="staff" query={{}} />
      <Notices error={one(params.error)} done={one(params.done)} />

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">How it works</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-zinc-600 dark:text-zinc-400">
          <li>Staff open <strong>/staff</strong> on this site on their phone and get a sign-in link at the email on their employee page. No password.</li>
          <li>They see only their own shifts in <strong>published</strong> weeks (four weeks ahead), the first name and last initial of who works with them, and shift swaps. Never pay or anything else.</li>
          <li>They can offer a shift and take one a coworker offers at their shop. A manager approves every swap on the Schedule page.</li>
          <li>Phones stay signed in for 60 days. Turning the app off, or someone leaving, signs them out.</li>
        </ul>
        {!data.emailOn && <p className="mt-3 text-sm text-warn">Email isn&apos;t set up, so sign-in links can&apos;t be sent (Settings → Email).</p>}
        {isAdmin ? (
          <form action={setStaffAppAction} className="mt-4 flex items-center gap-3">
            <input type="hidden" name="enabled" value={data.enabled ? "off" : "on"} />
            <span className="text-sm">
              The staff app is <strong>{data.enabled ? "on" : "off"}</strong>.
            </span>
            <button className={data.enabled ? secondary : primary}>{data.enabled ? "Turn off" : "Turn on"}</button>
          </form>
        ) : (
          <p className="mt-4 text-sm">The staff app is <strong>{data.enabled ? "on" : "off"}</strong>. Admins and owners turn it on and send links.</p>
        )}
      </section>

      <section className={`${card} p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Staff</h2>
          {isAdmin && data.enabled && data.emailOn && withEmail > 0 && (
            <form action={inviteStaffAction}>
              <button className={primary}>Email a sign-in link to everyone ({withEmail})</button>
            </form>
          )}
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="py-1 pr-3 font-medium">Name</th>
                <th className="py-1 pr-3 font-medium">Shop</th>
                <th className="py-1 pr-3 font-medium">Email</th>
                <th className="py-1 pr-3 font-medium">Phones signed in</th>
                {isAdmin && <th className="py-1 font-medium" />}
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <tr key={p.id} className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="py-2 pr-3">{p.name}</td>
                  <td className="py-2 pr-3">{p.shop}</td>
                  <td className="py-2 pr-3">{p.hasEmail ? "On file" : <span className="text-warn">None: add it on their employee page</span>}</td>
                  <td className="py-2 pr-3">
                    {p.phones}
                    {p.lastSeen && <span className="text-zinc-500"> · last seen {p.lastSeen.toISOString().slice(0, 10)}</span>}
                  </td>
                  {isAdmin && (
                    <td className="py-2">
                      <div className="flex flex-wrap justify-end gap-2">
                        {data.enabled && data.emailOn && p.hasEmail && (
                          <form action={inviteStaffAction}>
                            <input type="hidden" name="employee" value={p.id} />
                            <button className={secondary}>Email link</button>
                          </form>
                        )}
                        {p.phones > 0 && (
                          <form action={signOutStaffAction}>
                            <input type="hidden" name="employee" value={p.id} />
                            <button className={secondary}>Sign out phones</button>
                          </form>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
