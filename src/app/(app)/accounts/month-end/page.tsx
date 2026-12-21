// Chart of accounts → Month-end close: one checklist per company per month. Automatic
// checks come from the books; the company's own tasks are ticked by people. Closing locks
// the books through the month's last day; only owners reopen the newest closed month.
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { monthLabel, STARTER_TASKS } from "@/modules/finance/month-close";
import { loadMonthClose } from "@/modules/finance/month-close-data";
import {
  addTemplateAction,
  closeMonthAction,
  removeTemplateAction,
  reopenMonthAction,
  startMonthAction,
  toggleTaskAction,
} from "./actions";

export default function MonthEndPage({ searchParams }: PageProps<"/accounts/month-end">) {
  return (
    <>
      <PageHeader
        title="Month-end close"
        description="Work through the checklist, then close the month so nothing dated in it can change."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <MonthEnd searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const button = "rounded-md border border-line px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800";
const primary = "rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40";

async function MonthEnd({ searchParams }: { searchParams: PageProps<"/accounts/month-end">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  const data = await loadMonthClose(organization.id, entity.id, one(params.month) ?? null, new Date());
  const canWork = hasRole(role, "MEMBER");
  const canClose = hasRole(role, "ADMIN");
  const isOwner = role === "OWNER";
  const error = one(params.error);
  const done = one(params.done);
  const closedThrough = data.entity.monthsClosedThrough?.toISOString().slice(0, 10) ?? null;
  const hidden = (
    <>
      <input type="hidden" name="entityId" value={entity.id} />
      {data.month ? <input type="hidden" name="month" value={data.month} /> : null}
    </>
  );

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap gap-4 text-sm">
        <Link href={`/accounts?entity=${entity.id}`} className="text-accent hover:underline">‹ Chart of accounts</Link>
        <Link href={`/accounts/year-end?entity=${entity.id}`} className="text-accent hover:underline">Year-end close</Link>
      </div>
      {entities.length > 1 ? (
        <p className="text-sm text-muted">
          {entity.name}.{" "}
          {entities.filter((e) => e.id !== entity.id).map((e) => (
            <Link key={e.id} href={`/accounts/month-end?entity=${e.id}`} className="mr-2 underline">Switch to {e.name}</Link>
          ))}
        </p>
      ) : null}
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{done}</p> : null}

      <p className="text-sm text-muted">
        {closedThrough ? `Months are closed through ${closedThrough}.` : "No month has been closed yet."}
      </p>

      {!data.month ? (
        <p className="rounded-[10px] border border-line bg-panel p-5 text-sm text-muted">
          {closedThrough ? "Last month is closed. The next one can be closed once it's over." : "There's nothing in the books to close yet."}
        </p>
      ) : (
        <section className="rounded-[10px] border border-line bg-panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">{monthLabel(data.month)}</h2>
            {data.months.length > 1 ? (
              <form className="flex items-center gap-2 text-sm" action="/accounts/month-end">
                <input type="hidden" name="entity" value={entity.id} />
                <label htmlFor="month-pick" className="text-muted">Month</label>
                <select id="month-pick" name="month" defaultValue={data.month} className="rounded-md border border-line bg-transparent px-2 py-1">
                  {data.months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
                <button className={button}>Show</button>
              </form>
            ) : null}
          </div>
          {!closedThrough && data.months.length > 1 ? (
            <p className="mt-1 text-sm text-muted">Closing a month also locks every month before it.</p>
          ) : null}

          <h3 className="mt-5 text-sm font-semibold text-ink">Checked automatically</h3>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {data.checks.map((c) => (
              <li key={c.key} className="flex gap-2">
                <span aria-hidden="true" className={c.ok ? "text-good" : c.blocker ? "text-bad" : "text-warn"}>
                  {c.ok ? "✓" : c.blocker ? "✕" : "!"}
                </span>
                <span>
                  <span className="font-medium">{c.label}</span>
                  <span className="sr-only">{c.ok ? " (done)" : c.blocker ? " (must be fixed)" : " (warning)"}</span>
                  {". "}
                  <span className="text-muted">{c.detail}</span>{" "}
                  {!c.ok ? <Link href={`${c.href}${c.key === "reconciled" || c.key === "sales" ? `?entity=${entity.id}` : ""}`} className="text-accent hover:underline">Go there</Link> : null}
                </span>
              </li>
            ))}
          </ul>

          <h3 className="mt-5 text-sm font-semibold text-ink">Your tasks</h3>
          {!data.close ? (
            <div className="mt-2 text-sm">
              <ul className="mb-3 list-disc pl-5 text-muted">
                {(data.templates.length > 0 ? data.templates.map((t) => t.title) : STARTER_TASKS).map((t) => <li key={t}>{t}</li>)}
              </ul>
              {canWork ? (
                <form action={startMonthAction}>
                  {hidden}
                  <button className={primary}>Start the checklist for {monthLabel(data.month)}</button>
                </form>
              ) : null}
            </div>
          ) : (
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {data.tasks.length === 0 ? <li className="text-muted">No tasks on this month&apos;s list.</li> : null}
              {data.tasks.map((t) => (
                <li key={t.id}>
                  <form action={toggleTaskAction} className="flex flex-wrap items-center gap-2">
                    {hidden}
                    <input type="hidden" name="taskId" value={t.id} />
                    <input type="hidden" name="done" value={t.done ? "0" : "1"} />
                    <button
                      disabled={!canWork}
                      aria-label={t.done ? `Untick: ${t.title}` : `Tick: ${t.title}`}
                      className={`flex h-5 w-5 items-center justify-center rounded border ${t.done ? "border-accent bg-accent text-white" : "border-line"}`}
                    >
                      {t.done ? "✓" : ""}
                    </button>
                    <span className={t.done ? "text-muted line-through" : ""}>{t.title}</span>
                    {t.by ? <span className="text-xs text-muted">ticked by {t.by}</span> : null}
                  </form>
                </li>
              ))}
            </ul>
          )}

          {data.close && canClose ? (
            <form action={closeMonthAction} className="mt-5 flex flex-wrap items-center gap-3">
              {hidden}
              <input type="hidden" name="closeId" value={data.close.id} />
              <button className={primary} disabled={data.blocked !== null}>Close {monthLabel(data.month)}</button>
              {data.blocked ? <span className="text-sm text-muted">{data.blocked}</span> : <span className="text-sm text-muted">Locks the books through its last day.</span>}
            </form>
          ) : null}
          {data.close && !canClose ? <p className="mt-5 text-sm text-muted">An admin or owner closes the month.</p> : null}
        </section>
      )}

      {data.history.length > 0 ? (
        <section className="rounded-[10px] border border-line bg-panel p-5">
          <h2 className="text-base font-semibold text-ink">Closed months</h2>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            {data.history.map((h, i) => (
              <li key={h.id} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{monthLabel(h.month)}</span>
                <span className="text-muted">
                  closed{h.by ? ` by ${h.by}` : ""}{h.closedAt ? ` on ${h.closedAt.toLocaleDateString("en-US")}` : ""}
                </span>
                {i === 0 && isOwner ? (
                  <form action={reopenMonthAction}>
                    <input type="hidden" name="entityId" value={entity.id} />
                    <input type="hidden" name="closeId" value={h.id} />
                    <button className={button}>Reopen</button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          {!isOwner ? <p className="mt-2 text-xs text-muted">Only owners can reopen a month.</p> : null}
        </section>
      ) : null}

      {canClose ? (
        <section className="rounded-[10px] border border-line bg-panel p-5">
          <h2 className="text-base font-semibold text-ink">The company&apos;s task list</h2>
          <p className="mt-1 text-sm text-muted">Copied onto each month when its checklist starts.</p>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {data.templates.length === 0
              ? STARTER_TASKS.map((t) => <li key={t} className="text-muted">{t} <span className="text-xs">(starter list)</span></li>)
              : data.templates.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-3">
                    <span>{t.title}</span>
                    <form action={removeTemplateAction}>
                      {hidden}
                      <input type="hidden" name="templateId" value={t.id} />
                      <button className="text-xs text-muted underline hover:text-bad">Remove</button>
                    </form>
                  </li>
                ))}
          </ul>
          <form action={addTemplateAction} className="mt-3 flex flex-wrap gap-2">
            {hidden}
            <input name="title" required minLength={3} maxLength={120} placeholder="e.g. Count the safe" aria-label="New task" className="w-72 rounded-md border border-line bg-transparent px-2 py-1.5 text-sm" />
            <button className={button}>Add a task</button>
          </form>
        </section>
      ) : null}
    </div>
  );
}
