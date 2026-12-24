"use client";

import { useActionState, useState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import { maskedTaxId } from "@/lib/tax-ids";
import {
  changePay,
  createEmployee,
  rehireEmployee,
  savePayrollSettings,
  terminateEmployee,
  updateEmployee,
  type PayrollFormState,
} from "./actions";

type Option = { value: string; label: string };
type Values = Record<string, string | boolean>;

/** Matches w4Forms in modules/payroll/employees.ts (this file runs in the browser). */
const w4FormOptions: Option[] = [
  { value: "CURRENT", label: "2020 or later" },
  { value: "PRE_2020", label: "2019 or earlier (allowances)" },
];

const button = "rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:opacity-50";

function Saved({ state }: { state: PayrollFormState }) {
  if (!state.saved) return null;
  return (
    <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
      {state.saved}
    </p>
  );
}

function Select({ name, value, options }: { name: string; value: string; options: Option[] }) {
  return (
    <select name={name} defaultValue={value} className={inputClass}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Add an employee (no `id`) or edit one's details. Pay changes have their own buttons. */
export function EmployeeForm({
  id,
  entityId,
  initial,
  shops,
  states,
  filingStatuses,
  ssnLast4,
}: {
  id?: string;
  entityId: string;
  initial: Values;
  /** Last 4 digits of the saved Social Security number; the number never comes to the browser. */
  ssnLast4?: string | null;
  shops: Option[];
  states: Option[];
  filingStatuses: Option[];
}) {
  const [state, action, pending] = useActionState<PayrollFormState, FormData>(id ? updateEmployee : createEmployee, {});
  const v = { ...initial, ...state.values };
  const t = (k: string) => String(v[k] ?? "");
  return (
    <form key={JSON.stringify(state.values ?? initial)} action={action} className="flex flex-col gap-5">
      {id ? <input type="hidden" name="id" value={id} /> : <input type="hidden" name="entityId" value={entityId} />}
      {/* The hire date is fixed after adding (it starts the pay history). */}
      {id ? <input type="hidden" name="hiredOn" value={t("hiredOn")} /> : null}
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-ink">Job</legend>
        <Field label="First name">
          <input name="firstName" required defaultValue={t("firstName")} className={inputClass} />
        </Field>
        <Field label="Last name">
          <input name="lastName" required defaultValue={t("lastName")} className={inputClass} />
        </Field>
        <Field label="Shop">
          <Select name="locationId" value={t("locationId")} options={shops} />
        </Field>
        <Field label="Job title" hint={id ? "Promote / demote can change it with the pay." : undefined}>
          <input name="jobTitle" defaultValue={t("jobTitle")} className={inputClass} placeholder="e.g. Crew" />
        </Field>
        {id ? null : (
          <>
            <Field label="Hourly pay ($)" hint="Must be at least the state's minimum wage.">
              <input name="hourlyRate" inputMode="decimal" required defaultValue={t("hourlyRate")} className={inputClass} placeholder="7.25" />
            </Field>
            <Field label="Hire date" hint="Their first day.">
              <input name="hiredOn" type="date" required defaultValue={t("hiredOn")} className={inputClass} />
            </Field>
          </>
        )}
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-ink">Contact and home address</legend>
        <p className="-mt-1 text-xs text-muted sm:col-span-2">Printed on pay stubs and the W-2.</p>
        <Field label="Email">
          <input name="email" type="email" defaultValue={t("email")} className={inputClass} />
        </Field>
        <Field label="Street address">
          <input name="addressLine1" defaultValue={t("addressLine1")} className={inputClass} />
        </Field>
        <Field label="Apartment, unit (optional)">
          <input name="addressLine2" defaultValue={t("addressLine2")} className={inputClass} />
        </Field>
        <Field label="City">
          <input name="city" defaultValue={t("city")} className={inputClass} />
        </Field>
        <Field label="State">
          <Select name="homeState" value={t("homeState")} options={[{ value: "", label: "—" }, ...states]} />
        </Field>
        <Field label="ZIP code">
          <input name="postalCode" defaultValue={t("postalCode")} className={inputClass} />
        </Field>
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-ink">Social Security number</legend>
        <p className="-mt-1 text-xs text-muted sm:col-span-2">
          For the W-2. Saved encrypted; screens only ever show the last 4 digits.
        </p>
        <Field label={ssnLast4 ? `Saved: ${maskedTaxId("SSN", ssnLast4)}` : "Not entered yet"} hint={ssnLast4 ? "Leave blank to keep it, or type a new one to replace it." : undefined}>
          <input name="ssn" autoComplete="off" inputMode="numeric" spellCheck={false} className={inputClass} placeholder="###-##-####" />
        </Field>
        {ssnLast4 ? (
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" name="ssnRemove" /> Remove the saved number
          </label>
        ) : null}
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold text-ink">Withholding (from their W-4)</legend>
        <Field label="Which W-4" hint="A 2019 or earlier W-4 stays valid until they give a new one.">
          <Select name="w4Form" value={t("w4Form") || "CURRENT"} options={w4FormOptions} />
        </Field>
        <Field label="Allowances (line 5)" hint="2019 or earlier W-4 only.">
          <input name="w4Allowances" inputMode="numeric" defaultValue={t("w4Allowances")} className={inputClass} placeholder="0" />
        </Field>
        <Field
          label="Filing status (Step 1c)"
          hint="2019 or earlier W-4: Married = Married filing jointly; Single or Married, but withhold at higher Single rate = Single."
        >
          <Select name="filingStatus" value={t("filingStatus") || "SINGLE"} options={filingStatuses} />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" name="w4Step2" defaultChecked={v.w4Step2 === true} /> Step 2 box checked (two jobs)
        </label>
        <Field label="Step 3: credits ($ a year)">
          <input name="w4Step3Credits" inputMode="decimal" defaultValue={t("w4Step3Credits")} className={inputClass} placeholder="0" />
        </Field>
        <Field label="Step 4(a): other income ($ a year)">
          <input name="w4Step4aOther" inputMode="decimal" defaultValue={t("w4Step4aOther")} className={inputClass} placeholder="0" />
        </Field>
        <Field label="Step 4(b): deductions ($ a year)">
          <input name="w4Step4bDeduction" inputMode="decimal" defaultValue={t("w4Step4bDeduction")} className={inputClass} placeholder="0" />
        </Field>
        <Field label="Step 4(c): extra each paycheck ($)" hint="Line 6 on a 2019 or earlier W-4.">
          <input name="w4Step4cExtra" inputMode="decimal" defaultValue={t("w4Step4cExtra")} className={inputClass} placeholder="0" />
        </Field>
        <Field label="Extra state withholding each paycheck ($)">
          <input name="stateExtra" inputMode="decimal" defaultValue={t("stateExtra")} className={inputClass} placeholder="0" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="IL-W-4 line 1" hint="Illinois only.">
            <input name="ilLine1" inputMode="numeric" defaultValue={t("ilLine1")} className={inputClass} placeholder="0" />
          </Field>
          <Field label="IL-W-4 line 2">
            <input name="ilLine2" inputMode="numeric" defaultValue={t("ilLine2")} className={inputClass} placeholder="0" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="State form allowances" hint="NC-4 allowances, Indiana WH-4 line 5 exemptions, Michigan MI-W4 exemptions.">
            <input name="stateAllowances" inputMode="numeric" defaultValue={t("stateAllowances")} className={inputClass} placeholder="0" />
          </Field>
          <Field label="State form dependents" hint="Mississippi 89-350 and Indiana WH-4 lines 6 and 7.">
            <input name="stateDependents" inputMode="numeric" defaultValue={t("stateDependents")} className={inputClass} placeholder="0" />
          </Field>
        </div>
      </fieldset>

      <FormError message={state.error} />
      <Saved state={state} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Saving…" : id ? "Save details" : "Add employee"}
        </button>
      </div>
    </form>
  );
}

type Panel = "promote" | "demote" | "terminate" | null;

/**
 * The buttons under someone's wage: Promote, Demote and Terminate (or Rehire for someone
 * who left). Each opens a small form below the buttons.
 */
export function PayButtons({
  id,
  today,
  terminated,
  rateText,
  reasons,
}: {
  id: string;
  today: string;
  terminated: boolean;
  rateText: string;
  reasons: readonly string[];
}) {
  const [open, setOpen] = useState<Panel>(null);
  const [payState, payAction, payPending] = useActionState<PayrollFormState, FormData>(changePay, {});
  const [endState, endAction, endPending] = useActionState<PayrollFormState, FormData>(terminateEmployee, {});
  const [backState, backAction, backPending] = useActionState<PayrollFormState, FormData>(rehireEmployee, {});
  // What was typed, kept after a refusal (React clears a form after its action runs).
  const typed = (state: PayrollFormState, key: string, fallback = "") => String(state.values?.[key] ?? fallback);

  if (terminated) {
    return (
      <form key={JSON.stringify(backState.values ?? null)} action={backAction} className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
        <input type="hidden" name="id" value={id} />
        <p className="text-sm font-medium text-ink">Rehire</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="First day back">
            <input name="date" type="date" required defaultValue={typed(backState, "date", today)} max={today} className={inputClass} />
          </Field>
          <Field label="Hourly pay ($)" hint={`Leave blank to keep ${rateText}.`}>
            <input name="hourlyRate" inputMode="decimal" defaultValue={typed(backState, "hourlyRate")} className={inputClass} />
          </Field>
        </div>
        <FormError message={backState.error} />
        <Saved state={backState} />
        <div>
          <button type="submit" disabled={backPending} className={button}>
            {backPending ? "Saving…" : "Rehire"}
          </button>
        </div>
      </form>
    );
  }

  const tab = (panel: Exclude<Panel, null>, label: string, tone: string) => (
    <button
      type="button"
      aria-expanded={open === panel}
      onClick={() => setOpen(open === panel ? null : panel)}
      className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${open === panel ? "border-accent bg-accent text-white" : tone}`}
    >
      {label}
    </button>
  );

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        {tab("promote", "Promote", "border-line text-ink hover:bg-page")}
        {tab("demote", "Demote", "border-line text-ink hover:bg-page")}
        {tab("terminate", "Terminate", "border-bad/40 text-bad hover:bg-bad-soft")}
      </div>
      {/* Messages stay after the form closes, so the result of a change is seen. */}
      {open === null ? (
        <div className="mt-3 flex flex-col gap-2">
          <Saved state={payState} />
          <Saved state={endState} />
        </div>
      ) : null}

      {open === "promote" || open === "demote" ? (
        <form key={open + JSON.stringify(payState.values ?? null)} action={payAction} className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="direction" value={open} />
          <p className="text-sm text-muted">
            {open === "promote" ? "Raise" : "Lower"} pay from {rateText} an hour by:
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Amount ${open === "promote" ? "more" : "less"} an hour ($)`}>
              <input name="amount" inputMode="decimal" required defaultValue={typed(payState, "amount")} className={inputClass} placeholder="0.50" />
            </Field>
            <Field label="Starting on">
              <input name="effectiveOn" type="date" required defaultValue={typed(payState, "effectiveOn", today)} max={today} className={inputClass} />
            </Field>
            <Field label="New job title (optional)">
              <input name="jobTitle" defaultValue={typed(payState, "jobTitle")} className={inputClass} placeholder="Keep the current title" />
            </Field>
            <Field label="Note (optional)">
              <input name="note" defaultValue={typed(payState, "note")} className={inputClass} />
            </Field>
          </div>
          <FormError message={payState.error} />
          <Saved state={payState} />
          <div>
            <button type="submit" disabled={payPending} className={button}>
              {payPending ? "Saving…" : open === "promote" ? "Promote" : "Demote"}
            </button>
          </div>
        </form>
      ) : null}

      {open === "terminate" ? (
        <form key={JSON.stringify(endState.values ?? null)} action={endAction} className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          <input type="hidden" name="id" value={id} />
          <p className="text-sm text-muted">
            Their records and pay history are kept. They are paid through their last day.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Last day worked">
              <input name="lastDay" type="date" required defaultValue={typed(endState, "lastDay", today)} className={inputClass} />
            </Field>
            <Field label="Reason">
              <select name="reason" required defaultValue={typed(endState, "reason")} className={inputClass}>
                <option value="" disabled>
                  Choose…
                </option>
                {reasons.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <label className="text-sm sm:col-span-2">
              <span className="text-[13.5px] font-medium text-ink">Note (optional)</span>
              <input name="note" defaultValue={typed(endState, "note")} className={inputClass} />
            </label>
          </div>
          <FormError message={endState.error} />
          <div>
            <button type="submit" disabled={endPending} className="rounded-lg bg-bad px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">
              {endPending ? "Saving…" : "Terminate"}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** The company's payroll choices. */
export function SettingsForm({ entityId, initial, states }: { entityId: string; initial: Values; states: Option[] }) {
  const [state, action, pending] = useActionState<PayrollFormState, FormData>(savePayrollSettings, {});
  const v = { ...initial, ...state.values };
  const t = (k: string) => String(v[k] ?? "");
  return (
    <form key={JSON.stringify(state.values ?? initial)} action={action} className="flex flex-col gap-5">
      <input type="hidden" name="entityId" value={entityId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="State the shops are in" hint="Sets the minimum wage and state income tax.">
          <Select name="workState" value={t("workState")} options={states} />
        </Field>
        <Field label="Pay schedule">
          <Select
            name="payFrequency"
            value={t("payFrequency")}
            options={[
              { value: "BIWEEKLY", label: "Every two weeks (26 a year)" },
              { value: "WEEKLY", label: "Weekly (52 a year)" },
              { value: "SEMIMONTHLY", label: "Twice a month (24 a year)" },
              { value: "MONTHLY", label: "Monthly (12 a year)" },
            ]}
          />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-1 text-[13.5px] font-medium text-ink">Card tips (from the POS)</legend>
        <label className="flex items-start gap-2">
          <input type="radio" name="cardTipPayout" value="PAYCHECK" defaultChecked={t("cardTipPayout") !== "CASH_DEPOSIT"} className="mt-1" />
          <span>
            <span className="font-medium text-ink">Paid with the paycheck</span>
            <span className="block text-muted">Added to each direct deposit.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input type="radio" name="cardTipPayout" value="CASH_DEPOSIT" defaultChecked={t("cardTipPayout") === "CASH_DEPOSIT"} className="mt-1" />
          <span>
            <span className="font-medium text-ink">Paid out of the day&apos;s cash</span>
            <span className="block text-muted">
              Handed out before the cash goes to the bank. Still taxed on the paycheck, but not paid again.
            </span>
          </span>
        </label>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Federal tax deposits" hint="The IRS says which each year (Notice 931). New employers deposit monthly.">
          <Select
            name="depositSchedule"
            value={t("depositSchedule") || "MONTHLY"}
            options={[
              { value: "MONTHLY", label: "Monthly (by the 15th of the next month)" },
              { value: "SEMIWEEKLY", label: "Semiweekly (Wednesday or Friday after payday)" },
            ]}
          />
        </Field>
        <div className="hidden sm:block" />
        <Field label="State unemployment rate (%)" hint="From the state's yearly rate notice.">
          <input name="stateUnemploymentRate" inputMode="decimal" defaultValue={t("stateUnemploymentRate")} className={inputClass} placeholder="e.g. 1.2" />
        </Field>
        <Field label="State unemployment wage base ($)" hint="Wages per person taxed each year.">
          <input name="stateUnemploymentWageBase" inputMode="decimal" defaultValue={t("stateUnemploymentWageBase")} className={inputClass} placeholder="e.g. 14000" />
        </Field>
        <Field label="Federal EIN" hint="On pay stubs, deposits and filings.">
          <input name="federalEin" defaultValue={t("federalEin")} className={inputClass} placeholder="12-3456789" />
        </Field>
        <Field label="State withholding account number">
          <input name="stateWithholdingId" defaultValue={t("stateWithholdingId")} className={inputClass} />
        </Field>
        <Field label="State unemployment account number">
          <input name="stateUnemploymentId" defaultValue={t("stateUnemploymentId")} className={inputClass} />
        </Field>
        <Field label="Employer address" hint="Printed on pay stubs and W-2s. Up to 4 lines.">
          <textarea name="employerAddress" rows={3} defaultValue={t("employerAddress")} className={inputClass} placeholder={"123 Main St\nJackson, MS 39201"} />
        </Field>
      </div>
      <FormError message={state.error} />
      <Saved state={state} />
      <div>
        <button type="submit" disabled={pending} className={button}>
          {pending ? "Saving…" : "Save settings"}
        </button>
      </div>
    </form>
  );
}
