import Link from "next/link";
import { Suspense } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { SignOutButton } from "@/components/sign-out-button";
import { roleLabels } from "@/lib/roles";
import { requireMember } from "@/lib/session";

/** Layout for every signed-in page: sidebar on the left, page on the right. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <AppSidebar
        footer={
          <Suspense fallback={<div className="h-16" />}>
            <SidebarAccount />
          </Suspense>
        }
      />
      <main className="flex-1 overflow-x-auto px-8 py-6">{children}</main>
    </>
  );
}

/** Who is signed in. Also sends signed-out visitors to the sign-in page. */
async function SidebarAccount() {
  const { user, organization, role } = await requireMember();
  return (
    <div className="border-t border-zinc-200 px-5 py-4 text-sm dark:border-zinc-800">
      <p className="truncate font-medium">{user.name}</p>
      <p className="truncate text-xs text-zinc-500">
        {organization.name} · {roleLabels[role]}
      </p>
      <div className="flex gap-3">
        <Link
          href="/account"
          className="mt-2 text-xs text-zinc-500 underline-offset-2 hover:text-zinc-900 hover:underline dark:hover:text-zinc-100"
        >
          Change password
        </Link>
        <SignOutButton />
      </div>
    </div>
  );
}
