import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { GroupTabs } from "@/components/group-tabs";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { RETURN_CODES } from "@/modules/payroll/ach-returns";
import { RETURNS_LOOKBACK_DAYS, returnsOverview } from "@/modules/payroll/ach-return-data";
import { card, EntitySwitch, Notices, one, pickEntity, primary } from "../../inventory/shared";
import { recordReturnAction, undoReturnAction } from "./actions";

const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

export default function Page({ searchParams }: PageProps<"/bank/returns">) {
  return (
    <>
      <PageHeader title="Returned payments" description="A direct deposit or vendor payment your bank sent back (closed account, wrong number…): record it here so the books and the bills are right." />
      <GroupTabs group="banking" active="returns" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ReturnsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

function CodeSelect() {
  return (
    <select name="code" required defaultValue="" className={inputClass}>
      <option value="" disabled>
        Reason code…
      </option>
      {RETURN_CODES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.code} {c.label}
        </option>
      ))}
    </select>
  );
}

async function ReturnsView({ searchParams }: { searchParams: PageProps<"/bank/returns">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  if (!hasRole(role, "ADMIN")) return <p className="mt-6 text-sm text-zinc-600">Only admins and owners can see and record returned payments.</p>;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">Add a company first.</p>;
  const data = await returnsOverview(organization.id, entity.id);
  if (!data) return null;
  const fmt = (c: bigint) => formatMoney(money(c, entity.currency));
  const defaultBank = data.bankAccounts.find((a) => a.code === "1010") ?? data.bankAccounts[0];
  const hasFiles = data.payroll.length > 0 || data.vendor.length > 0;
  const dateBox = (min: string) => <input type="date" name="returnedOn" required min={min} max={data.today} defaultValue={data.today} className={inputClass} />;

  return (
    <div className="mt-6 flex max-w-5xl flex-col gap-5">
      <EntitySwitch entities={entities} current={entity.id} path="/bank/returns" />
      <Notices error={one(params.error)} done={one(params.done)} />
      <p className="text-sm text-zinc-600">
        Your bank tells you when an ACH payment comes back, with a reason code (R01, R02…) and the amount. Find the payment below and record it:
        a paycheck becomes owed to the employee again, and a vendor&apos;s bills become owed again. Then fix the bank details and pay again.
        Files of the last {RETURNS_LOOKBACK_DAYS} days are listed.
      </p>

      {!hasFiles ? <p className={`${card} p-4 text-sm text-zinc-600`}>No real ACH files in the last {RETURNS_LOOKBACK_DAYS} days.</p> : null}

      {data.payroll.length ? (
        <section className={`${card} p-4`}>
          <h2 className="font-semibold">Direct deposit files</h2>
          {data.payroll.map((f) => (
            <div key={f.id} className="mt-4">
              <p className="text-sm">
                <span className="font-medium">{f.filename}</span>
                <span className="text-zinc-500">
                  {" "}
                  · made {f.created}, paid {f.effective}
                  {f.reissue ? " · re-issue" : ""} ·{" "}
                </span>
                <Link href={`/payroll/runs/${f.payRunId}/direct-deposit`} className="text-accent hover:underline">
                  Pay run
                </Link>
              </p>
              <table className="mt-2 w-full text-sm">
                <thead className="text-left text-zinc-500">
                  <tr>
                    <th className="py-1 font-medium">Employee</th>
                    <th className="py-1 font-medium">Account</th>
                    <th className="py-1 text-right font-medium">Amount</th>
                    <th className="py-1 pl-4 font-medium">Came back?</th>
                  </tr>
                </thead>
                <tbody>
                  {f.lines.map((l) => (
                    <tr key={l.depositEntryId} className="border-t border-zinc-100 align-top dark:border-zinc-800">
                      <td className="py-2">{l.name}</td>
                      <td className="py-2 text-zinc-500">
                        ••{l.last4}
                        {l.slot === 2 ? " (second account)" : ""}
                      </td>
                      <td className="py-2 text-right tabular-nums">{fmt(l.cents)}</td>
                      <td className="py-2 pl-4">
                        {l.returned ? (
                          <span className="text-bad">
                            Returned {l.returned.returnedOn.toISOString().slice(0, 10)} ({l.returned.code})
                          </span>
                        ) : (
                          <details>
                            <summary className="cursor-pointer text-accent">Record a return</summary>
                            <form action={recordReturnAction} className="mt-2 flex flex-wrap items-end gap-2">
                              <input type="hidden" name="entity" value={entity.id} />
                              <input type="hidden" name="kind" value="PAYROLL" />
                              <input type="hidden" name="depositEntryId" value={l.depositEntryId} />
                              <CodeSelect />
                              {dateBox(f.created)}
                              <select name="bankAccountId" required defaultValue={defaultBank?.id ?? ""} aria-label="Came back to" className={inputClass}>
                                {data.bankAccounts.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.code} {a.name}
                                  </option>
                                ))}
                              </select>
                              <input name="note" placeholder="Note (optional)" maxLength={300} className={inputClass} />
                              <button className={primary}>Record</button>
                            </form>
                          </details>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ) : null}

      {data.vendor.length ? (
        <section className={`${card} p-4`}>
          <h2 className="font-semibold">Vendor payment files</h2>
          {data.vendor.map((f) => (
            <div key={f.id} className="mt-4">
              <p className="text-sm">
                <span className="font-medium">{f.filename}</span>
                <span className="text-zinc-500">
                  {" "}
                  · made {f.created}, paid {f.effective}
                </span>
              </p>
              <table className="mt-2 w-full text-sm">
                <thead className="text-left text-zinc-500">
                  <tr>
                    <th className="py-1 font-medium">Vendor</th>
                    <th className="py-1 font-medium">Account</th>
                    <th className="py-1 text-right font-medium">Amount</th>
                    <th className="py-1 pl-4 font-medium">Came back?</th>
                  </tr>
                </thead>
                <tbody>
                  {f.lines.map((l) => (
                    <tr key={l.contactId} className="border-t border-zinc-100 align-top dark:border-zinc-800">
                      <td className="py-2">
                        <Link href={`/customers/${l.contactId}`} className="hover:underline">
                          {l.name}
                        </Link>
                        <span className="text-zinc-500"> · {l.payments === 1 ? "1 bill" : `${l.payments} bills`}</span>
                      </td>
                      <td className="py-2 text-zinc-500">••{l.last4}</td>
                      <td className="py-2 text-right tabular-nums">{fmt(l.cents)}</td>
                      <td className="py-2 pl-4">
                        {l.returned ? (
                          <span className="text-bad">
                            Returned {l.returned.returnedOn.toISOString().slice(0, 10)} ({l.returned.code})
                          </span>
                        ) : (
                          <details>
                            <summary className="cursor-pointer text-accent">Record a return</summary>
                            <form action={recordReturnAction} className="mt-2 flex flex-wrap items-end gap-2">
                              <input type="hidden" name="entity" value={entity.id} />
                              <input type="hidden" name="kind" value="VENDOR" />
                              <input type="hidden" name="fileId" value={f.id} />
                              <input type="hidden" name="contactId" value={l.contactId} />
                              <CodeSelect />
                              {dateBox(f.created)}
                              <input name="note" placeholder="Note (optional)" maxLength={300} className={inputClass} />
                              <button className={primary}>Record</button>
                            </form>
                            <p className="mt-1 text-xs text-zinc-500">The money goes back to the account each bill was paid from.</p>
                          </details>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ) : null}

      <section className={`${card} p-4`}>
        <h2 className="font-semibold">Returns recorded</h2>
        {data.returns.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-600">None yet.</p>
        ) : (
          <table className="mt-2 w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                <th className="py-1 font-medium">Came back</th>
                <th className="py-1 font-medium">For</th>
                <th className="py-1 font-medium">Reason</th>
                <th className="py-1 text-right font-medium">Amount</th>
                <th className="py-1 pl-4 font-medium">Entries</th>
                <th className="py-1 pl-4 font-medium" />
              </tr>
            </thead>
            <tbody>
              {data.returns.map((r) => (
                <tr key={r.id} className={`border-t border-zinc-100 align-top dark:border-zinc-800 ${r.undoneAt ? "text-zinc-400" : ""}`}>
                  <td className="py-2">{r.returnedOn.toISOString().slice(0, 10)}</td>
                  <td className="py-2">
                    {r.name} <span className="text-zinc-500">({r.kind === "PAYROLL" ? "paycheck" : "vendor"})</span>
                    {r.note ? <span className="block text-xs text-zinc-500">{r.note}</span> : null}
                  </td>
                  <td className="py-2">{r.code} {RETURN_CODES.find((c) => c.code === r.code)?.label}</td>
                  <td className="py-2 text-right tabular-nums">{fmt(r.cents)}</td>
                  <td className="py-2 pl-4">
                    {r.entryIds.map((id, i) => (
                      <Link key={id} href={`/transactions/${id}`} className="mr-2 text-accent hover:underline">
                        Entry{r.entryIds.length > 1 ? ` ${i + 1}` : ""}
                      </Link>
                    ))}
                  </td>
                  <td className="py-2 pl-4">
                    {r.undoneAt ? (
                      <span className="text-xs">Undone: {r.undoReason}</span>
                    ) : (
                      <details>
                        <summary className="cursor-pointer text-zinc-600">Undo</summary>
                        <form action={undoReturnAction} className="mt-2 flex flex-wrap gap-2">
                          <input type="hidden" name="entity" value={entity.id} />
                          <input type="hidden" name="returnId" value={r.id} />
                          <input name="reason" required minLength={3} maxLength={300} placeholder="Why (e.g. entered by mistake)" className={inputClass} />
                          <button className={secondary}>Undo the return</button>
                        </form>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
