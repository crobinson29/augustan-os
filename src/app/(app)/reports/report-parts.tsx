// Building blocks shared by the report pages: the company and date pickers, the report
// tabs, and amounts that click through to the transactions behind them.
import Link from "next/link";
import { inputClass } from "@/components/form";
import { formatMoney, money } from "@/lib/money";
import type { ReportScope } from "@/modules/finance/report-data";
import type { Period } from "@/modules/finance/reports";

export type ReportTab = "pl" | "bs" | "cf" | "budget" | "forecast" | "tools";

const tabs: { key: ReportTab; label: string; href: string }[] = [
  { key: "pl", label: "Profit & loss", href: "/reports" },
  { key: "bs", label: "Balance sheet", href: "/reports/balance-sheet" },
  { key: "cf", label: "Cash flow", href: "/reports/cash-flow" },
  { key: "budget", label: "Budget vs actual", href: "/reports/budget" },
  // Their own pages (no report dates in the address), shown with Reports in the sidebar.
  { key: "forecast", label: "Forecast", href: "/forecast" },
  { key: "tools", label: "Calculators", href: "/tools" },
];

export function ReportTabs({ active, query }: { active: ReportTab; query: string }) {
  return (
    <nav aria-label="Reports" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.key === "forecast" || t.key === "tools" || !query ? t.href : `${t.href}?${query}`}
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

/**
 * The company picker and dates. A plain form (GET), so every report has a shareable
 * address. mode "range" shows from/to; mode "date" shows one "as of" date.
 */
export function ReportFilters({
  action,
  scope,
  mode,
  from,
  to,
  quick,
  shop,
}: {
  action: string;
  scope: ReportScope;
  mode: "range" | "date";
  from?: string;
  to: string;
  quick: (Period & { key: string })[];
  /** Optional shop picker: "" = all shops, "none" = not tied to a shop, or a shop id. */
  shop?: { value: string; options: { id: string; name: string }[] };
}) {
  const shopQuery = shop?.value ? `&shop=${shop.value}` : "";
  return (
    <div className="flex flex-col gap-2">
      <form action={action} className="flex flex-wrap items-end gap-3">
        {scope.entities.length > 1 ? (
          <label className="text-sm">
            <span className="font-medium">Company</span>
            <select name="entity" defaultValue={scope.key} className={`${inputClass} w-56`}>
              <option value="all">All companies combined</option>
              {scope.entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name="entity" value={scope.key} />
        )}
        {shop && shop.options.length > 0 ? (
          <label className="text-sm">
            <span className="font-medium">Shop</span>
            <select name="shop" defaultValue={shop.value} className={`${inputClass} w-44`}>
              <option value="">All shops</option>
              {shop.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              <option value="none">Whole company (no shop)</option>
            </select>
          </label>
        ) : null}
        {mode === "range" ? (
          <label className="text-sm">
            <span className="font-medium">From</span>
            <input type="date" name="from" defaultValue={from} required className={`${inputClass} w-40`} />
          </label>
        ) : null}
        <label className="text-sm">
          <span className="font-medium">{mode === "range" ? "To" : "As of"}</span>
          <input type="date" name="to" defaultValue={to} required className={`${inputClass} w-40`} />
        </label>
        <button
          type="submit"
          className="rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          Show
        </button>
      </form>
      <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {quick.map((p) => (
          <Link
            key={p.key}
            href={`${action}?entity=${scope.key}&from=${p.from}&to=${p.to}${shopQuery}`}
            className="text-zinc-600 underline underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50"
          >
            {p.label}
          </Link>
        ))}
      </p>
      {scope.problem ? <p className="text-xs text-amber-700 dark:text-amber-400">{scope.problem}</p> : null}
    </div>
  );
}

/** An amount that opens the account's ledger for the same company, dates and column. */
export function Amount({
  value,
  currency,
  href,
  strong,
}: {
  value: bigint;
  currency: string;
  href?: string;
  strong?: boolean;
}) {
  const text = value === 0n ? "–" : formatMoney(money(value, currency));
  const cls = `${strong ? "font-semibold" : ""} ${value < 0n ? "text-red-700 dark:text-red-400" : ""}`;
  if (!href || value === 0n) return <span className={cls}>{text}</span>;
  return (
    <Link href={href} className={`${cls} underline-offset-2 hover:underline`} title="See the transactions behind this">
      {text}
    </Link>
  );
}

/** Link to an account's ledger. location: a shop id, "none" (no shop) or undefined (all). */
export function ledgerHref(input: {
  scope: string;
  code: string;
  from?: string;
  to: string;
  location?: string | null;
  entity?: string;
}): string {
  const p = new URLSearchParams({ entity: input.entity ?? input.scope, code: input.code, to: input.to });
  if (input.from) p.set("from", input.from);
  if (input.location !== undefined) p.set("location", input.location ?? "none");
  return `/reports/ledger?${p}`;
}

/**
 * "Whole company / By shop" switch for the balance sheet and cash flow. Only shown when one
 * company with shops is chosen (combined companies have no shared shop columns).
 */
export function ShopViewToggle({ action, query, byShop }: { action: string; query: string; byShop: boolean }) {
  const base = new URLSearchParams(query);
  base.delete("view");
  const shopQuery = new URLSearchParams(base);
  shopQuery.set("view", "shop");
  const link = (active: boolean, href: string, label: string) => (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "rounded-md bg-zinc-900 px-3 py-1 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          : "rounded-md border border-zinc-300 px-3 py-1 text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      }
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Columns" className="flex gap-2">
      {link(!byShop, `${action}?${base}`, "Whole company")}
      {link(byShop, `${action}?${shopQuery}`, "By shop")}
    </nav>
  );
}

/** Columns for a by-shop report: each shop, then "No shop" when anything has no shop. */
export function shopColumns(
  locations: { id: string; name: string }[],
  used: Iterable<string | null>,
): { id: string | null; label: string }[] {
  const columns: { id: string | null; label: string }[] = locations.map((l) => ({ id: l.id, label: l.name }));
  if ([...used].some((c) => c === null)) columns.push({ id: null, label: "No shop" });
  return columns;
}

/** "Download CSV" and "Download PDF" for a report tab, with the page's own filters. */
export function ReportDownloads({ report, query }: { report: "pl" | "bs" | "cf" | "budget"; query: string }) {
  const href = (format: "csv" | "pdf") => `/reports/export?${new URLSearchParams({ report, format })}&${query}`;
  return (
    <p className="flex gap-3 text-xs">
      <a href={href("csv")} className="text-accent hover:underline">Download CSV</a>
      <a href={href("pdf")} className="text-accent hover:underline">Download PDF</a>
    </p>
  );
}
