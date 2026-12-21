// The yellow "Incomplete" badge on the dashboard and reports: what looks missing from the
// books for the period (rules in src/modules/finance/completeness.ts). Shows nothing when
// the data looks complete. Admins and owners can mark a shop's missing POS days as closed.
import Link from "next/link";
import { markClosedAction } from "@/app/(app)/settings/closed-days/actions";
import { hasIssues, type Completeness } from "@/modules/finance/completeness";

export function CompletenessBadge({
  result,
  canMarkClosed = false,
  returnTo = "/",
  notice,
}: {
  result: Completeness;
  /** Admins and owners: show "Mark as closed" next to missing POS days. */
  canMarkClosed?: boolean;
  /** The page to come back to after marking days closed. */
  returnTo?: string;
  /** The result of marking days closed (from the page's ?done= or ?error=). */
  notice?: { done?: string; error?: string };
}) {
  const message = notice?.error ? (
    <p
      role="alert"
      className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad"
    >
      {notice.error}
    </p>
  ) : notice?.done ? (
    <p
      role="status"
      className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good"
    >
      {notice.done}
    </p>
  ) : null;
  if (!hasIssues(result)) return message;
  const incomplete = result.missing.length > 0;
  return (
    <>
      {message}
      <details
        className="rounded-[10px] border border-warn/40 bg-warn-soft px-4 py-2 text-sm text-warn"
        open={result.missing.length + result.checks.length <= 4}
      >
        <summary className="cursor-pointer">
          <span className="rounded bg-warn px-1.5 py-0.5 text-xs font-semibold text-white dark:text-zinc-900">
            {incomplete ? "Incomplete" : "Check"}
          </span>
          <span className="ml-2">
            {incomplete
              ? `Some data looks missing for this period (${result.missing.length} item${result.missing.length === 1 ? "" : "s"}): the figures may be too low or too high.`
              : "Costs may be missing: check before relying on these figures."}
          </span>
        </summary>
        <ul className="mt-2 list-disc pl-5">
          {result.missing.map((i) => (
            <li key={i.text}>
              {i.text}
              {canMarkClosed && i.gaps ? (
                <form action={markClosedAction} className="ml-2 inline">
                  <input
                    type="hidden"
                    name="locationId"
                    value={i.gaps.shopId}
                  />
                  <input
                    type="hidden"
                    name="ranges"
                    value={i.gaps.ranges
                      .map((r) => `${r.from}:${r.to}`)
                      .join(",")}
                  />
                  <input
                    type="hidden"
                    name="note"
                    value="Marked closed from the Incomplete badge"
                  />
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <button className="text-xs underline underline-offset-2 hover:no-underline">
                    Shop was closed these days
                  </button>
                </form>
              ) : null}
            </li>
          ))}
          {result.checks.map((i) => (
            <li key={i.text} className="font-medium">
              {i.text}
            </li>
          ))}
        </ul>
        {result.missing.some((i) => i.kind === "sales") ? (
          <p className="mt-2 text-xs">
            Days a shop is closed don&apos;t count as missing:{" "}
            <Link
              href="/settings/closed-days"
              className="underline underline-offset-2"
            >
              set closed days
            </Link>
            .
          </p>
        ) : null}
      </details>
    </>
  );
}
