import Link from "next/link";

const tabs = [
  { key: "review", label: "Review queue", href: "/bookkeeping/review" },
  { key: "rules", label: "Rules", href: "/bookkeeping/rules" },
] as const;

/** Review queue / Rules. */
export function BookkeepingTabs({ active, entity }: { active: (typeof tabs)[number]["key"]; entity?: string }) {
  const query = entity ? `?${new URLSearchParams({ entity })}` : "";
  return (
    <nav aria-label="Bookkeeping" className="flex flex-wrap gap-2">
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
