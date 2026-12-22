"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { Wordmark } from "@/components/brand";
import { activeHref } from "@/lib/nav";

type NavItem = { href: string; label: string };

const sections: { title: string; items: NavItem[] }[] = [
  {
    title: "Finance",
    items: [
      { href: "/", label: "Dashboard" },
      { href: "/flash", label: "Daily flash" },
      { href: "/command", label: "Ask Augustan" },
      { href: "/accounts", label: "Chart of accounts" },
      { href: "/bank", label: "Bank" },
      { href: "/loans", label: "Loans" },
      { href: "/sales-tax", label: "Sales tax" },
      { href: "/assets", label: "Fixed assets" },
      { href: "/reports", label: "Reports" },
      { href: "/forecast", label: "Forecast" },
      { href: "/tools", label: "Calculators" },
    ],
  },
  {
    // The same pages as before at the same addresses, grouped for day-to-day bookkeeping.
    title: "Bookkeeping",
    items: [
      { href: "/bookkeeping/review", label: "Review queue" },
      { href: "/bookkeeping/rules", label: "Rules" },
      { href: "/bank/reconcile", label: "Reconcile" },
      { href: "/transactions", label: "Journal entries" },
      { href: "/accounts/month-end", label: "Month-end close" },
    ],
  },
  {
    title: "Business",
    items: [
      { href: "/customers", label: "Customers & vendors" },
      { href: "/invoices", label: "Invoices" },
      { href: "/bills", label: "Bills" },
      { href: "/inventory", label: "Inventory & recipes" },
      { href: "/purchasing", label: "Purchasing" },
      { href: "/documents", label: "Documents" },
      { href: "/schedule", label: "Schedule" },
      { href: "/payroll", label: "Payroll" },
    ],
  },
  {
    title: "Admin",
    items: [{ href: "/settings", label: "Settings" }],
  },
];

const allHrefs = sections.flatMap((s) => s.items.map((i) => i.href));

/** The navy sidebar: name, a way back to the divisions, the menu, and who is signed in. */
export function AppSidebar({ footer }: { footer?: React.ReactNode }) {
  return (
    <aside className="flex w-full shrink-0 flex-col bg-navy text-[#c9d1df] md:sticky md:top-0 md:h-screen md:w-62 md:overflow-y-auto [scrollbar-color:#243049_transparent] [scrollbar-width:thin]">
      <div className="px-5 pt-5 pb-3">
        <Link href="/" className="block">
          <Wordmark onDark className="text-[17px]" />
          <span className="block text-[12.5px] text-[#8592a8]">Financial intelligence</span>
        </Link>
      </div>
      <Link
        href="/divisions"
        className="mx-3 mt-1.5 mb-2.5 flex min-h-10 items-center gap-2 rounded-lg border border-[#243049] bg-[#111a2e] px-2.5 py-2 text-[13.5px] font-medium text-[#e6ebf4] hover:border-[#3b5bdb]"
      >
        <span aria-hidden="true">‹</span> Divisions
        <span className="ml-auto font-normal text-[#8592a8]">Finance</span>
      </Link>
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

/** The menu: a column on wide screens, one scrolling row on phones. */
function NavMenu({ pathname }: { pathname: string | null }) {
  const current = activeHref(pathname, allHrefs);
  return (
    <nav
      aria-label="Main"
      className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:gap-0 md:overflow-visible md:pt-1 md:pb-4"
    >
      {sections.map((section) => (
        <div key={section.title} className="flex shrink-0 md:block">
          <p className="mx-2 mt-4 mb-1 hidden text-xs font-semibold text-[#6b7891] md:block">
            {section.title}
          </p>
          <ul className="flex gap-1 md:flex-col md:gap-0.5">
            {section.items.map((item) => {
              const active = item.href === current;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`block whitespace-nowrap rounded-md px-2.5 py-2 text-[14.5px] ${
                      active
                        ? "bg-[#1b2a4a] font-medium text-white shadow-[inset_2px_0_0_#5b93ff]"
                        : "hover:bg-[#141e33] hover:text-white"
                    }`}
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
