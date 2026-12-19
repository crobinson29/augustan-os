"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { Field, FormError, SubmitButton, inputClass } from "@/components/form";
import { accountTypeLabels, accountTypes } from "@/modules/finance/accounts";
import { editEntry, type EditFormState } from "../../actions";
import { AccountSelect, boxes, type AccountOption, type LocationOption } from "../../entry-form";

type Simple = { kind: "MONEY_IN" | "MONEY_OUT" | "TRANSFER"; amount: string; accountA: string; accountB: string; locationId: string };
type Row = { key: number; accountId: string; locationId: string; debit: string; credit: string };

/**
 * Editing a transaction: the simple boxes for money in, money out and transfers, or a
 * line editor for everything else. Saving records a correction (see editEntry).
 */
export function EditForm({
  entryId,
  backHref,
  currency,
  date,
  memo,
  simple,
  lines,
  accounts,
  locations,
}: {
  entryId: string;
  backHref: string;
  currency: string;
  date: string;
  memo: string;
  /** Set for a simple entry: the values for its boxes. */
  simple: Simple | null;
  /** Every entry's lines, amounts as typed text ("125.00"). */
  lines: Omit<Row, "key">[];
  accounts: AccountOption[];
  locations: LocationOption[];
}) {
  const [state, action] = useActionState<EditFormState, FormData>(editEntry, {});
  const [pending, startTransition] = useTransition();
  // Simple entries can switch to the line editor (e.g. to split a payment between shops).
  const [mode, setMode] = useState<"simple" | "lines">(simple ? "simple" : "lines");
  const [rows, setRows] = useState<Row[]>(() => lines.map((l, key) => ({ ...l, key })));
  const [nextKey, setNextKey] = useState(lines.length);

  const set = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const debits = rows.reduce((t, r) => t + cents(r.debit), 0n);
  const credits = rows.reduce((t, r) => t + cents(r.credit), 0n);
  const money = (c: bigint) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(c) / 100);

  return (
    <form
      // Sent with startTransition (not action=…) so what was typed stays if saving fails.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="entryId" value={entryId} />
      <input type="hidden" name="mode" value={mode} />
      <FormError message={state.error} />

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Field label="Date">
          <input name="date" type="date" required defaultValue={date} className={inputClass} />
        </Field>
        <Field label="Description">
          <input name="memo" required maxLength={200} defaultValue={memo} className={inputClass} />
        </Field>
      </div>

      {mode === "simple" && simple ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={`Amount (${currency})`}>
            <input name="amount" required inputMode="decimal" defaultValue={simple.amount} className={inputClass} />
          </Field>
          <Field label={boxes[simple.kind].a}>
            <AccountSelect name="accountA" accounts={accounts} types={boxes[simple.kind].aTypes} defaultValue={simple.accountA} />
          </Field>
          <Field label={boxes[simple.kind].b}>
            <AccountSelect name="accountB" accounts={accounts} types={boxes[simple.kind].bTypes} defaultValue={simple.accountB} />
          </Field>
          <Field label="Location">
            <ShopSelect name="locationId" locations={locations} defaultValue={simple.locationId} />
          </Field>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <input type="hidden" name="lineCount" value={rows.length} />
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="py-1 pr-2 font-medium">Account</th>
                <th className="py-1 pr-2 font-medium">Location</th>
                <th className="w-32 py-1 pr-2 text-right font-medium">Debit</th>
                <th className="w-32 py-1 pr-2 text-right font-medium">Credit</th>
                <th className="w-8">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key}>
                  <td className="py-1 pr-2">
                    <select
                      name={`account_${i}`}
                      aria-label={`Line ${i + 1} account`}
                      value={r.accountId}
                      onChange={(e) => set(r.key, { accountId: e.target.value })}
                      className={`${inputClass} mt-0`}
                    >
                      <option value="">Choose an account…</option>
                      {accountTypes.map((type) => {
                        const options = accounts.filter((a) => a.type === type);
                        return options.length === 0 ? null : (
                          <optgroup key={type} label={accountTypeLabels[type]}>
                            {options.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.code} {a.name}
                              </option>
                            ))}
                          </optgroup>
                        );
                      })}
                    </select>
                  </td>
                  <td className="py-1 pr-2">
                    <ShopSelect
                      name={`location_${i}`}
                      label={`Line ${i + 1} location`}
                      locations={locations}
                      value={r.locationId}
                      onChange={(v) => set(r.key, { locationId: v })}
                    />
                  </td>
                  {(["debit", "credit"] as const).map((side) => (
                    <td key={side} className="py-1 pr-2">
                      <input
                        name={`${side}_${i}`}
                        aria-label={`Line ${i + 1} ${side}`}
                        inputMode="decimal"
                        value={r[side]}
                        onChange={(e) => set(r.key, { [side]: e.target.value })}
                        className={`${inputClass} mt-0 text-right tabular-nums`}
                      />
                    </td>
                  ))}
                  <td className="py-1 text-center">
                    <button
                      type="button"
                      onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      aria-label={`Remove line ${i + 1}`}
                      className="rounded px-2 py-1 text-muted hover:bg-page hover:text-bad"
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
              <tr className="border-t border-line text-sm">
                <td className="py-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRows((rs) => [...rs, { key: nextKey, accountId: "", locationId: "", debit: "", credit: "" }]);
                      setNextKey((k) => k + 1);
                    }}
                    className="text-accent hover:underline"
                  >
                    + Add a line
                  </button>
                </td>
                <td className="py-2 pr-2 text-right text-xs text-muted">Totals</td>
                <td className="py-2 pr-2 text-right font-medium tabular-nums">{money(debits)}</td>
                <td className="py-2 pr-2 text-right font-medium tabular-nums">{money(credits)}</td>
                <td />
              </tr>
            </tbody>
          </table>
          <p role="status" className={`mt-1 text-xs ${debits === credits ? "text-good" : "text-bad"}`}>
            {debits === credits ? "Balanced." : `Off by ${money(debits > credits ? debits - credits : credits - debits)}: debits and credits must be equal.`}
          </p>
        </div>
      )}

      {simple ? (
        <button type="button" onClick={() => setMode(mode === "simple" ? "lines" : "simple")} className="self-start text-sm text-accent hover:underline">
          {mode === "simple" ? "Edit line by line instead (e.g. to split it between shops)" : "Back to the simple form"}
        </button>
      ) : null}

      <p className="text-xs text-muted">
        Saving keeps the books honest: the original is cancelled on its own date and the new version recorded in its
        place, so reports for that period show the corrected figures and the history shows what changed.
      </p>
      <div className="flex items-center gap-4">
        <SubmitButton pending={pending}>{pending ? "Saving…" : "Save changes"}</SubmitButton>
        <Link href={backHref} className="text-sm text-accent hover:underline">
          Cancel
        </Link>
      </div>
    </form>
  );
}

/** Typed text to cents for the running totals ("1,250.5" → 125050n); 0 for anything else. */
function cents(text: string): bigint {
  const t = text.replace(/[,\s$]/g, "");
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(t);
  if (!m) return 0n;
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
}

function ShopSelect({
  name,
  label,
  locations,
  defaultValue,
  value,
  onChange,
}: {
  name: string;
  label?: string;
  locations: LocationOption[];
  defaultValue?: string;
  value?: string;
  onChange?: (value: string) => void;
}) {
  return (
    <select
      name={name}
      aria-label={label}
      {...(onChange ? { value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value) } : { defaultValue })}
      className={`${inputClass} ${onChange ? "mt-0" : ""}`}
    >
      <option value="">Whole company</option>
      {locations.map((l) => (
        <option key={l.id} value={l.id}>
          {l.code ? `${l.code} ` : ""}
          {l.name}
        </option>
      ))}
    </select>
  );
}
