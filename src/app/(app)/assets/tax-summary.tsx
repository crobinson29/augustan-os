import Link from "next/link";
import { midQuarterRequired, taxClasses, taxYearSummary } from "@/modules/finance/macrs";
import { taxAssets } from "@/modules/finance/asset-data";
import { card } from "../inventory/shared";

// The tax year's depreciation across the company (MACRS, never posted), laid out like Form 4562,
// with the mid-quarter test and a download per asset.

const className = (cls: string) => taxClasses.find((c) => c.value === cls)?.label.split(" (")[0] ?? cls;

export async function TaxSummary({ organizationId, entityId, year, thisYear, fmt }: { organizationId: string; entityId: string; year: number; thisYear: number; fmt: (c: bigint) => string }) {
  const assets = await taxAssets(organizationId, entityId);
  if (assets.length === 0) {
    return (
      <section className={`${card} p-4 text-sm`}>
        <h2 className="font-semibold">Tax depreciation</h2>
        <p className="mt-1 text-zinc-600 dark:text-zinc-400">No asset is tracked for tax yet. Open an asset and choose its MACRS class to see what the tax return deducts each year.</p>
      </section>
    );
  }
  const s = taxYearSummary(assets, year);
  const mq = midQuarterRequired(
    assets.map((a) => a.input),
    year,
  );
  const halfYearThatYear = assets.some((a) => a.input.inService.startsWith(`${year}-`) && a.input.convention === "HALF_YEAR" && a.input.cls !== "27.5" && a.input.cls !== "39");
  const years = [thisYear - 2, thisYear - 1, thisYear, thisYear + 1];
  return (
    <section className={`${card} p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Tax depreciation for {year}</h2>
        <nav aria-label="Tax year" className="flex flex-wrap gap-2 text-sm">
          {years.map((y) => (
            <Link
              key={y}
              href={`/assets?entity=${entityId}&taxYear=${y}#tax`}
              aria-current={y === year ? "page" : undefined}
              className={`rounded-md border px-3 py-1 ${y === year ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
            >
              {y}
            </Link>
          ))}
        </nav>
      </div>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        MACRS for the {assets.length} asset{assets.length === 1 ? "" : "s"} tracked for tax, laid out like Form 4562. Worked out here, never posted. Give it to whoever prepares the return.
      </p>
      {mq.required && halfYearThatYear && (
        <p role="status" className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          {(mq.lastQuarterBp / 100).toFixed(0)}% of {year}&apos;s equipment was placed in service in October to December: the IRS then requires the mid-quarter convention for all of
          that year&apos;s equipment. Change those assets to mid-quarter.
        </p>
      )}
      <table id="tax" className="mt-3 w-full text-sm">
        <tbody>
          <tr className="border-b border-zinc-100 dark:border-zinc-900">
            <td className="py-2 pr-4">Section 179 (Part I)</td>
            <td className="py-2 text-right">{fmt(s.section179)}</td>
          </tr>
          <tr className="border-b border-zinc-100 dark:border-zinc-900">
            <td className="py-2 pr-4">Special (bonus) depreciation (line 14)</td>
            <td className="py-2 text-right">{fmt(s.bonus)}</td>
          </tr>
          <tr className="border-b border-zinc-100 dark:border-zinc-900">
            <td className="py-2 pr-4">MACRS on assets placed in service before {year} (line 17)</td>
            <td className="py-2 text-right">{fmt(s.earlier)}</td>
          </tr>
          {s.newByClass.map((r) => (
            <tr key={r.cls} className="border-b border-zinc-100 dark:border-zinc-900">
              <td className="py-2 pr-4">
                {className(r.cls)} placed in service in {year} (line 19): {r.count} asset{r.count === 1 ? "" : "s"}, basis {fmt(r.basis)}
              </td>
              <td className="py-2 text-right">{fmt(r.macrs)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="py-2 pr-4">Total tax depreciation</td>
            <td className="py-2 text-right">{fmt(s.total)}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-sm">
        <a href={`/assets/tax-export?entity=${entityId}&year=${year}`} className="text-accent hover:underline">
          Download every asset for {year} (CSV)
        </a>
      </p>
    </section>
  );
}
