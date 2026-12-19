"use client";

import { useActionState, useState } from "react";
import { FormError, inputClass } from "@/components/form";
import type { AccountGroup } from "@/generated/prisma/enums";
import { accountGroupLabels } from "@/modules/finance/accounts";
import { budgetText, parseBudgetInput, roundToDollar, spreadTotal } from "@/modules/finance/budgets";
import { scaleBy } from "@/modules/finance/calculators";
import { saveBudgetAction, type BudgetSaveState } from "../actions";

type Account = { id: string; code: string; name: string; group: AccountGroup };
type Grid = Record<string, string[]>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SECTIONS: AccountGroup[] = ["REVENUE", "CONTRA_REVENUE", "COST_OF_SALES", "OPERATING_EXPENSE", "OTHER_INCOME", "OTHER_EXPENSE"];
const COSTS: AccountGroup[] = ["COST_OF_SALES", "OPERATING_EXPENSE", "OTHER_EXPENSE"];
const blank = () => Array.from({ length: 12 }, () => "");
const button =
  "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";

/** Cents for a cell, or null when it can't be read. */
const cents = (text: string) => {
  const v = parseBudgetInput(text ?? "");
  return typeof v === "bigint" ? v : null;
};
const money = (n: bigint) =>
  (Number(n) / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function BudgetForm({
  entityId,
  year,
  locationId,
  shopName,
  accounts,
  initial,
  lastYear,
  lastYearMonths,
  lastYearUnfinished,
}: {
  entityId: string;
  year: number;
  /** "" = the whole company (not tied to a shop). */
  locationId: string;
  shopName: string;
  accounts: Account[];
  /** Account id → 12 cells as text. */
  initial: Grid;
  /** Account id → last year's 12 actual amounts in cents, as text. */
  lastYear: Record<string, string[]>;
  /** How many of last year's months have any actuals. */
  lastYearMonths: number;
  /** True while last year is still going on (its latest month is only partly recorded). */
  lastYearUnfinished: boolean;
}) {
  const full = (grid: Grid) => Object.fromEntries(accounts.map((a) => [a.id, grid[a.id] ?? blank()]));
  const [values, setValues] = useState<Grid>(() => full(initial));
  const [yearDraft, setYearDraft] = useState<Record<string, string>>({});
  const [change, setChange] = useState("0");
  const [note, setNote] = useState<string | null>(null);
  const [saved, saveAction, saving] = useActionState<BudgetSaveState, FormData>(saveBudgetAction, {});

  const ordered = SECTIONS.flatMap((g) => accounts.filter((a) => a.group === g));
  const unreadable = ordered.some((a) => values[a.id].some((v) => cents(v) === null));
  const dirty = JSON.stringify(full(initial)) !== JSON.stringify(values);
  const lastYearOf = (id: string) => (lastYear[id] ?? []).map((v) => BigInt(v));
  const monthCents = (id: string) => values[id].map((v) => cents(v) ?? 0n);
  const rowTotal = (id: string) => monthCents(id).reduce((s, v) => s + v, 0n);

  function setCell(id: string, month: number, text: string) {
    setValues((prev) => ({ ...prev, [id]: prev[id].map((v, i) => (i === month ? text : v)) }));
  }

  /** Pasting several cells (e.g. copied from a spreadsheet) fills across and down. */
  function paste(e: React.ClipboardEvent<HTMLInputElement>, id: string, month: number) {
    const text = e.clipboardData.getData("text");
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const rows = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((r) => r.split("\t"));
    const start = ordered.findIndex((a) => a.id === id);
    setValues((prev) => {
      const next = { ...prev };
      rows.forEach((cells, r) => {
        const account = ordered[start + r];
        if (!account) return;
        next[account.id] = next[account.id].map((v, i) =>
          i >= month && i - month < cells.length ? cells[i - month].trim() : v,
        );
      });
      return next;
    });
  }

  function commitYear(id: string) {
    const draft = yearDraft[id];
    setYearDraft((prev) => {
      const rest = { ...prev };
      delete rest[id];
      return rest;
    });
    if (draft === undefined) return;
    const total = cents(draft);
    if (total === null || total === rowTotal(id)) return;
    const months = spreadTotal(total, monthCents(id), lastYearOf(id));
    setValues((prev) => ({ ...prev, [id]: months.map(budgetText) }));
  }

  function fillFromLastYear() {
    const pct = Number(change.replace("%", "").replace("+", ""));
    if (!Number.isFinite(pct) || pct <= -100 || pct > 1000) {
      setNote("Type the change as a percentage, e.g. 5 or -10.");
      return;
    }
    const bps = Math.round(pct * 100);
    setValues(
      Object.fromEntries(
        accounts.map((a) => [a.id, lastYear[a.id] ? lastYearOf(a.id).map((v) => budgetText(roundToDollar(scaleBy(v, bps)))) : blank()]),
      ),
    );
    setYearDraft({});
    setNote(
      `Filled from ${year - 1} actuals ${pct >= 0 ? "+" : ""}${pct}%, rounded to whole dollars. Check the numbers, then save.`,
    );
  }

  function clearAll() {
    setValues(Object.fromEntries(accounts.map((a) => [a.id, blank()])));
    setYearDraft({});
    setNote("Cleared. Nothing is saved until you press Save.");
  }

  // Live totals per month and for the year.
  const sumOf = (groups: AccountGroup[], sign = 1n) =>
    Array.from({ length: 12 }, (_, m) =>
      accounts.filter((a) => groups.includes(a.group)).reduce((s, a) => s + sign * (cents(values[a.id][m]) ?? 0n), 0n),
    );
  const netSales = sumOf(["REVENUE", "CONTRA_REVENUE"]);
  const costs = sumOf(COSTS);
  const otherIncome = sumOf(["OTHER_INCOME"]);
  const profit = netSales.map((v, m) => v + otherIncome[m] - costs[m]);
  const total = (xs: bigint[]) => xs.reduce((s, v) => s + v, 0n);

  const totalRow = (label: string, row: bigint[], strong = false) => (
    <tr className={`border-t border-zinc-200 dark:border-zinc-800 ${strong ? "bg-zinc-50 font-semibold dark:bg-zinc-900" : ""}`}>
      <th scope="row" className="sticky left-0 bg-inherit px-3 py-1.5 text-left font-medium">
        {label}
      </th>
      {row.map((v, m) => (
        <td key={m} className={`px-1 py-1.5 text-right ${v < 0n ? "text-red-700 dark:text-red-400" : ""}`}>
          {money(v)}
        </td>
      ))}
      <td className={`px-2 py-1.5 text-right ${total(row) < 0n ? "text-red-700 dark:text-red-400" : ""}`}>{money(total(row))}</td>
    </tr>
  );

  return (
    <form action={saveAction} className="flex flex-col gap-3">
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="year" value={year} />
      <input type="hidden" name="locationId" value={locationId} />
      <input type="hidden" name="values" value={JSON.stringify(values)} />

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-zinc-200 bg-white p-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
        <label className="flex items-center gap-2">
          <span>Fill from {year - 1} actuals, changed by</span>
          <input
            value={change}
            onChange={(e) => setChange(e.target.value)}
            inputMode="decimal"
            aria-label="Change from last year, in percent"
            className={`${inputClass} mt-0 !w-16 py-1 text-right`}
          />
          <span>%</span>
        </label>
        <button type="button" onClick={fillFromLastYear} disabled={lastYearMonths === 0} className={button}>
          Fill all months
        </button>
        <button type="button" onClick={clearAll} className={button}>
          Clear all
        </button>
        <span className="text-xs text-zinc-500">
          {lastYearMonths === 0
            ? `${shopName} has no ${year - 1} actuals to start from.`
            : lastYearMonths < 12
              ? `Only ${lastYearMonths} ${lastYearMonths === 1 ? "month" : "months"} of ${year - 1} have actuals; the other months stay empty.`
              : `Replaces what's in the grid; nothing is saved until you press Save.`}
          {lastYearUnfinished && lastYearMonths > 0
            ? ` ${year - 1} isn't over yet, so its latest month is incomplete: check that month after filling.`
            : ""}
        </span>
      </div>
      {note ? (
        <p role="status" className="text-sm text-zinc-700 dark:text-zinc-300">
          {note}
        </p>
      ) : null}

      <p className="text-xs text-zinc-500">
        Amounts in dollars. Sales and costs are positive; discounts and refunds negative. Type a yearly total in the Year
        column to spread it over the months (following the months already typed, or last year&apos;s seasons). You can
        paste rows copied from a spreadsheet.
      </p>

      <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full min-w-max text-xs tabular-nums">
          <thead className="text-zinc-500">
            <tr>
              <th className="sticky left-0 bg-white px-3 py-2 text-left font-medium dark:bg-zinc-950">Account</th>
              {MONTHS.map((m) => (
                <th key={m} className="px-1 py-2 text-right font-medium">
                  {m}
                </th>
              ))}
              <th className="px-2 py-2 text-right font-medium">Year</th>
            </tr>
          </thead>
          <tbody>
            {SECTIONS.map((group) => {
              const rows = accounts.filter((a) => a.group === group);
              if (rows.length === 0) return null;
              return [
                <tr key={group}>
                  <th colSpan={14} className="px-3 pt-3 pb-1 text-left font-semibold tracking-wide text-zinc-500 uppercase">
                    <span className="sticky left-3">{accountGroupLabels[group]}</span>
                  </th>
                </tr>,
                ...rows.map((a) => (
                  <tr key={a.id} className="border-t border-zinc-100 dark:border-zinc-900">
                    <th scope="row" className="sticky left-0 max-w-56 truncate bg-white px-3 py-1 text-left font-normal dark:bg-zinc-950" title={`${a.code} ${a.name}`}>
                      <span className="mr-1.5 font-mono text-zinc-500">{a.code}</span>
                      {a.name}
                    </th>
                    {values[a.id].map((v, m) => (
                      <td key={m} className="px-0.5 py-0.5">
                        <input
                          value={v}
                          onChange={(e) => setCell(a.id, m, e.target.value)}
                          onPaste={(e) => paste(e, a.id, m)}
                          inputMode="decimal"
                          aria-label={`${a.name}, ${MONTHS[m]} ${year}`}
                          className={`w-20 rounded border px-1.5 py-1 text-right dark:bg-zinc-900 ${cents(v) === null ? "border-red-500" : "border-zinc-200 dark:border-zinc-800"}`}
                        />
                      </td>
                    ))}
                    <td className="px-0.5 py-0.5">
                      <input
                        value={yearDraft[a.id] ?? budgetText(rowTotal(a.id))}
                        onChange={(e) => setYearDraft({ ...yearDraft, [a.id]: e.target.value })}
                        onBlur={() => commitYear(a.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitYear(a.id);
                          }
                        }}
                        inputMode="decimal"
                        aria-label={`${a.name}, total for ${year}`}
                        title="Type a yearly total to spread it over the months"
                        className="w-24 rounded border border-zinc-300 bg-zinc-50 px-1.5 py-1 text-right font-medium dark:border-zinc-700 dark:bg-zinc-900"
                      />
                    </td>
                  </tr>
                )),
              ];
            })}
            {totalRow("Net sales", netSales)}
            {totalRow("Total costs", costs)}
            {totalRow("Net profit", profit, true)}
          </tbody>
        </table>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving || unreadable}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {saving ? "Saving…" : `Save ${shopName} budget`}
        </button>
        {unreadable ? (
          <span className="text-sm text-red-700 dark:text-red-400">Fix the cells outlined in red first.</span>
        ) : dirty ? (
          <span className="text-sm text-amber-700 dark:text-amber-400">Unsaved changes. Save before switching shop or year.</span>
        ) : null}
        <FormError message={saved.error} />
        {saved.saved && !dirty ? (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            {saved.saved}
          </p>
        ) : null}
      </div>
    </form>
  );
}
