import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { AnswerLabel, ToolResultCard } from "@/components/tool-result";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { aiCost, aiSettings, type AiToolCall } from "@/modules/finance/ai-chat";
import { exampleQuestions } from "@/modules/finance/command";
import { loadScope } from "@/modules/finance/report-data";
import { isToolName, runTool, type ToolInput, type ToolResult } from "@/modules/finance/tools";
import { ask, clearHistory } from "./actions";

export default function CommandPage({ searchParams }: PageProps<"/command">) {
  return (
    <>
      <PageHeader
        title="Ask Augustan"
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
  const ai = aiSettings(process.env, organization.slug);
  // The latest answer is worked out again, live, with its full detail and sources: for an
  // AI answer, every tool it used (up to three); otherwise the one tool that answered.
  const latestCalls: { tool: string; input: ToolInput }[] =
    latest?.mode === "ai"
      ? callsOf(latest.toolCalls).filter((c) => c.ok).slice(0, 3)
      : latest?.tool
        ? [{ tool: latest.tool, input: (latest.input ?? {}) as ToolInput }]
        : [];
  const live = (await Promise.all(latestCalls.filter((c) => isToolName(c.tool)).map((c) => runTool(c.tool, c.input)))).filter(
    (r): r is ToolResult => !("error" in r),
  );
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
                {m.mode === "ai" ? (
                  <AiAnswer
                    answer={m.answer}
                    calls={callsOf(m.toolCalls)}
                    model={m.model}
                    inputTokens={m.inputTokens}
                    outputTokens={m.outputTokens}
                    isLatest={isLatest}
                  />
                ) : null}
                {isLatest && live.length > 0 ? (
                  live.map((r, i) => <ToolResultCard key={i} result={r} label="Calculated" />)
                ) : m.mode === "ai" ? null : (
                  <p
                    role={isLatest ? "status" : undefined}
                    className={`rounded-lg border p-3 text-sm ${
                      m.tool ? "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                    }`}
                  >
                    {m.tool ? (
                      <>
                        <AnswerLabel kind="calculated" />
                        <br />
                      </>
                    ) : null}
                    <span className="whitespace-pre-line">{m.answer}</span>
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
          name="mode"
          value="rules"
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Ask
        </button>
        {ai.on ? (
          <button
            type="submit"
            name="mode"
            value="ai"
            className="rounded-md border border-violet-400 px-4 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50 dark:border-violet-700 dark:text-violet-300 dark:hover:bg-violet-950"
          >
            Ask AI
          </button>
        ) : null}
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
            {ai.on
              ? `Ask uses simple rules and costs nothing; it calls the AI only when the rules can't place a question. Ask AI uses Claude (${ai.model}), which costs a little per question and can compare shops in one go.`
              : "Answers come from simple rules and your own books, not an AI service, so they cost nothing and always work the same way."}{" "}
            Shops: {shops.map((s) => s.name).join(", ") || "none set up"}.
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

/** The tool calls stored with an AI answer (a JSON list in the database). */
function callsOf(json: unknown): AiToolCall[] {
  return Array.isArray(json) ? (json as AiToolCall[]).filter((c) => c && typeof c.tool === "string") : [];
}

function AiAnswer({
  answer,
  calls,
  model,
  inputTokens,
  outputTokens,
  isLatest,
}: {
  answer: string;
  calls: AiToolCall[];
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  isLatest: boolean;
}) {
  const cost = model && inputTokens !== null && outputTokens !== null ? aiCost(model, inputTokens, outputTokens) : null;
  return (
    <div role={isLatest ? "status" : undefined} className="rounded-lg border border-violet-200 bg-white p-3 text-sm dark:border-violet-900 dark:bg-zinc-950">
      <AnswerLabel kind="ai" />
      <p className="whitespace-pre-line">{answer}</p>
      <div className="mt-2 border-t border-zinc-100 pt-2 text-xs text-zinc-500 dark:border-zinc-800">
        <p>
          {model ? `Written by ${model}. ` : ""}
          {calls.length > 0 ? "Based on these tool results:" : "No tool results were used, so it contains no figures from your books."}
        </p>
        {calls.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-0.5">
            {calls.map((c, i) => (
              <li key={i}>
                <Link
                  href={`/tools?${new URLSearchParams({ tool: c.tool, ...(c.input as Record<string, string>) })}#${c.tool}`}
                  className="underline underline-offset-2"
                >
                  {c.understood}
                </Link>
                {c.ok ? null : " (couldn't be worked out)"}
              </li>
            ))}
          </ul>
        ) : null}
        {inputTokens !== null && outputTokens !== null ? (
          <p className="mt-1">
            {inputTokens.toLocaleString("en-US")} tokens in, {outputTokens.toLocaleString("en-US")} out
            {cost ? `, about ${cost}` : ""}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
