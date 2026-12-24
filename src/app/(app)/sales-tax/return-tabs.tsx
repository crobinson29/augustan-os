import Link from "next/link";

// One tab per sales tax return of a company (e.g. "State sales tax", "City tax"), on the Sales tax
// page and its settings. "+ Add a return" opens an empty settings form (?return=new).

const pill = (on: boolean) =>
  `rounded-md border px-3 py-1 ${on ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`;

export function ReturnTabs({
  path,
  entityId,
  returns,
  current,
  canAdd,
}: {
  path: "/sales-tax" | "/sales-tax/settings";
  entityId: string;
  returns: { id: string; name: string }[];
  current: string | null;
  canAdd: boolean;
}) {
  if (returns.length < 2 && !canAdd) return null;
  return (
    <nav aria-label="Return" className="flex flex-wrap gap-2 text-sm">
      {returns.map((r) => (
        <Link key={r.id} href={`${path}?entity=${entityId}&return=${r.id}`} aria-current={r.id === current ? "page" : undefined} className={pill(r.id === current)}>
          {r.name}
        </Link>
      ))}
      {canAdd && (
        <Link href={`/sales-tax/settings?entity=${entityId}&return=new`} aria-current={current === "new" ? "page" : undefined} className={pill(current === "new")}>
          + Add a return
        </Link>
      )}
    </nav>
  );
}
