// Tabs that join pages shown under one sidebar item (Dashboard + Daily flash, Bank + Loans).
// The pages keep their own addresses; only the menu groups them.
import Link from "next/link";

const groups = {
  overview: [
    { key: "dashboard", label: "Dashboard", href: "/" },
    { key: "flash", label: "Daily flash", href: "/flash" },
  ],
  banking: [
    { key: "bank", label: "Accounts & activity", href: "/bank" },
    { key: "loans", label: "Loans", href: "/loans" },
    { key: "deposits", label: "Card deposits", href: "/bank/deposits" },
    { key: "returns", label: "Returned payments", href: "/bank/returns" },
  ],
} as const;

type Group = keyof typeof groups;

export function GroupTabs<G extends Group>({ group, active }: { group: G; active: (typeof groups)[G][number]["key"] }) {
  return (
    <nav aria-label="Sections" className="mt-4 flex flex-wrap gap-2">
      {groups[group].map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={
            t.key === active
              ? "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
              : "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          }
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
