"use client";

import { useActionState, useState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import type { AccountType } from "@/generated/prisma/enums";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { accountTypeLabels } from "@/modules/finance/accounts";
import { parseImportAmount } from "@/modules/finance/imports";
import { RETAINED_EARNINGS_CODE } from "@/modules/finance/opening-balances";
import { readTrialBalance, saveOpening, type SaveState, type TrialBalanceState } from "./actions";

type Account = { id: string; code: string; name: string; type: AccountType };

const smallButton =
  "rounded-md border border-zinc-300 px-3 py-2 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";

export function OpeningForm({
  entityId,
  currency,
  accounts,
  initial,
  initialAsOf,
}: {
  entityId: string;
  currency: string;
  accounts: Account[];
  /** Account id → current opening amount, as text like "1250.50". */
  initial: Record<string, string>;
  initialAsOf: string;
}) {
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [asOf, setAsOf] = useState(initialAsOf);
  const [saved, saveAction, saving] = useActionState<SaveState, FormData>(saveOpening, {});
  const [tb, readAction, reading] = useActionState<TrialBalanceState, FormData>(readTrialBalance, {});
  const [assign, setAssign] = useState<Record<number, string>>({});
  const [applied, setApplied] = useState<TrialBalanceState | null>(null);

  const cents = (text: string) => parseImportAmount(text ?? "", currency);
  const fmt = (n: bigint) => formatMoney(money(n, currency));
  const asText = (n: bigint) => toDecimalString(money(n, currency));

  // Live totals: owned − owed − owners' money = retained earnings (worked out).
  let owned = 0n;
  let owed = 0n;
  let equity = 0n;
  let unreadable = false;
  for (const a of accounts) {
    if (a.code === RETAINED_EARNINGS_CODE) continue;
    const v = cents(values[a.id] ?? "");
    if (v === null) {
      unreadable = true;
      continue;
    }
    if (a.type === "ASSET") owned += v;
    else if (a.type === "LIABILITY") owed += v;
    else equity += v;
  }
  const retained = owned - owed - equity;

  function applyTrialBalance() {
    if (!tb.values) return;
    const next: Record<string, bigint> = {};
    for (const [id, v] of Object.entries(tb.values)) next[id] = BigInt(v);
    // Rows the person matched to an account by hand.
    tb.unmatched?.forEach((row, i) => {
      const account = accounts.find((a) => a.id === assign[i]);
      if (!account) return;
      const dmc = BigInt(row.debitMinusCredit);
      next[account.id] = (next[account.id] ?? 0n) + (account.type === "ASSET" ? dmc : -dmc);
    });
    setValues(Object.fromEntries(accounts.map((a) => [a.id, next[a.id] ? asText(next[a.id]) : ""])));
    if (tb.asOf) setAsOf(tb.asOf);
    setApplied(tb);
  }

  const groups: AccountType[] = ["ASSET", "LIABILITY", "EQUITY"];
  const unmatchedLeft = tb.unmatched?.filter((_, i) => !assign[i]).length ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <h2 className="text-sm font-semibold">Fill from QuickBooks (optional)</h2>
        <p className="mb-3 text-xs text-zinc-500">
          In QuickBooks: Reports → Trial Balance → set the date to your last day in QuickBooks → Export → CSV.
          Augustan matches each line to an account by number or name; you check the result before saving.
        </p>
        <form action={readAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="entityId" value={entityId} />
          <label className="text-sm">
            <span className="font-medium">Trial balance CSV</span>
            <input name="file" type="file" accept=".csv,text/csv" required className={`${inputClass} py-1.5`} />
          </label>
          <button type="submit" disabled={reading} className={smallButton}>
            {reading ? "Reading…" : "Read file"}
          </button>
        </form>
        <div className="mt-3">
          <FormError message={tb.error} />
        </div>
        {tb.values && applied !== tb ? (
          <div className="mt-3 flex flex-col gap-3 text-sm">
            <p>
              Found {tb.matched?.length ?? 0} balance-sheet accounts
              {tb.asOf ? ` as of ${tb.asOf}` : ""}. Income and expense lines (
              {fmt(BigInt(tb.profitInFile ?? "0"))} {BigInt(tb.profitInFile ?? "0") < 0n ? "loss" : "profit"}) go into
              retained earnings automatically.
            </p>
            {tb.unmatched && tb.unmatched.length > 0 ? (
              <div>
                <p className="mb-2 text-amber-800 dark:text-amber-300">
                  {tb.unmatched.length} {tb.unmatched.length === 1 ? "line has" : "lines have"} no matching account. Choose
                  one for each, or leave it to go into retained earnings. Add missing accounts in the chart of accounts
                  first if needed.
                </p>
                <ul className="flex flex-col gap-2">
                  {tb.unmatched.map((row, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-3">
                      <span className="w-64 truncate">{row.name}</span>
                      <span className="w-36 text-right tabular-nums">
                        {fmt(BigInt(row.debitMinusCredit) < 0n ? -BigInt(row.debitMinusCredit) : BigInt(row.debitMinusCredit))}{" "}
                        {BigInt(row.debitMinusCredit) < 0n ? "Cr" : "Dr"}
                      </span>
                      <span className="w-80">
                      <select
                        aria-label={`Account for ${row.name}`}
                        value={assign[i] ?? ""}
                        onChange={(e) => setAssign({ ...assign, [i]: e.target.value })}
                        className={`${inputClass} mt-0 py-1`}
                      >
                        <option value="">Leave out (goes into retained earnings)</option>
                        {groups.map((type) => (
                          <optgroup key={type} label={accountTypeLabels[type]}>
                            {accounts
                              .filter((a) => a.type === type && a.code !== RETAINED_EARNINGS_CODE)
                              .map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.code} {a.name}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <button type="button" onClick={applyTrialBalance} className={smallButton}>
                Fill the form below{unmatchedLeft > 0 ? ` (${unmatchedLeft} left out)` : ""}
              </button>
            </div>
          </div>
        ) : null}
        {applied === tb && tb.values ? (
          <p role="status" className="mt-3 text-sm text-green-700 dark:text-green-400">
            Filled in from the file. Check the amounts below, then save.
          </p>
        ) : null}
      </section>

      <form action={saveAction} className="flex flex-col gap-4">
        <input type="hidden" name="entityId" value={entityId} />
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Balances as of" hint="Your last day in the old books. Augustan records everything after it.">
            <input
              name="asOf"
              type="date"
              required
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              className={`${inputClass} w-44`}
            />
          </Field>
        </div>
        <FormError message={saved.error} />
        {saved.saved ? (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            {saved.saved}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-3">
          {groups.map((type) => (
            <section key={type} className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
              <h3 className="px-4 pt-3 text-sm font-semibold">{accountTypeLabels[type]}</h3>
              <p className="px-4 text-xs text-zinc-500">
                {type === "ASSET"
                  ? "What the business owned. Use a minus for accumulated depreciation or an overdrawn account."
                  : type === "LIABILITY"
                    ? "What it owed."
                    : "Money the owners put in (or took out, with a minus)."}
              </p>
              <ul className="mt-2 pb-2">
                {accounts
                  .filter((a) => a.type === type)
                  .map((a) => (
                    <li key={a.id} className="flex items-center gap-2 border-t border-zinc-100 px-4 py-1.5 dark:border-zinc-900">
                      <label htmlFor={`amount_${a.id}`} className="flex-1 text-sm">
                        <span className="mr-1.5 font-mono text-xs text-zinc-500">{a.code}</span>
                        {a.name}
                      </label>
                      {a.code === RETAINED_EARNINGS_CODE ? (
                        <span className="w-32 text-right text-sm font-medium tabular-nums" title="Worked out so everything balances">
                          {unreadable ? "–" : fmt(retained)}
                        </span>
                      ) : (
                        <input
                          id={`amount_${a.id}`}
                          name={`amount_${a.id}`}
                          inputMode="decimal"
                          placeholder="0.00"
                          value={values[a.id] ?? ""}
                          onChange={(e) => setValues({ ...values, [a.id]: e.target.value })}
                          className={`${inputClass} mt-0 !w-28 shrink-0 py-1 text-right tabular-nums ${cents(values[a.id] ?? "") === null ? "border-red-500" : ""}`}
                        />
                      )}
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg bg-zinc-100 px-4 py-3 text-sm tabular-nums dark:bg-zinc-900">
          <span>Owned {fmt(owned)}</span>
          <span>Owed {fmt(owed)}</span>
          <span>Owners&apos; money {fmt(equity)}</span>
          <span className="font-medium">
            Retained earnings (worked out) {unreadable ? "–" : fmt(retained)}
          </span>
          <button
            type="submit"
            disabled={saving || unreadable}
            className="ml-auto rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {saving ? "Saving…" : "Save opening balances"}
          </button>
        </div>
        <p className="text-xs text-zinc-500">
          Retained earnings is the profit built up before Augustan. It is worked out as owned − owed − owners&apos; money, so
          the books always balance. Compare it with the retained earnings plus this year&apos;s profit in QuickBooks.
        </p>
      </form>
    </div>
  );
}
