import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { ToolResultCard } from "@/components/tool-result";
import { requireMember } from "@/lib/session";
import { exampleQuestions, interpretCommand } from "@/modules/finance/command";
import { loadScope } from "@/modules/finance/report-data";
import { runTool } from "@/modules/finance/tools";

export default function CommandPage({ searchParams }: PageProps<"/command">) {
  return (
    <>
      <PageHeader
        title="Ask ATLAS"
        description="Ask about sales, costs, profit, cash or franchise fees in your own words. Every answer shows how it was worked out."
      />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <CommandView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function CommandView({ searchParams }: { searchParams: PageProps<"/command">["searchParams"] }) {
  const { organization } = await requireMember();
  const params = await searchParams;
  const question = ((Array.isArray(params.q) ? params.q[0] : params.q) ?? "").slice(0, 300).trim();
  const scope = await loadScope(organization.id, "all");
  const shops = scope?.locations ?? [];

  const command = question ? interpretCommand(question, shops, new Date()) : null;
  const result = command && "tool" in command ? await runTool(command.tool, command.input) : null;
  // The same question as a calculator, so the details can be changed by hand.
  const calculatorHref =
    command && "tool" in command
      ? `/tools?${new URLSearchParams({ tool: command.tool, ...(command.input as Record<string, string>) })}#${command.tool}`
      : null;

  return (
    <div className="mt-6 flex max-w-3xl flex-col gap-4">
      <form action="/command" className="flex gap-2">
        <label htmlFor="q" className="sr-only">
          Your question
        </label>
        <input
          id="q"
          name="q"
          defaultValue={question}
          placeholder="e.g. Labor at Lakeside in July"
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

      {question ? (
        <div className="flex flex-col gap-3">
          <p className="self-end rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white dark:bg-zinc-100 dark:text-zinc-900">{question}</p>
          {command && "tool" in command ? (
            <p className="text-xs text-zinc-500">
              Understood as: <span className="font-medium text-zinc-700 dark:text-zinc-300">{command.understood}</span>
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
          {result && "error" in result ? (
            <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
              {result.error}
            </p>
          ) : null}
          {result && !("error" in result) ? <ToolResultCard result={result} /> : null}
          {command && "help" in command ? (
            <p role="status" className="rounded-md border border-zinc-200 bg-white p-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
              {command.help}
            </p>
          ) : null}
        </div>
      ) : null}

      <section aria-labelledby="examples-heading" className="mt-2">
        <h2 id="examples-heading" className="text-xs font-medium uppercase tracking-wide text-zinc-400">
          Try asking
        </h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {exampleQuestions.map((q) => (
            <li key={q}>
              <Link
                href={`/command?${new URLSearchParams({ q })}`}
                className="block rounded-full border border-zinc-300 px-3 py-1 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                {q}
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-zinc-500">
          Answers come from simple rules and your own books, not an AI service, so they cost nothing and
          always work the same way. Shops: {shops.map((s) => s.name).join(", ") || "none set up"}.
        </p>
      </section>
    </div>
  );
}
