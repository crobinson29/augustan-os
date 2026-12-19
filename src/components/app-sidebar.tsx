"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

type NavItem = { href: string; label: string };

const sections: { title: string; items: NavItem[] }[] = [
  {
    title: "Finance",
    items: [
      { href: "/", label: "Dashboard" },
      { href: "/command", label: "Ask Augustan" },
      { href: "/accounts", label: "Chart of accounts" },
      { href: "/transactions", label: "Transactions" },
      { href: "/franchise-fees", label: "Franchise fees" },
      { href: "/reports", label: "Reports" },
      { href: "/tools", label: "Calculators" },
    ],
  },
  {
    title: "Business",
    items: [
      { href: "/customers", label: "Customers & vendors" },
      { href: "/invoices", label: "Invoices" },
      { href: "/bills", label: "Bills" },
    ],
  },
  {
    title: "Admin",
    items: [{ href: "/settings", label: "Settings" }],
  },
];

function isActive(pathname: string | null, href: string): boolean {
  if (pathname === null) return false;
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppSidebar({ footer }: { footer?: React.ReactNode }) {
  return (
    <aside className="sticky top-0 flex h-screen w-60 shrink-0 flex-col overflow-y-auto border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
      <div className="px-5 py-5">
        <Link href="/" className="block">
          <span className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Augustan OS
          </span>
          <span className="block text-xs text-zinc-500">Financial intelligence</span>
        </Link>
      </div>
      {/* Reading the current address can wait for the request (e.g. /accounts/<id>),
          so the menu first shows without a highlight, then highlights the current page. */}
      <Suspense fallback={<NavMenu pathname={null} />}>
        <ActiveNavMenu />
      </Suspense>
      {footer}
    </aside>
  );
}

function ActiveNavMenu() {
  return <NavMenu pathname={usePathname()} />;
}

function NavMenu({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-6 px-3 pb-6">
      {sections.map((section) => (
        <div key={section.title}>
          <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">
            {section.title}
          </p>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={
                      active
                        ? "block rounded-md bg-zinc-100 px-2 py-1.5 text-sm font-medium text-zinc-950 dark:bg-zinc-800 dark:text-zinc-50"
                        : "block rounded-md px-2 py-1.5 text-sm text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-50"
                    }
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
