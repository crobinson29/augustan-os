import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loadRules } from "@/modules/bookkeeping/review-data";
import { card, EntitySwitch, Notices, one, pickEntity, primary } from "../../inventory/shared";
import { deleteRuleAction, saveRuleAction } from "../actions";
import { BookkeepingTabs } from "../tabs";

const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const directionText = { ANY: "Money in or out", IN: "Money in", OUT: "Money out" } as const;

export default function Page({ searchParams }: PageProps<"/bookkeeping/rules">) {
  return (
    <>
      <PageHeader title="Rules" description="Vendor-to-account rules for the review queue, such as “contains sysco → Food cost”. They are applied before any other suggestion." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Rules searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type Choices = { accounts: { id: string; code: string; name: string }[]; shops: { id: string; name: string }[] };
type Values = { id?: string; contains: string; direction: string; accountId: string; locationId: string | null; vendor: string | null; memo: string | null };

function RuleFields({ choices, v }: { choices: Choices; v: Values }) {
  return (
    <>
      <label className="flex flex-col gap-1 text-sm">
        Description contains
        <input name="contains" defaultValue={v.contains} required minLength={2} maxLength={60} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        For
        <select name="direction" defaultValue={v.direction} className={inputClass}>
          {Object.entries(directionText).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Account
        <select name="account" defaultValue={v.accountId} required className={inputClass}>
          <option value="">Choose…</option>
          {choices.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Shop
        <select name="shop" defaultValue={v.locationId ?? ""} className={inputClass}>
          <option value="">Not set (guess from the text)</option>
          {choices.shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Vendor name
        <input name="vendor" defaultValue={v.vendor ?? ""} maxLength={80} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Memo
        <input name="memo" defaultValue={v.memo ?? ""} maxLength={200} className={inputClass} placeholder="Optional" />
      </label>
    </>
  );
}

async function Rules({ searchParams }: { searchParams: PageProps<"/bookkeeping/rules">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const data = await loadRules(organization.id, entity.id);
  if (!data) return <p className="mt-6 text-sm text-zinc-600">That company wasn&apos;t found.</p>;
  const canEdit = hasRole(role, "MEMBER");
  const canDelete = hasRole(role, "ADMIN");

  return (
    <div className="mt-6 flex flex-col gap-6">
      <BookkeepingTabs active="rules" entity={entity.id} />
      <EntitySwitch entities={entities} current={entity.id} path="/bookkeeping/rules" />
      <Notices error={one(params.error)} done={one(params.done)} />

      {canEdit && (
        <section className={`${card} p-4`}>
          <h2 className="font-medium">Add a rule</h2>
          <form action={saveRuleAction} className="mt-3 grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="entity" value={entity.id} />
            <RuleFields choices={data} v={{ contains: "", direction: "OUT", accountId: "", locationId: null, vendor: null, memo: null }} />
            <div className="sm:col-span-3">
              <button className={primary}>Save rule</button>
            </div>
          </form>
          <p className="mt-2 text-xs text-zinc-500">Upper and lower case don&apos;t matter. When several rules match, the longest text wins. You can also save a rule from the review queue when you change a suggestion.</p>
        </section>
      )}

      <section className={`${card} p-4`}>
        <h2 className="font-medium">Saved rules ({data.rules.length})</h2>
        {data.rules.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-600">No rules yet.</p>
        ) : (
          <ul className="mt-3 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.rules.map((r) => (
              <li key={r.id} className="py-3">
                <details>
                  <summary className="cursor-pointer text-sm">
                    <span className="font-medium">“{r.contains}”</span> → {r.account.code} {r.account.name}
                    {r.location ? ` · ${r.location.name}` : ""}
                    <span className="text-zinc-500"> · {directionText[r.direction]}{r.vendor ? ` · ${r.vendor}` : ""} · used {r.timesUsed} time{r.timesUsed === 1 ? "" : "s"}</span>
                  </summary>
                  {canEdit && (
                    <div className="mt-3 flex flex-col gap-3">
                      <form action={saveRuleAction} className="grid gap-3 sm:grid-cols-3">
                        <input type="hidden" name="entity" value={entity.id} />
                        <input type="hidden" name="id" value={r.id} />
                        <RuleFields choices={data} v={r} />
                        <div className="sm:col-span-3">
                          <button className={secondary}>Save changes</button>
                        </div>
                      </form>
                      {canDelete && (
                        <form action={deleteRuleAction}>
                          <input type="hidden" name="entity" value={entity.id} />
                          <input type="hidden" name="id" value={r.id} />
                          <button className={secondary}>Delete rule</button>
                        </form>
                      )}
                    </div>
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
