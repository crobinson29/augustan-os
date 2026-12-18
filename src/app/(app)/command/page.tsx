import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { ToolResultCard } from "@/components/tool-result";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { exampleQuestions } from "@/modules/finance/command";
import { loadScope } from "@/modules/finance/report-data";
import { isToolName, runTool, type ToolInput } from "@/modules/finance/tools";
import { ask, clearHistory } from "./actions";

export default function CommandPage({ searchParams }: PageProps<"/command">) {
  return (
    <>
      <PageHeader
        title="Ask ATLAS"
        description="Ask about sales, costs, profit, cash or franchise fees in your own words, then follow up (“and in August?”). Every answer shows how it was worked out."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <CommandView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const HISTORY = 20;

async function CommandView({ searchParams }: { searchParams: PageProps<"/command">["searchParams"] }) {
  const { user, organization } = await requireMember();
  const params = await searchParams;
  // ?q= only fills in the box (e.g. from an old link); asking always goes through the form.
  const prefill = ((Array.isArray(params.q) ? params.q[0] : params.q) ?? "").slice(0, 300);

  const [scope, recent] = await Promise.all([
    loadScope(organization.id, "all"),
    db.chatMessage.findMany({
      where: { userId: user.id, organizationId: organization.id },
      orderBy: { createdAt: "desc" },
      take: HISTORY,
    }),
  ]);
  const messages = recent.reverse(); // oldest first, like a conversation
  const latest = messages.at(-1);
  // The latest answer is worked out again, live, with its full detail and sources.
  const live = latest?.tool && isToolName(latest.tool) ? await runTool(latest.tool, (latest.input ?? {}) as ToolInput) : null;
  const shops = scope?.locations ?? [];

  return (
    <div className="mt-6 flex max-w-3xl flex-col gap-4">
      {messages.length > 0 ? (
        <section aria-label="Conversation" className="flex flex-col gap-4">
          {messages.map((m) => {
            const isLatest = m.id === latest?.id;
            const calculatorHref =
              m.tool && isToolName(m.tool)
                ? `/tools?${new URLSearchParams({ tool: m.tool, ...((m.input ?? {}) as Record<string, string>) })}#${m.tool}`
                : null;
            return (
              <div key={m.id} className="flex flex-col gap-2">
                <p className="self-end rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">{m.question}</p>
                {m.understood ? (
                  <p className="text-xs text-zinc-500">
                    Understood as: <span className="font-medium text-zinc-700 dark:text-zinc-300">{m.understood}</span>
                    {calculatorHref ? (
                      <>
                        {" · "}
                        <Link href={calculatorHref} className="underline underline-offset-2">
                          Change the details
                        </Link>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {isLatest && live && !("error" in live) ? (
                  <ToolResultCard result={live} />
                ) : (
                  <p
                    role={isLatest ? "status" : undefined}
                    className={`rounded-lg border p-3 text-sm ${
                      m.tool ? "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                    }`}
                  >
                    {m.answer}
                  </p>
                )}
              </div>
            );
          })}
        </section>
      ) : null}

      <form action={ask} className="flex gap-2">
        <label htmlFor="q" className="sr-only">
          Your question
        </label>
        <input
          id="q"
          name="q"
          defaultValue={prefill}
          placeholder={messages.length > 0 ? "Ask another question, or follow up: “and in August?”" : "e.g. Labor at Lakeside in July"}
          className={`${inputClass} flex-1`}
          autoComplete="off"
          autoFocus
          maxLength={300}
        />
        <button
          type="submit"
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Ask
        </button>
      </form>

      <section aria-labelledby="examples-heading" className="mt-2">
        <h2 id="examples-heading" className="text-xs font-medium uppercase tracking-wide text-zinc-400">
          Try asking
        </h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {exampleQuestions.map((q) => (
            <li key={q}>
              <form action={ask}>
                <input type="hidden" name="q" value={q} />
                <button
                  type="submit"
                  className="rounded-full border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  {q}
                </button>
              </form>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          <p>
            Answers come from simple rules and your own books, not an AI service, so they cost nothing and
            always work the same way. Shops: {shops.map((s) => s.name).join(", ") || "none set up"}.
          </p>
          {messages.length > 0 ? (
            <form action={clearHistory}>
              <button type="submit" className="underline underline-offset-2 hover:text-zinc-950 dark:hover:text-zinc-50">
                Clear my history
              </button>
            </form>
          ) : null}
        </div>
      </section>
    </div>
  );
}
