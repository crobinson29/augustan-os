import Link from "next/link";
import { Suspense } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { SignOutButton } from "@/components/sign-out-button";
import { roleLabels } from "@/lib/roles";
import { requireMember } from "@/lib/session";

/** Layout for every signed-in page: navy sidebar on the left (on top on phones), page on the right. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full w-full flex-col md:flex-row">
      <AppSidebar
        footer={
          <Suspense fallback={<div className="hidden h-20 md:block" />}>
            <SidebarAccount />
          </Suspense>
        }
      />
      <main className="min-w-0 flex-1 overflow-x-auto px-4 pt-6 pb-14 sm:px-8 lg:px-10">
        {children}
      </main>
    </div>
  );
}

/** Who is signed in. Also sends signed-out visitors to the sign-in page. */
async function SidebarAccount() {
  const { user, organization, role } = await requireMember();
  return (
    <div className="hidden border-t border-[#1d273b] px-5 pt-3.5 pb-4.5 text-sm md:block">
      <p className="truncate font-medium text-white">{user.name}</p>
      <p className="truncate text-[12.5px] text-[#8592a8]">
        {organization.name} · {roleLabels[role]}
      </p>
      <div className="mt-1.5 flex gap-3.5">
        <Link
          href="/account"
          className="text-[12.5px] text-[#8592a8] underline underline-offset-2 hover:text-white"
        >
          Change password
        </Link>
        <SignOutButton className="text-[12.5px] text-[#8592a8] underline underline-offset-2 hover:text-white disabled:opacity-50" />
      </div>
    </div>
  );
}
