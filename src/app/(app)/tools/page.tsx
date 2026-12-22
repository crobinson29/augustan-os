import Link from "next/link";
import { Suspense } from "react";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { ReportTabs } from "../reports/report-parts";
import { ToolResultCard } from "@/components/tool-result";
import { isToolName, runTool, toolList, type ToolInput, type ToolParamName } from "@/modules/finance/tools";

export default function ToolsPage({ searchParams }: PageProps<"/tools">) {
  return (
    <>
      <PageHeader
        title="Calculators"
        description="Ask a financial question in a few words. Every answer shows how it was worked out and links to the numbers behind it."
      />
      <div className="mt-4">
        <ReportTabs active="tools" query="" />
      </div>
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ToolsView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const paramNames: ToolParamName[] = ["period", "shop", "shops", "price", "volume", "cost", "fixed"];

async function ToolsView({ searchParams }: { searchParams: PageProps<"/tools">["searchParams"] }) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 100);
  const chosen = one(params.tool);
  const input: ToolInput = { entity: one(params.entity) || undefined };
  for (const p of paramNames) input[p] = one(params[p]);
  // runTool checks the user is signed in and a member before reading anything.
  const result = isToolName(chosen) ? await runTool(chosen, input) : null;

  return (
    <div className="mt-6 flex max-w-5xl flex-col gap-6">
      {result ? (
        "error" in result ? (
          <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            {result.error}
          </p>
        ) : (
          <ToolResultCard result={result} />
        )
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {toolList.map((tool) => {
          const active = tool.name === chosen;
          return (
            <section
              key={tool.name}
              id={tool.name}
              className={`rounded-lg border bg-white p-4 dark:bg-zinc-950 ${active ? "border-zinc-500 dark:border-zinc-400" : "border-zinc-200 dark:border-zinc-800"}`}
            >
              <h2 className="text-sm font-semibold">{tool.title}</h2>
              <p className="mt-1 text-xs text-zinc-500">{tool.description}</p>
              <form action="/tools" className="mt-3 flex flex-col gap-2">
                <input type="hidden" name="tool" value={tool.name} />
                {tool.params.map((p) => (
                  <label key={p.name} className="text-sm">
                    <span className="font-medium">{p.label}</span>
                    <input
                      name={p.name}
                      placeholder={p.placeholder}
                      defaultValue={active ? (input[p.name] ?? "") : ""}
                      className={inputClass}
                      autoComplete="off"
                    />
                  </label>
                ))}
                <button
                  type="submit"
                  className="self-start rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
                >
                  {tool.params.length === 0 ? "Show" : "Work it out"}
                </button>
              </form>
              <p className="mt-3 text-xs text-zinc-500">
                Answers questions like: {tool.examples.map((e) => `"${e}"`).join(", ")}
              </p>
            </section>
          );
        })}
      </div>
      <p className="text-xs text-zinc-500">
        Leave a box empty for the default: last month, all shops, no change.{" "}
        <Link href="/reports" className="underline underline-offset-2">
          Full reports
        </Link>
      </p>
    </div>
  );
}
