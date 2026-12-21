// Transactions → Waiting for approval: entries typed in while a company has approval on
// (Settings → Approvals). Admins and owners approve or reject other people's entries;
// everyone can withdraw their own. Nothing is in the books until it is approved.
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { loadDrafts } from "@/modules/finance/approvals-data";
import { formatEntryNumber } from "@/modules/finance/journal";
import { approveAction, rejectAction, withdrawAction } from "./actions";

export default function ApprovalsPage({ searchParams }: PageProps<"/transactions/approvals">) {
  return (
    <>
      <PageHeader
        title="Waiting for approval"
        description="Entries typed in while approval is on. They reach the books only once an admin or owner other than the person who typed them approves."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <Drafts searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const day = (d: Date) => d.toISOString().slice(0, 10);

async function Drafts({ searchParams }: { searchParams: PageProps<"/transactions/approvals">["searchParams"] }) {
  const ctx = await requireMember();
  const params = await searchParams;
  const { pending, recent } = await loadDrafts(ctx.organization.id);
  const canDecide = hasRole(ctx.role, "ADMIN");
  const error = one(params.error);
  const done = one(params.done) ?? (one(params.sent) ? "Sent for approval. It will be in the books once an admin or owner approves it." : undefined);

  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="flex flex-wrap gap-4 text-sm">
        <Link href="/transactions" className="text-accent hover:underline">‹ Transactions</Link>
        {canDecide ? (
          <Link href="/settings/approvals" className="text-accent hover:underline">Approval settings</Link>
        ) : null}
      </div>
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{done}</p> : null}

      {pending.length === 0 ? (
        <p className="rounded-[10px] border border-line bg-panel p-5 text-sm text-muted">Nothing is waiting for approval.</p>
      ) : null}

      {pending.map((d) => {
        const fmt = (v: bigint) => formatMoney(money(v, d.currency));
        const mine = d.createdById === ctx.user.id;
        return (
          <section key={d.id} className="rounded-[10px] border border-line bg-panel p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">
                {d.memo || "(no memo)"} <span className="font-normal text-muted">· {fmt(d.amount)}</span>
              </h2>
              <p className="text-sm text-muted">
                {day(d.date)} · {d.company} · typed in by {mine ? "you" : d.author}
              </p>
            </div>
            {d.editOf ? (
              <p className="mt-1 text-sm text-muted">
                An edit of{" "}
                <Link href={`/transactions/${d.editOf.id}`} className="text-accent hover:underline">
                  {d.editOf.number !== null ? formatEntryNumber(d.editOf.number) : "a transaction"}
                </Link>
                : approving it cancels that one on its own date and records this version.
              </p>
            ) : null}
            <Lines lines={d.lines} fmt={fmt} />
            <div className="mt-4 flex flex-wrap items-start gap-3">
              {canDecide && !mine ? (
                <>
                  <form action={approveAction}>
                    <input type="hidden" name="draftId" value={d.id} />
                    <button className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">Approve</button>
                  </form>
                  <form action={rejectAction} className="flex flex-wrap items-start gap-2">
                    <input type="hidden" name="draftId" value={d.id} />
                    <input
                      name="note"
                      required
                      maxLength={500}
                      placeholder="Why it's rejected"
                      aria-label="Why it's rejected"
                      className="w-64 rounded-md border border-line bg-transparent px-2 py-1.5 text-sm"
                    />
                    <button className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">Reject</button>
                  </form>
                </>
              ) : null}
              {mine ? (
                <>
                  <form action={withdrawAction}>
                    <input type="hidden" name="draftId" value={d.id} />
                    <button className="rounded-md border border-line px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">Withdraw</button>
                  </form>
                  <p className="self-center text-sm text-muted">Someone else must approve your own entries.</p>
                </>
              ) : null}
              {!canDecide && !mine ? <p className="text-sm text-muted">Waiting for an admin or owner.</p> : null}
            </div>
          </section>
        );
      })}

      {recent.length > 0 ? (
        <section className="rounded-[10px] border border-line bg-panel p-5">
          <h2 className="text-base font-semibold text-ink">Recently dealt with</h2>
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="py-1 pr-3 font-medium">Date</th>
                <th className="py-1 pr-3 font-medium">Memo</th>
                <th className="py-1 pr-3 text-right font-medium">Amount</th>
                <th className="py-1 pr-3 font-medium">Typed in by</th>
                <th className="py-1 font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((d) => (
                <tr key={d.id} className="border-t border-line align-top">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{day(d.date)}</td>
                  <td className="py-1.5 pr-3">{d.memo || "(no memo)"}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(money(d.amount, d.currency))}</td>
                  <td className="py-1.5 pr-3">{d.createdById === ctx.user.id ? "You" : d.author}</td>
                  <td className="py-1.5">
                    {d.status === "APPROVED" && d.journalEntryId ? (
                      <Link href={`/transactions/${d.journalEntryId}`} className="text-accent hover:underline">
                        Approved by {d.decider}
                      </Link>
                    ) : d.status === "REJECTED" ? (
                      <span className="text-bad">Rejected by {d.decider}: {d.note}</span>
                    ) : (
                      <span className="text-muted">Withdrawn</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}

function Lines({
  lines,
  fmt,
}: {
  lines: { account: string; location: string; debit: bigint; credit: bigint }[];
  fmt: (v: bigint) => string;
}) {
  return (
    <table className="mt-3 w-full text-sm">
      <thead className="text-left text-muted">
        <tr>
          <th className="py-1 pr-3 font-medium">Account</th>
          <th className="py-1 pr-3 font-medium">Shop</th>
          <th className="py-1 pr-3 text-right font-medium">Debit</th>
          <th className="py-1 text-right font-medium">Credit</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <tr key={i} className="border-t border-line">
            <td className="py-1.5 pr-3">{l.account}</td>
            <td className="py-1.5 pr-3">{l.location}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums">{l.debit > 0n ? fmt(l.debit) : ""}</td>
            <td className="py-1.5 text-right tabular-nums">{l.credit > 0n ? fmt(l.credit) : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
