import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { approvableInBulk, ruleKeyword } from "@/modules/bookkeeping/expense-agent";
import { loadQueue, type QueueFilter } from "@/modules/bookkeeping/review-data";
import { bankFeedFor } from "@/modules/bookkeeping/bank-feed-data";
import { readPendingItems } from "@/modules/bookkeeping/bank-feed";
import { fetchBankFeedAction } from "../../settings/connections/bank-feed-actions";
import { aiSettings } from "@/modules/finance/ai-chat";
import { card, EntitySwitch, Notices, one, pickEntity, primary } from "../../inventory/shared";
import { restoreLineAction, reviewAction, suggestWithAiAction, undoLineAction, uploadStatementAction } from "../actions";
import { ReviewTable, type ReviewRow } from "../review-table";
import { BookkeepingTabs } from "../tabs";

const secondary = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const je = (n: number) => `JE-${String(n).padStart(4, "0")}`;
const MAX_ROWS = 300;
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default function Page({ searchParams }: PageProps<"/bookkeeping/review">) {
  return (
    <>
      <PageHeader title="Review queue" description="Bank and card lines wait here with a suggested vendor, account, shop and memo. Nothing goes into the books until you approve it." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <Review searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function Review({ searchParams }: { searchParams: PageProps<"/bookkeeping/review">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const { entity, entities } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const status = (["PENDING", "POSTED", "IGNORED"] as const).find((s) => s === one(params.status)) ?? "PENDING";
  const filter: QueueFilter = { status, accountId: one(params.account) || null, month: /^\d{4}-\d{2}$/.test(one(params.month)) ? one(params.month) : null };
  const [data, feed] = await Promise.all([loadQueue(organization.id, entity.id, filter), bankFeedFor(organization.id, entity.id)]);
  if (!data) return <p className="mt-6 text-sm text-zinc-600">That company wasn&apos;t found.</p>;
  const canAct = hasRole(role, "MEMBER");
  const ai = aiSettings(process.env, organization.slug);
  const fmt = (c: bigint) => formatMoney(money(c, data.entity.currency));
  const accountLabel = new Map(data.accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
  const keep = { entity: entity.id, keep_status: status, keep_account: filter.accountId ?? "", keep_month: filter.month ?? "" };
  const href = (extra: Record<string, string>) => `/bookkeeping/review?${new URLSearchParams(Object.fromEntries(Object.entries({ entity: entity.id, account: filter.accountId ?? "", month: filter.month ?? "", ...extra }).filter(([, v]) => v)))}`;

  const shownLines = data.lines.slice(0, MAX_ROWS);
  const rows: ReviewRow[] = shownLines.map((l) => ({
    id: l.id,
    date: l.date,
    description: l.description,
    amount: `${l.amount < 0n ? "−" : ""}${fmt(l.amount < 0n ? -l.amount : l.amount)}`,
    out: l.amount < 0n,
    cents: String(l.amount < 0n ? -l.amount : l.amount),
    statement: accountLabel.get(l.accountId) ?? "",
    accountId: l.suggestion.accountId ?? "",
    locationId: l.suggestion.locationId ?? "",
    vendor: l.suggestion.vendor,
    memo: l.suggestion.memo,
    confidence: l.suggestion.confidence,
    source: l.suggestion.source,
    flags: l.suggestion.flags.map((f) => ({ kind: f.kind, note: f.note, href: f.entryId ? `/transactions/${f.entryId}` : undefined })),
    bulk: approvableInBulk(l.suggestion),
    keyword: ruleKeyword(l.suggestion.vendor),
  }));
  const tabs = [
    { key: "PENDING", label: "Waiting" },
    { key: "POSTED", label: "Recorded" },
    { key: "IGNORED", label: "Ignored" },
  ] as const;

  return (
    <div className="mt-6 flex flex-col gap-6">
      <BookkeepingTabs active="review" entity={entity.id} />
      <EntitySwitch entities={entities} current={entity.id} path="/bookkeeping/review" />
      <Notices error={one(params.error)} done={one(params.done)} />

      {canAct && (
        <section className={`${card} p-4`}>
          <h2 className="font-medium">Add a statement</h2>
          <form action={uploadStatementAction} className="mt-3 flex flex-wrap items-end gap-3">
            {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <label className="flex flex-col gap-1 text-sm">
              Account
              <select name="statementAccount" required className={inputClass} defaultValue={filter.accountId ?? ""}>
                <option value="">Choose…</option>
                {data.statementAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              File (CSV, OFX, QFX or QBO)
              <input type="file" name="file" required accept=".csv,.ofx,.qfx,.qbo,text/csv" className="text-sm" />
            </label>
            <button className={primary}>Add to the queue</button>
          </form>
          <p className="mt-2 text-xs text-zinc-500">Lines already in the queue, or already imported into the books, are skipped. Saved rules are applied first; then transfers and duplicates are checked.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
            {feed ? (
              <>
                <span className="text-zinc-600">
                  Bank feed: {feed.lastSuccessAt ? `last fetched ${feed.lastSuccessAt.toISOString().slice(0, 10)}` : "not fetched yet"}
                  {feed.lastErrorAt && (!feed.lastSuccessAt || feed.lastErrorAt > feed.lastSuccessAt) ? <span className="text-bad"> · {feed.lastError}</span> : null}
                </span>
                <form action={fetchBankFeedAction}>
                  <input type="hidden" name="entityId" value={entity.id} />
                  <input type="hidden" name="from" value="review" />
                  <button className={secondary}>Fetch now</button>
                </form>
                {feed.accounts.some((a) => a.ledgerAccount && a.pendingCount > 0) ? (
                  <details className="w-full text-sm">
                    <summary className="cursor-pointer text-zinc-600">
                      Pending at the bank:{" "}
                      {feed.accounts
                        .filter((a) => a.ledgerAccount && a.pendingCount > 0)
                        .map((a) => `${a.pendingCount} on ${a.ledgerAccount!.code} (${fmt(a.pendingTotal)})`)
                        .join(" · ")}
                    </summary>
                    <p className="mt-1 text-xs text-zinc-500">
                      Not posted yet, so not in the queue: they come in by themselves once the bank posts them (amounts can still change).
                    </p>
                    {feed.accounts
                      .filter((a) => a.ledgerAccount && a.pendingCount > 0)
                      .map((a) => (
                        <div key={a.id} className="mt-2">
                          <p className="font-medium">
                            {a.ledgerAccount!.code} {a.ledgerAccount!.name}
                            {a.pendingCount > 20 ? <span className="font-normal text-zinc-500"> (newest 20 of {a.pendingCount})</span> : null}
                          </p>
                          <table className="mt-1 w-full text-sm">
                            <tbody>
                              {readPendingItems(a.pendingItems).map((p, i) => (
                                <tr key={i} className="border-t border-zinc-100 dark:border-zinc-800">
                                  <td className="py-1 pr-3 text-zinc-500">{p.date}</td>
                                  <td className="py-1 pr-3">{p.description}</td>
                                  <td className="py-1 text-right tabular-nums">{fmt(p.cents)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                  </details>
                ) : null}
              </>
            ) : (
              <span className="text-zinc-600">
                Want lines to come in by themselves? <Link href={`/settings/connections?entity=${entity.id}#bank-feed`} className="text-accent hover:underline">Connect a bank feed</Link>.
              </span>
            )}
          </div>
        </section>
      )}

      <nav aria-label="Status" className="flex flex-wrap items-center gap-2 text-sm">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={href({ status: t.key === "PENDING" ? "" : t.key })}
            aria-current={t.key === status ? "page" : undefined}
            className={t.key === status ? "rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900" : secondary}
          >
            {t.label} ({data.counts[t.key] ?? 0})
          </Link>
        ))}
        <form className="ml-auto flex flex-wrap items-center gap-2" action="/bookkeeping/review">
          <input type="hidden" name="entity" value={entity.id} />
          {status !== "PENDING" && <input type="hidden" name="status" value={status} />}
          <select name="account" defaultValue={filter.accountId ?? ""} className="w-56 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900" aria-label="Statement account">
            <option value="">All accounts</option>
            {data.statementAccounts.map((a) => (
              <option key={a.id} value={a.id}>{a.code} {a.name}</option>
            ))}
          </select>
          <input type="month" name="month" defaultValue={filter.month ?? ""} className="w-44 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900" aria-label="Month" />
          <button className={secondary}>Show</button>
        </form>
      </nav>

      {status === "PENDING" && (
        <section className={`${card} p-4`}>
          {data.lines.length === 0 ? (
            <p className="text-sm text-zinc-600">Nothing is waiting{filter.month ? ` for ${monthName(filter.month)}` : ""}. Add a statement above.</p>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                <span>
                  {data.lines.length} line{data.lines.length === 1 ? "" : "s"} waiting{filter.month ? ` in ${monthName(filter.month)}` : ""} · {data.lines.filter((l) => l.suggestion.source === "rule").length} by your rules ·{" "}
                  {data.lines.filter((l) => l.suggestion.flags.some((f) => f.kind !== "transfer")).length} flagged
                </span>
                {canAct && ai.on && (
                  <form action={suggestWithAiAction}>
                    {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                    <button className={secondary}>Ask AI about the rest</button>
                  </form>
                )}
                {!ai.on && <span className="text-xs text-zinc-500">AI suggestions are off; your rules and Augustan&apos;s built-in guesses are used.</span>}
                <Link href={`/bookkeeping/rules?entity=${entity.id}`} className="text-accent hover:underline">Rules ({data.rules})</Link>
              </div>
              {data.lines.length > MAX_ROWS && <p className="mb-2 text-xs text-warn">Showing the first {MAX_ROWS}: pick a month or account to see the rest.</p>}
              {canAct ? (
                <ReviewTable
                  rows={rows}
                  accounts={data.accounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}` }))}
                  shops={data.shops.map((s) => ({ id: s.id, label: s.name }))}
                  hidden={keep}
                  action={reviewAction}
                />
              ) : (
                <ul className="text-sm">
                  {rows.map((r) => (
                    <li key={r.id}>{r.date} · {r.description} · {r.amount} → {accountLabel.get(r.accountId) ?? "no suggestion"}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {status !== "PENDING" && (
        <section className={`${card} overflow-x-auto p-4`}>
          {data.decided.length === 0 ? (
            <p className="text-sm text-zinc-600">Nothing here yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Description</th>
                  <th className="px-2 py-2 text-right">Amount</th>
                  <th className="px-2 py-2">{status === "POSTED" ? "Entry" : "Statement"}</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.decided.map((l) => (
                  <tr key={l.id} className="border-t border-zinc-100 dark:border-zinc-800">
                    <td className="px-2 py-2 whitespace-nowrap">{l.date.toISOString().slice(0, 10)}</td>
                    <td className="px-2 py-2">{l.description}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{l.amount < 0n ? "−" : ""}{fmt(l.amount < 0n ? -l.amount : l.amount)}</td>
                    <td className="px-2 py-2">
                      {status === "POSTED" && l.entry ? (
                        <>
                          <Link href={`/transactions/${l.entry.id}`} className="text-accent hover:underline">{je(l.entry.number)}</Link> {l.entry.memo}
                          {l.entry.correctedBy ? <span className="text-xs text-zinc-500"> · edited in Transactions</span> : l.entry.reversedBy ? <span className="text-xs text-zinc-500"> · reversed in Transactions</span> : null}
                        </>
                      ) : (
                        accountLabel.get(l.accountId)
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {canAct && (
                        <form action={status === "POSTED" ? undoLineAction : restoreLineAction}>
                          {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                          <input type="hidden" name="line" value={l.id} />
                          <button className={secondary}>{status === "POSTED" ? "Undo" : "Back to waiting"}</button>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
