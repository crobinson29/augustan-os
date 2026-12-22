import Link from "next/link";
import { Suspense } from "react";
import { Wordmark } from "@/components/brand";
import { SignOutButton } from "@/components/sign-out-button";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { roleLabels } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { divisionCards } from "@/modules/billing/billing-data";
import { previousConversations } from "@/modules/os/chat-history";

/**
 * Layout of the Augustan OS home (/os), the first page after signing in: a navy sidebar with
 * the Divisions drop-down (every division from the database: open ones link to their pages,
 * others say Subscribe or Coming soon), then the page.
 */
export default function OsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full w-full flex-col md:flex-row">
      <aside className="flex w-full shrink-0 flex-col bg-navy text-[#c9d1df] md:sticky md:top-0 md:h-screen md:w-62 md:overflow-y-auto">
        <div className="px-5 pt-5 pb-3">
          <Link href="/os" className="block">
            <Wordmark onDark className="text-[17px]" />
            <span className="block text-[12.5px] text-[#8592a8]">Business operating system</span>
          </Link>
        </div>
        <Suspense fallback={<div className="h-40" />}>
          <OsMenu />
        </Suspense>
      </aside>
      <main className="flex min-h-[80vh] min-w-0 flex-1 flex-col md:h-screen md:min-h-0">{children}</main>
    </div>
  );
}

const item = "block whitespace-nowrap rounded-md px-2.5 py-2 text-[14.5px] hover:bg-[#141e33] hover:text-white";
const heading = "mx-2 mt-4 mb-1 text-xs font-semibold text-[#6b7891]";

async function OsMenu() {
  const { user, organization, role } = await requireMember();
  const [{ cards }, previous] = await Promise.all([divisionCards(organization.id), previousConversations(user.id, organization.id)]);
  return (
    <>
      <nav aria-label="Main" className="flex flex-col px-3 pb-4 md:flex-1">
        <Link href="/os" aria-current="page" className={`${item} bg-[#1b2a4a] font-medium text-white shadow-[inset_2px_0_0_#5b93ff] hover:bg-[#1b2a4a]`}>
          Home
        </Link>
        <details open className="group mt-1">
          <summary className="flex min-h-10 cursor-pointer list-none items-center rounded-md px-2.5 py-2 text-[14.5px] hover:bg-[#141e33] hover:text-white [&::-webkit-details-marker]:hidden">
            Divisions
            <span aria-hidden="true" className="ml-auto text-[#8592a8] transition group-open:rotate-90">›</span>
          </summary>
          <ul className="mt-0.5 ml-2 flex flex-col gap-0.5 border-l border-[#243049] pl-2">
            {cards.map((c) => (
              <li key={c.id}>
                {c.access.state === "open" ? (
                  <Link href={c.homePath} className={item}>
                    {c.name}
                  </Link>
                ) : c.access.state === "coming_soon" ? (
                  <span className="flex items-center gap-2 px-2.5 py-2 text-[14px] text-[#6b7891]">
                    {c.name} <span className="text-[11px]">Coming soon</span>
                  </span>
                ) : (
                  <Link href={c.access.state === "locked" ? "/settings/billing" : `/plans#${c.slug}`} className={`${item} flex items-center gap-2`}>
                    {c.name} <span className="text-[11px] text-[#e5a54b]">{c.access.state === "locked" ? "Locked" : "Subscribe"}</span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </details>
        <details className="group/prev mt-1">
          <summary className="flex min-h-10 cursor-pointer list-none items-center rounded-md px-2.5 py-2 text-[14.5px] hover:bg-[#141e33] hover:text-white [&::-webkit-details-marker]:hidden">
            Previous conversations
            <span aria-hidden="true" className="ml-auto text-[#8592a8] transition group-open/prev:rotate-90">›</span>
          </summary>
          {previous.length === 0 ? (
            <p className="ml-4 px-2.5 py-2 text-[13px] text-[#6b7891]">None yet. Your chat moves here when you sign out.</p>
          ) : (
            <ul className="mt-0.5 ml-2 flex max-h-72 flex-col gap-0.5 overflow-y-auto border-l border-[#243049] pl-2">
              {previous.map((c) => (
                <li key={c.id}>
                  <Link href={`/os?c=${c.id}`} className="block rounded-md px-2.5 py-1.5 hover:bg-[#141e33] hover:text-white" title={c.title}>
                    <span className="block truncate text-[13.5px]">{c.title}</span>
                    <span className="block text-[11.5px] text-[#6b7891]">{c.endedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </details>
        <p className={heading}>Account</p>
        <Link href="/settings" className={item}>
          Settings
        </Link>
        {isPlatformAdmin(user.email) ? (
          <Link href="/platform" className={item}>
            Platform admin
          </Link>
        ) : null}
      </nav>
      <div className="hidden border-t border-[#1d273b] px-5 pt-3.5 pb-4.5 text-sm md:block">
        <p className="truncate font-medium text-white">{user.name}</p>
        <p className="truncate text-[12.5px] text-[#8592a8]">
          {organization.name} · {roleLabels[role]}
        </p>
        <div className="mt-1.5 flex gap-3.5">
          <Link href="/account" className="text-[12.5px] text-[#8592a8] underline underline-offset-2 hover:text-white">
            Change password
          </Link>
          <SignOutButton className="text-[12.5px] text-[#8592a8] underline underline-offset-2 hover:text-white disabled:opacity-50" />
        </div>
      </div>
    </>
  );
}
