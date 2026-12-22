// The two tabs of Chart of accounts: the accounts themselves, and Expenses (every expense
// account with what was spent on it, per shop).
import Link from "next/link";

const tabs = [
  { key: "accounts", label: "Accounts", href: "/accounts" },
  { key: "expenses", label: "Expenses", href: "/accounts/expenses" },
  { key: "assets", label: "Fixed assets", href: "/assets" },
] as const;

export function AccountTabs({ active, entity }: { active: (typeof tabs)[number]["key"]; entity?: string }) {
  const query = entity ? `?${new URLSearchParams({ entity })}` : "";
  return (
    <nav aria-label="Chart of accounts" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${t.href}${query}`}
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
