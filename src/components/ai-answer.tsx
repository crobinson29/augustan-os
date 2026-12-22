import Link from "next/link";
import { AnswerLabel } from "@/components/tool-result";
import { aiCost, type AiToolCall } from "@/modules/finance/ai-chat";

/** The tool calls stored with an AI answer (a JSON list in the database). */
export function callsOf(json: unknown): AiToolCall[] {
  return Array.isArray(json) ? (json as AiToolCall[]).filter((c) => c && typeof c.tool === "string") : [];
}

/** An AI mode answer, with the tool results it was based on, its model, tokens and rough cost. */
export function AiAnswer({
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
