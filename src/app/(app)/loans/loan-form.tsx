"use client";

// Adding or changing a loan. What was typed stays in the boxes when something needs fixing.
import { useActionState } from "react";
import { inputClass } from "@/components/form";
import { saveLoanAction, type LoanFormState } from "./actions";

type Account = { id: string; code: string; name: string };

export type LoanFormProps = {
  entityId: string;
  loanId?: string;
  values: Record<string, string>;
  accounts: { liabilities: Account[]; expenses: Account[]; bank: Account[] };
  /** Payments are in the books: only name, lender, note and the paying account may change. */
  locked: boolean;
};

const label = "flex flex-col gap-1 text-sm";

export function LoanForm({ entityId, loanId, values, accounts, locked }: LoanFormProps) {
  const [state, action, pending] = useActionState<LoanFormState, FormData>(saveLoanAction, {});
  const v = { ...values, ...(state.values ?? {}) };
  const pick = (name: string, list: Account[], disabled = false) => (
    <>
      <select name={name} defaultValue={v[name] ?? ""} required disabled={disabled} className={inputClass}>
        <option value="" disabled>
          Choose…
        </option>
        {list.map((a) => (
          <option key={a.id} value={a.id}>
            {a.code} {a.name}
          </option>
        ))}
      </select>
      {disabled && <input type="hidden" name={name} value={v[name] ?? ""} />}
    </>
  );

  return (
    <form action={action} key={JSON.stringify(state.values ?? {})} className="flex max-w-3xl flex-col gap-4">
      <input type="hidden" name="entity" value={entityId} />
      {loanId && <input type="hidden" name="id" value={loanId} />}
      {state.error && (
        <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
          {state.error}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={label}>
          Name
          <input name="name" defaultValue={v.name} required maxLength={80} placeholder="Equipment loan" className={inputClass} />
        </label>
        <label className={label}>
          Lender (optional)
          <input name="lender" defaultValue={v.lender} maxLength={80} className={inputClass} />
        </label>
      </div>

      <fieldset className="grid gap-4 rounded-lg border border-line p-4 sm:grid-cols-2" disabled={locked}>
        <legend className="px-1 text-sm font-medium">Terms {locked && "(payments are in the books, so these can't change)"}</legend>
        <label className={label}>
          How it&apos;s paid
          <select name="kind" defaultValue={v.kind || "LEVEL"} className={inputClass}>
            <option value="LEVEL">The same payment every month</option>
            <option value="FIXED_PRINCIPAL">The same principal every month, plus interest</option>
          </select>
        </label>
        <label className={label}>
          Amount borrowed
          <input name="principal" defaultValue={v.principal} inputMode="decimal" placeholder="25,000.00" className={inputClass} />
        </label>
        <label className={label}>
          Yearly interest rate (%)
          <input name="rate" defaultValue={v.rate} inputMode="decimal" placeholder="7.5" className={inputClass} />
        </label>
        <label className={label}>
          First payment date
          <input name="firstPaymentDate" type="date" defaultValue={v.firstPaymentDate} className={inputClass} />
        </label>
        <label className={label}>
          Number of monthly payments
          <input name="termMonths" defaultValue={v.termMonths} inputMode="numeric" placeholder="60" className={inputClass} />
          <span className="text-xs text-muted">For &ldquo;the same payment every month&rdquo;. Leave empty if you give the bank&apos;s payment instead.</span>
        </label>
        <label className={label}>
          Monthly payment, or principal each month
          <input name="payment" defaultValue={v.payment} inputMode="decimal" placeholder="Optional" className={inputClass} />
          <span className="text-xs text-muted">
            Same payment: the bank&apos;s amount if it differs from ours (optional). Same principal: the principal paid each month (needed).
          </span>
        </label>
        {/* A disabled fieldset doesn't send its boxes: send the saved terms as they are. */}
        {locked &&
          ["kind", "principal", "rate", "firstPaymentDate", "termMonths", "payment"].map((k) => <input key={k} type="hidden" name={k} value={v[k] ?? ""} />)}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className={label}>
          Loan account (what&apos;s owed)
          {pick("loanAccountId", accounts.liabilities, locked)}
        </label>
        <label className={label}>
          Interest expense account
          {pick("interestAccountId", accounts.expenses, locked)}
        </label>
        <label className={label}>
          Paid from
          {pick("paidFromAccountId", accounts.bank)}
        </label>
      </div>
      <label className={label}>
        Note (optional)
        <textarea name="note" defaultValue={v.note} maxLength={500} rows={2} className={inputClass} />
      </label>
      <div>
        <button disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40">
          {pending ? "Saving…" : loanId ? "Save loan" : "Add loan"}
        </button>
      </div>
    </form>
  );
}
