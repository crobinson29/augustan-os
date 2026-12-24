"use client";

import { useActionState, useState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import {
  createDepositFileAction,
  createPrenoteFileAction,
  emailPayStubsAction,
  saveAchSettingsAction,
  saveBankAccountsAction,
  setDirectDepositLiveAction,
  type DdState,
} from "./direct-deposit-actions";

const button = "rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50";
const quiet = "rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-page disabled:opacity-50";

function Saved({ state }: { state: DdState }) {
  if (!state.saved) return null;
  return (
    <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
      {state.saved}
    </p>
  );
}

/** The yellow banner shown everywhere direct deposit appears while the switch is off. */
export function TrialBanner() {
  return (
    <p role="note" className="rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-sm font-medium text-warn">
      Trial mode, no money will move. Files made now (pay runs and bill payments by ACH) are TEST files with zeroed account numbers.
    </p>
  );
}

export function LiveSwitch({ entityId, live, canChange }: { entityId: string; live: boolean; canChange: boolean }) {
  const [state, action, pending] = useActionState<DdState, FormData>(setDirectDepositLiveAction, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="on" value={live ? "0" : "1"} />
      <p className="text-sm text-ink">
        Direct deposit: <span className={live ? "font-semibold text-good" : "font-semibold text-warn"}>{live ? "Live" : "Trial mode"}</span>
      </p>
      {canChange ? (
        live ? (
          <div>
            <button type="submit" disabled={pending} className={quiet}>
              Turn off (back to trial mode)
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Type ENABLE to make real files" hint="Real files move money once uploaded to your bank.">
              <input name="confirm" autoComplete="off" className={inputClass} />
            </Field>
            <button type="submit" disabled={pending} className={button}>
              Turn on
            </button>
          </div>
        )
      ) : (
        <p className="text-xs text-muted">Only an owner can change this.</p>
      )}
      <FormError message={state.error} />
      <Saved state={state} />
    </form>
  );
}

const achLabels: [string, string, string][] = [
  ["companyName", "Company name (16 characters)", "Shows on employees' bank statements."],
  ["companyId", "Company ID (10 characters)", "From your bank; often 1 followed by the EIN."],
  ["originRouting", "Your bank's routing number", "The bank sending the money."],
  ["immediateDestination", "Immediate destination", "The routing number your bank says to use (often the same)."],
  ["destinationName", "Bank name", "Up to 23 characters."],
  ["immediateOrigin", "Immediate origin", "9 or 10 characters from your bank."],
  ["originName", "Name on the file (optional)", "Defaults to the company name."],
];

export function AchForm({ entityId, initial, canChange }: { entityId: string; initial: Record<string, string>; canChange: boolean }) {
  const [state, action, pending] = useActionState<DdState, FormData>(saveAchSettingsAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="entityId" value={entityId} />
      <div className="grid gap-3 sm:grid-cols-2">
        {achLabels.map(([name, label, hint]) => (
          <Field key={name} label={label} hint={hint}>
            <input name={name} defaultValue={initial[name] ?? ""} disabled={!canChange} autoComplete="off" className={inputClass} />
          </Field>
        ))}
      </div>
      <FormError message={state.error} />
      <Saved state={state} />
      {canChange ? (
        <div>
          <button type="submit" disabled={pending} className={button}>
            {pending ? "Saving…" : "Save ACH details"}
          </button>
        </div>
      ) : null}
    </form>
  );
}

type Saved2 = { accountType: string; last4: string; splitKind: string; splitValue: string } | null;

/** Owners only. Numbers are never sent back to the page: blank boxes keep what's saved. */
export function BankAccountsForm({ employeeId, first, second }: { employeeId: string; first: { accountType: string; last4: string } | null; second: Saved2 }) {
  const [state, action, pending] = useActionState<DdState, FormData>(saveBankAccountsAction, {});
  const [two, setTwo] = useState(second !== null);
  const typeSelect = (name: string, value: string) => (
    <select name={name} defaultValue={value || "CHECKING"} className={inputClass}>
      <option value="CHECKING">Checking</option>
      <option value="SAVINGS">Savings</option>
    </select>
  );
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="employeeId" value={employeeId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Routing number" hint={first ? "Blank keeps the saved account." : undefined}>
          <input name="routing1" inputMode="numeric" autoComplete="off" className={inputClass} placeholder={first ? "•••••••••" : ""} />
        </Field>
        <Field label="Account number" hint={first ? `Saved: ••••${first.last4}` : undefined}>
          <input name="account1" inputMode="numeric" autoComplete="off" className={inputClass} placeholder={first ? `••••${first.last4}` : ""} />
        </Field>
        <Field label="Type">{typeSelect("type1", first?.accountType ?? "CHECKING")}</Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink">
        <input type="checkbox" name="second" checked={two} onChange={(e) => setTwo(e.target.checked)} /> Split with a second account
      </label>
      {two ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Second routing number" hint={second ? "Blank keeps the saved account." : undefined}>
            <input name="routing2" inputMode="numeric" autoComplete="off" className={inputClass} />
          </Field>
          <Field label="Second account number" hint={second ? `Saved: ••••${second.last4}` : undefined}>
            <input name="account2" inputMode="numeric" autoComplete="off" className={inputClass} />
          </Field>
          <Field label="Type">{typeSelect("type2", second?.accountType ?? "SAVINGS")}</Field>
          <Field label="Second account gets">
            <select name="splitKind" defaultValue={second?.splitKind || "FIXED"} className={inputClass}>
              <option value="FIXED">A fixed amount ($)</option>
              <option value="PERCENT">A percent of take-home pay</option>
            </select>
          </Field>
          <Field label="Amount or percent" hint="The first account gets the rest.">
            <input name="splitValue" defaultValue={second?.splitValue ?? ""} className={inputClass} placeholder="e.g. 100.00 or 25" />
          </Field>
        </div>
      ) : null}
      {first ? (
        <label className="flex items-center gap-2 text-sm text-bad">
          <input type="checkbox" name="removeAll" /> Remove direct deposit (paper check)
        </label>
      ) : null}
      <FormError message={state.error} />
      <Saved state={state} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Saving…" : "Save direct deposit"}
        </button>
      </div>
    </form>
  );
}

export function MakePrenoteFile({ entityId, count }: { entityId: string; count: number }) {
  const [state, action, pending] = useActionState<DdState, FormData>(createPrenoteFileAction, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(`Make a REAL prenote file for ${count} account${count === 1 ? "" : "s"}? No money moves.`)) e.preventDefault();
      }}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="entityId" value={entityId} />
      <FormError message={state.error} />
      <div>
        <button type="submit" disabled={pending || count === 0} className={quiet}>
          {pending ? "Making…" : `Make prenote file (${count})`}
        </button>
      </div>
    </form>
  );
}

export function MakeLiveFile({ runId, reissue, lines }: { runId: string; reissue: boolean; lines: { id: string; label: string }[] }) {
  const [state, action, pending] = useActionState<DdState, FormData>(createDepositFileAction, {});
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!confirm(reissue ? "Make a re-issue file with REAL account numbers?" : "Make the REAL direct deposit file? The pay run can't be voided afterwards.")) e.preventDefault();
      }}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="runId" value={runId} />
      {reissue ? (
        <>
          <Field label="Why a re-issue?" hint="E.g. the bank returned a deposit. Required.">
            <input name="reissueReason" className={inputClass} />
          </Field>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 text-[13.5px] font-medium text-ink">Paychecks to include</legend>
            {lines.map((l) => (
              <label key={l.id} className="flex items-center gap-2">
                <input type="checkbox" name="lineId" value={l.id} /> {l.label}
              </label>
            ))}
          </fieldset>
        </>
      ) : null}
      <FormError message={state.error} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Making…" : reissue ? "Make re-issue file" : "Make the real file"}
        </button>
      </div>
    </form>
  );
}

export function EmailStubs({ runId }: { runId: string }) {
  const [state, action, pending] = useActionState<DdState, FormData>(emailPayStubsAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="runId" value={runId} />
      <div>
        <button type="submit" disabled={pending} className={quiet}>
          Email pay stubs
        </button>
      </div>
      <FormError message={state.error} />
      <Saved state={state} />
    </form>
  );
}
