// The tabs of Settings: the organization itself, the POS connection (automatic daily sales)
// approvals for typed-in entries, and the days each shop is closed.
import Link from "next/link";

const tabs = [
  { key: "organization", label: "Organization", href: "/settings" },
  { key: "connections", label: "Connections", href: "/settings/connections" },
  { key: "approvals", label: "Approvals", href: "/settings/approvals" },
  { key: "closed", label: "Closed days", href: "/settings/closed-days" },
  { key: "email", label: "Email", href: "/settings/email" },
  { key: "ai", label: "AI", href: "/settings/ai" },
  { key: "billing", label: "Billing", href: "/settings/billing" },
] as const;

export function SettingsTabs({ active }: { active: (typeof tabs)[number]["key"] }) {
  return (
    <nav aria-label="Settings" className="mt-6 flex flex-wrap gap-2">
      {tabs.map((t) => (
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
