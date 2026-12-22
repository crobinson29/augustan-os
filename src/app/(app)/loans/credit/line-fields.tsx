import { inputClass } from "@/components/form";

type Account = { id: string; code: string; name: string };

/** The details of a line of credit, for adding one or changing it. Start and accounts lock once activity exists. */
export function CreditLineFields(p: {
  choices: { liabilities: Account[]; expenses: Account[]; bank: Account[] };
  values?: { name: string; lender: string; note: string; limit: string; rate: string; startBalance: string; startDate: string; accountId: string; interestAccountId: string; bankAccountId: string };
  locked?: boolean;
  today: string;
}) {
  const v = p.values;
  const lineDefault = v?.accountId ?? (p.choices.liabilities.find((a) => /line of credit|credit line/i.test(a.name)) ?? p.choices.liabilities.find((a) => /loan/i.test(a.name)))?.id ?? "";
  const interestDefault = v?.interestAccountId ?? p.choices.expenses.find((a) => /interest/i.test(a.name))?.id ?? "";
  const select = (name: string, list: Account[], value: string) => (
    <select name={name} defaultValue={value} disabled={p.locked} required className={inputClass}>
      <option value="">Choose…</option>
      {list.map((a) => (
        <option key={a.id} value={a.id}>{a.code} {a.name}</option>
      ))}
    </select>
  );
  return (
    <div className="grid gap-3 text-sm sm:grid-cols-2">
      <label><span className="font-medium">Name</span><input name="name" required maxLength={80} defaultValue={v?.name} placeholder="e.g. Business line of credit" className={inputClass} /></label>
      <label><span className="font-medium">Lender (optional)</span><input name="lender" maxLength={80} defaultValue={v?.lender} className={inputClass} /></label>
      <label><span className="font-medium">Credit limit</span><input name="limit" required inputMode="decimal" defaultValue={v?.limit} placeholder="50000" className={inputClass} /></label>
      <label><span className="font-medium">Yearly rate, % (optional, for the estimate)</span><input name="rate" inputMode="decimal" defaultValue={v?.rate} placeholder="9.25" className={inputClass} /></label>
      <label><span className="font-medium">Owed when tracking starts</span><input name="startBalance" inputMode="decimal" disabled={p.locked} defaultValue={v?.startBalance ?? "0"} className={inputClass} /></label>
      <label><span className="font-medium">Tracking starts</span><input type="date" name="startDate" required disabled={p.locked} defaultValue={v?.startDate ?? p.today} className={inputClass} /></label>
      <label><span className="font-medium">Liability account the line is on</span>{select("accountId", p.choices.liabilities, lineDefault)}</label>
      <label><span className="font-medium">Interest expense account</span>{select("interestAccountId", p.choices.expenses, interestDefault)}</label>
      <label><span className="font-medium">Bank account draws go to</span>{select("bankAccountId", p.choices.bank, v?.bankAccountId ?? (p.choices.bank.find((a) => /bank|checking/i.test(a.name)) ?? p.choices.bank[0])?.id ?? "")}</label>
      <label><span className="font-medium">Note (optional)</span><input name="note" maxLength={500} defaultValue={v?.note} className={inputClass} /></label>
      {p.locked ? <p className="text-xs text-zinc-500 sm:col-span-2">The start and accounts are fixed now that activity is recorded.</p> : (
        <p className="text-xs text-zinc-500 sm:col-span-2">
          What&apos;s owed when tracking starts should already be in the books on that liability account (e.g. from Opening balances); adding the line records nothing. Give the line its own liability account if you can, so its balance can be checked against the books.
        </p>
      )}
    </div>
  );
}
