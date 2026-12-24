import Link from "next/link";
import { db } from "@/lib/db";

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export const primary = "rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40";
export const card = "rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950";

const tabs = [
  { key: "items", label: "Items", href: "/inventory" },
  { key: "counts", label: "Counts", href: "/inventory/counts" },
  { key: "movements", label: "Waste & transfers", href: "/inventory/movements" },
  { key: "recipes", label: "Recipes", href: "/inventory/recipes" },
  { key: "menu", label: "Menu items", href: "/inventory/menu" },
  { key: "purchasing", label: "Purchasing", href: "/purchasing" },
] as const;

/** Items / Counts / Recipes. */
export function InventoryTabs({ active, entity }: { active: (typeof tabs)[number]["key"]; entity?: string }) {
  const query = entity ? `?${new URLSearchParams({ entity })}` : "";
  return (
    <nav aria-label="Inventory" className="flex flex-wrap gap-2">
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

/** The company chosen with ?entity= (else the first), and the others to switch to. */
export async function pickEntity(organizationId: string, wanted: string) {
  const entities = await db.entity.findMany({
    where: { organizationId, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, currency: true, targetFoodCostBp: true },
  });
  return { entity: entities.find((e) => e.id === wanted) ?? entities[0] ?? null, entities };
}

export function EntitySwitch({ entities, current, path }: { entities: { id: string; name: string }[]; current: string; path: string }) {
  if (entities.length < 2) return null;
  return (
    <span className="flex flex-wrap gap-3 text-sm">
      {entities.filter((e) => e.id !== current).map((e) => (
        <Link key={e.id} href={`${path}?entity=${e.id}`} className="underline">Switch to {e.name}</Link>
      ))}
    </span>
  );
}

export function Notices({ error, done }: { error: string; done: string }) {
  return (
    <>
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{done}</p> : null}
    </>
  );
}
