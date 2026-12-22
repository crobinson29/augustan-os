// The tabs of Schedule: the plan, Availability (when people can work), Timecards (the hours actually worked), the Time clock and the Staff app (schedules on phones).
import Link from "next/link";

const tabs = [
  { key: "schedule", label: "Schedule", href: "/schedule" },
  { key: "availability", label: "Availability", href: "/schedule/availability" },
  { key: "timecards", label: "Timecards", href: "/schedule/timecards" },
  { key: "clock", label: "Time clock", href: "/schedule/time-clock" },
  { key: "staff", label: "Staff app", href: "/schedule/staff-app" },
] as const;

export function ScheduleTabs({ active, query }: { active: (typeof tabs)[number]["key"]; query: Record<string, string> }) {
  const q = `?${new URLSearchParams(query)}`;
  return (
    <nav aria-label="Schedule" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${t.href}${q}`}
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
