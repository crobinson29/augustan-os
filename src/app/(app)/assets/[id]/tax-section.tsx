import { inputClass } from "@/components/form";
import { money, toDecimalString } from "@/lib/money";
import { addMonths, monthAmount, type AssetTerms } from "@/modules/finance/assets";
import { isRealProperty, taxClasses, taxSchedule, type TaxClass, type TaxConvention } from "@/modules/finance/macrs";
import { card, primary } from "../../inventory/shared";
import { saveAssetTaxAction } from "../actions";

// Tax depreciation (MACRS) next to the books: what the tax return deducts each year, which is not
// what the books record. Nothing here is posted.

const label = "flex flex-col gap-1 text-sm";

/** The books' depreciation in a calendar year (by the asset's own schedule, up to a disposal). */
function bookYear(terms: AssetTerms, year: number): bigint {
  let total = 0n;
  for (let m = `${year}-01`; m <= `${year}-12`; m = addMonths(m, 1)) {
    if (terms.disposedMonth && m >= terms.disposedMonth) break;
    total += monthAmount(terms, m);
  }
  return total;
}

export function TaxSection({
  asset,
  terms,
  isAdmin,
  fmt,
  thisYear,
  currency,
}: {
  asset: { id: string; cost: bigint; taxClass: string | null; taxConvention: string; taxSection179: bigint; taxBonusBp: number; disposedOn: Date | null };
  terms: AssetTerms;
  isAdmin: boolean;
  fmt: (c: bigint) => string;
  thisYear: number;
  currency: string;
}) {
  const cls = asset.taxClass as TaxClass | null;
  const schedule = cls
    ? taxSchedule({
        cls,
        convention: (asset.taxConvention === "MID_QUARTER" ? "MID_QUARTER" : "HALF_YEAR") as TaxConvention,
        cost: asset.cost,
        section179: asset.taxSection179,
        bonusBp: asset.taxBonusBp,
        inService: terms.inServiceMonth,
        disposedOn: asset.disposedOn ? asset.disposedOn.toISOString().slice(0, 10) : null,
      })
    : [];
  const cell = (c: bigint) => (c === 0n ? "" : fmt(c));
  return (
    <section id="tax" className={`${card} p-4`}>
      <h2 className="font-semibold">Tax depreciation (MACRS)</h2>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        What the tax return deducts each year (Form 4562), next to what the books record. Worked out here, never posted: the books keep their own depreciation. Tax years are calendar years.
        Check the class, section 179 and bonus with whoever prepares the return.
      </p>
      {isAdmin && (
        <form action={saveAssetTaxAction} className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="id" value={asset.id} />
          <label className={label}>
            MACRS class
            <select name="taxClass" defaultValue={asset.taxClass ?? ""} className={inputClass}>
              <option value="">Not tracked</option>
              {taxClasses.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Convention
            <select name="convention" defaultValue={asset.taxConvention} className={inputClass}>
              <option value="HALF_YEAR">Half-year</option>
              <option value="MID_QUARTER">Mid-quarter</option>
            </select>
          </label>
          <label className={label}>
            Section 179
            <input name="section179" inputMode="decimal" defaultValue={asset.taxSection179 > 0n ? toDecimalString(money(asset.taxSection179, currency)) : ""} placeholder="0.00" className={`${inputClass} w-32`} />
          </label>
          <label className={label}>
            Bonus (%)
            <input name="bonus" inputMode="decimal" defaultValue={asset.taxBonusBp ? String(asset.taxBonusBp / 100) : ""} placeholder="0" className={`${inputClass} w-24`} />
          </label>
          <button className={primary}>Save</button>
        </form>
      )}
      {isAdmin && (
        <p className="mt-2 text-xs text-zinc-500">
          Real property (27.5 and 39 years) is always mid-month. Use mid-quarter when more than 40% of a year&apos;s equipment was placed in service in October to December (Fixed assets
          shows the test). Section 179 is limited by the business&apos;s taxable income and a yearly dollar cap, which aren&apos;t checked here.
        </p>
      )}
      {!cls ? (
        <p className="mt-3 text-sm text-zinc-500">Not tracked for tax yet.{isAdmin ? " Choose its class above." : " An admin or owner sets it up."}</p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-zinc-500">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th className="py-2 pr-4 font-medium">Year</th>
              <th className="py-2 pr-4 font-medium">Rate</th>
              <th className="py-2 pr-4 text-right font-medium">Section 179</th>
              <th className="py-2 pr-4 text-right font-medium">Bonus</th>
              <th className="py-2 pr-4 text-right font-medium">MACRS</th>
              <th className="py-2 pr-4 text-right font-medium">Tax total</th>
              <th className="py-2 pr-4 text-right font-medium">Books</th>
              <th className="py-2 text-right font-medium">Tax basis left</th>
            </tr>
          </thead>
          <tbody>
            {schedule.map((y) => (
              <tr key={y.year} className={`border-b border-zinc-100 last:border-0 dark:border-zinc-900 ${y.year === thisYear ? "font-semibold" : ""}`}>
                <td className="py-2 pr-4">{y.year}</td>
                <td className="py-2 pr-4 text-zinc-500">{y.rateText}</td>
                <td className="py-2 pr-4 text-right">{cell(y.section179)}</td>
                <td className="py-2 pr-4 text-right">{cell(y.bonus)}</td>
                <td className="py-2 pr-4 text-right">{fmt(y.macrs)}</td>
                <td className="py-2 pr-4 text-right">{fmt(y.total)}</td>
                <td className="py-2 pr-4 text-right text-zinc-500">{fmt(bookYear(terms, y.year))}</td>
                <td className="py-2 text-right">{fmt(y.left)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {cls && isRealProperty(cls) && <p className="mt-2 text-xs text-zinc-500">Straight line by the month from the middle of the month placed in service.</p>}
    </section>
  );
}
