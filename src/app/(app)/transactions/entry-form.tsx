"use client";

import { useActionState, useState } from "react";
import { Field, FormError, SubmitButton, inputClass } from "@/components/form";
import type { AccountType } from "@/generated/prisma/enums";
import { accountTypeLabels } from "@/modules/finance/accounts";
import { recordEntry, type EntryFormState, type EntryFormValues } from "./actions";

export type AccountOption = { id: string; code: string; name: string; type: AccountType };
export type LocationOption = { id: string; name: string; code: string | null };

type Kind = EntryFormValues["kind"];

const kindTabs: { kind: Kind; label: string; help: string }[] = [
  { kind: "MONEY_IN", label: "Money in", help: "Sales, deposits and other money received." },
  { kind: "MONEY_OUT", label: "Money out", help: "Bills, purchases, wages and fees paid." },
  { kind: "TRANSFER", label: "Transfer", help: "Moving money between your own accounts, e.g. register cash to the bank." },
];

/** Labels, allowed account types and which types to list first, per kind. */
export const boxes: Record<Kind, { a: string; aTypes: AccountType[]; b: string; bTypes: AccountType[] }> = {
  MONEY_IN: {
    a: "Deposited to",
    aTypes: ["ASSET"],
    b: "Category",
    bTypes: ["INCOME", "LIABILITY", "EQUITY", "ASSET", "EXPENSE"],
  },
  MONEY_OUT: {
    a: "Paid from",
    aTypes: ["ASSET", "LIABILITY"],
    b: "Category",
    bTypes: ["EXPENSE", "ASSET", "LIABILITY", "EQUITY", "INCOME"],
  },
  TRANSFER: {
    a: "From",
    aTypes: ["ASSET", "LIABILITY"],
    b: "To",
    bTypes: ["ASSET", "LIABILITY"],
  },
};

export function EntryForm({
  entityId,
  currency,
  today,
  accounts,
  locations,
}: {
  entityId: string;
  currency: string;
  today: string;
  accounts: AccountOption[];
  locations: LocationOption[];
}) {
  const [state, formAction, pending] = useActionState<EntryFormState, FormData>(recordEntry, {});
  const [kind, setKind] = useState<Kind>(state.values?.kind ?? "MONEY_IN");
  const box = boxes[kind];
  const v = state.values;
  const keep = v?.kind === kind ? v : undefined;

  return (
    <div>
      <div role="tablist" aria-label="Kind of transaction" className="flex flex-wrap gap-2">
        {kindTabs.map((t) => (
          <button
            key={t.kind}
            type="button"
            role="tab"
            aria-selected={kind === t.kind}
            onClick={() => setKind(t.kind)}
            className={
              kind === t.kind
                ? "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            }
          >
            {t.label}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-500">{kindTabs.find((t) => t.kind === kind)?.help}</p>

      <form
        key={`${kind}:${JSON.stringify(v ?? null)}:${state.saved ?? ""}`}
        action={formAction}
        className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <input type="hidden" name="entityId" value={entityId} />
        <input type="hidden" name="kind" value={kind} />
        <div className="sm:col-span-2 lg:col-span-4">
          <FormError message={state.error} />
          {state.saved ? (
            <p role="status" className="text-sm text-green-700 dark:text-green-400">
              {state.saved}
            </p>
          ) : null}
        </div>
        <Field label="Date">
          <input name="date" type="date" required defaultValue={keep?.date || today} className={inputClass} />
        </Field>
        <Field label={`Amount (${currency})`}>
          <input
            name="amount"
            required
            inputMode="decimal"
            placeholder="0.00"
            defaultValue={keep?.amount}
            className={inputClass}
          />
        </Field>
        <Field label={box.a}>
          <AccountSelect name="accountA" accounts={accounts} types={box.aTypes} defaultValue={keep?.accountA} />
        </Field>
        <Field label={box.b}>
          <AccountSelect name="accountB" accounts={accounts} types={box.bTypes} defaultValue={keep?.accountB} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Description">
            <input
              name="memo"
              required
              maxLength={200}
              placeholder={kind === "MONEY_OUT" ? "e.g. November rent" : "e.g. Card sales, Saturday"}
              defaultValue={keep?.memo}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Location">
          <select name="locationId" defaultValue={keep?.locationId ?? ""} className={inputClass}>
            <option value="">Whole company</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code ? `${l.code} ` : ""}
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex items-end">
          <SubmitButton pending={pending}>{pending ? "Saving…" : "Save"}</SubmitButton>
        </div>
      </form>
    </div>
  );
}

export function AccountSelect({
  name,
  accounts,
  types,
  defaultValue,
}: {
  name: string;
  accounts: AccountOption[];
  types: AccountType[];
  defaultValue?: string;
}) {
  return (
    <select name={name} required defaultValue={defaultValue ?? ""} className={inputClass}>
      <option value="" disabled>
        Choose an account…
      </option>
      {types.map((type) => {
        const options = accounts.filter((a) => a.type === type);
        if (options.length === 0) return null;
        return (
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
  );
}
