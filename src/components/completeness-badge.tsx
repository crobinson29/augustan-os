// The yellow "Incomplete" badge on the dashboard and reports: what looks missing from the
// books for the period (rules in src/modules/finance/completeness.ts). Shows nothing when
// the data looks complete.
import { hasIssues, type Completeness } from "@/modules/finance/completeness";

export function CompletenessBadge({ result }: { result: Completeness }) {
  if (!hasIssues(result)) return null;
  const incomplete = result.missing.length > 0;
  return (
    <details className="rounded-[10px] border border-warn/40 bg-warn-soft px-4 py-2 text-sm text-warn" open={result.missing.length + result.checks.length <= 4}>
      <summary className="cursor-pointer">
        <span className="rounded bg-warn px-1.5 py-0.5 text-xs font-semibold text-white dark:text-zinc-900">{incomplete ? "Incomplete" : "Check"}</span>
        <span className="ml-2">
          {incomplete
            ? `Some data looks missing for this period (${result.missing.length} item${result.missing.length === 1 ? "" : "s"}): the figures may be too low or too high.`
            : "Costs may be missing: check before relying on these figures."}
        </span>
      </summary>
      <ul className="mt-2 list-disc pl-5">
        {result.missing.map((i) => (
          <li key={i.text}>{i.text}</li>
        ))}
        {result.checks.map((i) => (
          <li key={i.text} className="font-medium">
            {i.text}
          </li>
        ))}
      </ul>
    </details>
  );
}
