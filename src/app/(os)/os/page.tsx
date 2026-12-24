import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AiAnswer, callsOf } from "@/components/ai-answer";
import { AnswerLabel, ToolResultCard } from "@/components/tool-result";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { lockedReason } from "@/modules/billing/billing";
import { divisionCards } from "@/modules/billing/billing-data";
import { isToolName, runTool, type ToolInput, type ToolResult } from "@/modules/finance/tools";
import { BASICS_NOTE } from "@/modules/os/finance-basics";
import type { StoredDetails } from "@/modules/os/chat-documents";
import { clearHistory } from "../../(app)/command/actions";
import { deleteConversation } from "./actions";
import { ChatBar, ScrollToEnd, SendCard } from "./chat-parts";

export const metadata: Metadata = { title: "Augustan OS" };
// A question can fetch from the POS (the payroll hours check): within Vercel Hobby's limit.
export const maxDuration = 60;

/** How many earlier messages the chat shows. */
const HISTORY = 30;

/**
 * The Augustan OS home, the first page after signing in: a chat that answers finance questions and
 * questions about the business (Ask Augustan's tools, built-in finance basics, AI mode when on),
 * with a + button to upload photos of documents and send their details to Augustan Finance.
 * The divisions are in the sidebar's Divisions drop-down.
 */
export default function OsHomePage({ searchParams }: PageProps<"/os">) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted">Loading…</p>}>
      <OsChat searchParams={searchParams} />
    </Suspense>
  );
}

const usd = (cents: string | null) => (cents ? `${BigInt(cents) / 100n}.${String(BigInt(cents) % 100n).padStart(2, "0")}` : "");

async function OsChat({ searchParams }: { searchParams: PageProps<"/os">["searchParams"] }) {
  const { user, organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const { cards } = await divisionCards(organization.id);
  const financeOpen = cards.find((c) => c.slug === "finance")?.access.state === "open";
  const locked = cards.find((c) => c.slug === one(params.locked));
  // ?c=<id> shows one of the person's previous conversations, read-only.
  const cId = one(params.c);
  const viewing = cId && /^[0-9a-f-]{36}$/i.test(cId)
    ? await db.chatConversation.findFirst({ where: { id: cId, userId: user.id, organizationId: organization.id } })
    : null;
  const canUpload = hasRole(role, "MEMBER") && financeOpen && !viewing;

  const messages = viewing
    ? await db.chatMessage.findMany({ where: { conversationId: viewing.id, userId: user.id }, orderBy: { createdAt: "asc" }, take: 200 })
    : (
        await db.chatMessage.findMany({ where: { userId: user.id, organizationId: organization.id, conversationId: null }, orderBy: { createdAt: "desc" }, take: HISTORY })
      ).reverse();
  const latest = messages.at(-1);
  // The newest answer is worked out again, live, with its detail and sources (as on Ask Augustan).
  const latestCalls: { tool: string; input: ToolInput }[] = !financeOpen || viewing
    ? []
    : latest?.mode === "ai" && !latest.documentId
      ? callsOf(latest.toolCalls).filter((c) => c.ok).slice(0, 3)
      : latest?.tool
        ? [{ tool: latest.tool, input: (latest.input ?? {}) as ToolInput }]
        : [];
  const live = (await Promise.all(latestCalls.filter((c) => isToolName(c.tool)).map((c) => runTool(c.tool, c.input)))).filter((r): r is ToolResult => !("error" in r));

  // For the upload cards: vendors to pick from and the cost accounts, by company.
  const hasUploads = canUpload && messages.some((m) => m.documentId && !(m.docDetails as StoredDetails | null)?.billId);
  const [vendors, accounts] = hasUploads
    ? await Promise.all([
        db.contact.findMany({ where: { organizationId: organization.id, isVendor: true, archivedAt: null }, select: { name: true }, orderBy: { name: "asc" }, take: 500 }),
        db.ledgerAccount.findMany({
          where: { type: "EXPENSE", archivedAt: null, entity: { organizationId: organization.id, archivedAt: null } },
          select: { id: true, code: true, name: true, entity: { select: { name: true } } },
          orderBy: [{ entity: { name: "asc" } }, { code: "asc" }],
        }),
      ])
    : [[], []];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {messages.length === 0 && !viewing ? (
        // A blank white screen until the first question is asked.
        <div className="mx-auto mt-6 mb-4 flex w-[calc(100%-2rem)] max-w-3xl min-h-0 flex-1 items-center justify-center rounded-[10px] border border-line bg-panel sm:w-[calc(100%-3rem)]">
          <h1 className="text-2xl font-semibold text-ink">Ask Augustan AI</h1>
        </div>
      ) : null}
      <div className={messages.length === 0 && !viewing ? "shrink-0" : "min-h-0 flex-1 overflow-y-auto"}>
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
          {one(params.subscribed) ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">Thank you: {one(params.subscribed)} is open.</p> : null}
          {one(params.pending) ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">Stripe hasn&apos;t confirmed the payment yet. This usually takes a few seconds: reload the page.</p> : null}
          {locked && locked.access.state !== "open" ? (
            <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
              {locked.access.state === "locked" ? `${locked.name} is locked. ${lockedReason(locked.access.status)}` : `${locked.name} needs a subscription.`}{" "}
              <Link href={`/plans#${locked.slug}`} className="underline">
                Plans
              </Link>
            </p>
          ) : null}

          {viewing ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-4 py-2.5 text-sm">
              <span className="font-medium text-ink">Previous conversation</span>
              <span className="text-muted">
                {viewing.endedAt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}
              </span>
              <Link href="/os" className="ml-auto text-accent hover:underline">
                Back to the current chat
              </Link>
              <form action={deleteConversation}>
                <input type="hidden" name="id" value={viewing.id} />
                <button type="submit" className="text-bad hover:underline">
                  Delete
                </button>
              </form>
            </div>
          ) : null}
          {messages.length === 0 ? null : (
            <section aria-label="Conversation" className="flex flex-col gap-5">
              {messages.map((m) => {
                const isLatest = m.id === latest?.id;
                const details = m.docDetails as StoredDetails | null;
                return (
                  <div key={m.id} className="flex flex-col gap-2">
                    <p className="max-w-[85%] self-end rounded-2xl bg-accent-soft px-4 py-2 text-[15px] text-ink">{m.question}</p>
                    {m.documentId ? (
                      <div className="rounded-lg border border-line bg-panel p-3 text-sm" role={isLatest ? "status" : undefined}>
                        {m.mode === "ai" ? <AnswerLabel kind="ai" /> : null}
                        <p className="text-ink">{m.answer}</p>
                        <p className="mt-1">
                          <a href={`/documents/${m.documentId}/file`} target="_blank" rel="noopener" className="text-accent hover:underline">
                            Open the document
                          </a>
                          {m.mode === "ai" && details?.aiCost ? <span className="text-xs text-muted"> · read by {m.model}, about {details.aiCost}</span> : null}
                        </p>
                        {details?.billId ? (
                          <p className="mt-2 font-medium text-good">
                            Sent to Augustan Finance as a draft bill.{" "}
                            <Link href={`/bills/${details.billId}`} className="text-accent hover:underline">
                              Open the bill
                            </Link>
                          </p>
                        ) : canUpload ? (
                          <SendCard
                            messageId={m.id}
                            initial={{ vendor: details?.vendor ?? "", date: details?.date ?? "", total: usd(details?.total ?? null), reference: details?.reference ?? "" }}
                            vendors={vendors.map((v) => v.name)}
                            accounts={accounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}`, group: a.entity.name }))}
                          />
                        ) : null}
                      </div>
                    ) : m.mode === "ai" ? (
                      <AiAnswer answer={m.answer} calls={callsOf(m.toolCalls)} model={m.model} inputTokens={m.inputTokens} outputTokens={m.outputTokens} isLatest={isLatest} />
                    ) : null}
                    {m.documentId ? null : isLatest && live.length > 0 ? (
                      live.map((r, i) => <ToolResultCard key={i} result={r} label="Calculated" />)
                    ) : m.mode === "ai" ? null : (
                      <div role={isLatest ? "status" : undefined} className="text-[15px] leading-relaxed text-ink">
                        {m.tool ? <AnswerLabel kind="calculated" /> : m.mode === "basics" && m.understood ? <AnswerLabel kind="basics" /> : null}
                        <p className="whitespace-pre-line">{m.answer}</p>
                        {m.mode === "basics" && m.understood ? <p className="mt-1 text-xs text-muted">{BASICS_NOTE}</p> : null}
                      </div>
                    )}
                  </div>
                );
              })}
              <ScrollToEnd />
            </section>
          )}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-6">
        <ChatBar
          canUpload={canUpload}
          placeholder={viewing ? "Ask a question (it starts in your current chat)" : messages.length ? "Ask a follow-up, e.g. “and in August?”" : "Ask about your business or any finance question"}
        />
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-muted">
          <p>Augustan answers finance questions and questions about your business, from your own books.</p>
          {messages.length > 0 && !viewing ? (
            <form action={clearHistory}>
              <input type="hidden" name="from" value="os" />
              <button type="submit" className="underline underline-offset-2 hover:text-ink">
                Clear chat
              </button>
            </form>
          ) : null}
        </div>
      </div>
    </div>
  );
}
