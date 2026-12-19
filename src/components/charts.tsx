// Small charts drawn on the server as SVG (no chart library). Colors come from the
// validated default palette (dataviz skill): series 1 blue, series 2 orange, with dark
// steps chosen for the dark surface. Hovering a bar shows its exact value.
import Link from "next/link";

const chartStyles = `
.augustan-chart { --series-1:#257de0; --series-2:#f47230; --grid:var(--line); --axis:var(--muted); --text:var(--ink); --surface:var(--panel); }
@media (prefers-color-scheme: dark) {
  .augustan-chart { --series-1:#338ced; --series-2:#e76624; }
}
.augustan-chart .bar { transition: opacity .1s; }
.augustan-chart g.hit:hover .bar { opacity: .8; }
.augustan-chart g.hit:hover .tip { visibility: visible; }
.augustan-chart .tip { visibility: hidden; pointer-events: none; }
`;

export function ChartStyles() {
  return <style>{chartStyles}</style>;
}

/** Rounds a maximum up to a tidy number for the axis (e.g. 37,412 → 40,000). */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  return (steps.find((s) => s * power >= value) ?? 10) * power;
}

/** A bar with 4px rounded corners on the end away from the baseline only. */
function barPath(x: number, y: number, w: number, h: number, r = 4): string {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

export type GroupedBarDatum = { label: string; href?: string; values: [number, number] };

/**
 * Two series side by side per group (e.g. sales vs costs per month), one shared axis.
 * Values are in whole currency units.
 */
export function GroupedBarChart({
  data,
  seriesNames,
  format,
  title,
}: {
  data: GroupedBarDatum[];
  seriesNames: [string, string];
  format: (n: number) => string;
  title: string;
}) {
  const width = 640;
  const height = 240;
  const pad = { top: 12, right: 8, bottom: 28, left: 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(0, ...data.flatMap((d) => d.values)));
  const y = (v: number) => pad.top + plotH - (Math.max(0, v) / max) * plotH;
  const groupW = plotW / Math.max(1, data.length);
  const barW = Math.min(36, (groupW - 24) / 2);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);

  return (
    <figure className="augustan-chart">
      <ChartStyles />
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-zinc-600 dark:text-zinc-400" aria-hidden>
        {seriesNames.map((name, i) => (
          <span key={name} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: `var(--series-${i + 1})` }} />
            {name}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--axis)">
              {format(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = pad.left + groupW * i + groupW / 2;
          const bars = d.values.map((v, s) => {
            // 2px gap between the two bars of a group.
            const x = s === 0 ? cx - barW - 1 : cx + 1;
            return { x, v, s };
          });
          const tipY = Math.max(pad.top, y(Math.max(...d.values)) - 40);
          const content = (
            <g className="hit">
              {/* Bigger invisible target than the bars, so hovering is easy. */}
              <rect x={cx - groupW / 2} y={pad.top} width={groupW} height={plotH} fill="transparent" />
              {bars.map(({ x, v, s }) => (
                <path key={s} className="bar" d={barPath(x, y(v), barW, pad.top + plotH - y(v))} fill={`var(--series-${s + 1})`} />
              ))}
              <text x={cx} y={height - 8} textAnchor="middle" fontSize={11} fill="var(--axis)">
                {d.label}
              </text>
              <g className="tip">
                <rect
                  x={Math.min(Math.max(cx - 80, pad.left), width - pad.right - 160)}
                  y={tipY}
                  width={160}
                  height={36}
                  rx={4}
                  fill="var(--surface)"
                  stroke="var(--grid)"
                />
                {d.values.map((v, s) => (
                  <text
                    key={s}
                    x={Math.min(Math.max(cx - 80, pad.left), width - pad.right - 160) + 8}
                    y={tipY + 15 + s * 14}
                    fontSize={11}
                    fill="var(--text)"
                  >
                    {seriesNames[s]}: {format(v)}
                  </text>
                ))}
              </g>
            </g>
          );
          return d.href ? (
            <a key={d.label} href={d.href} aria-label={`${d.label}: ${seriesNames[0]} ${format(d.values[0])}, ${seriesNames[1]} ${format(d.values[1])}`}>
              {content}
            </a>
          ) : (
            <g key={d.label}>{content}</g>
          );
        })}
        <line x1={pad.left} x2={width - pad.right} y1={pad.top + plotH} y2={pad.top + plotH} stroke="var(--axis)" strokeWidth={1} />
      </svg>
      <details className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
        <summary className="cursor-pointer">Show as a table</summary>
        <table className="mt-2 tabular-nums">
          <thead>
            <tr>
              <th className="pr-4 text-left font-medium">{" "}</th>
              {seriesNames.map((n) => (
                <th key={n} className="pr-4 text-right font-medium">
                  {n}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.label}>
                <td className="pr-4">{d.label}</td>
                {d.values.map((v, s) => (
                  <td key={s} className="pr-4 text-right">
                    {format(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

export type YearCompareDatum = {
  /** This year's month, e.g. "Jul 26", and the same month last year, e.g. "Jul 25". */
  label: string;
  lastLabel: string;
  /** Null where there is nothing to show (before the books start). */
  thisYear: number | null;
  lastYear: number | null;
};

/**
 * This year against last year, month by month: two lines on one axis (series 1 solid for
 * this year, series 2 dashed for last year). Small enough for a dashboard tile. Hovering a
 * month shows both values; losses go below the zero line; a table view is underneath.
 */
export function YearCompareChart({
  data,
  format,
  title,
  axisFormat = format,
}: {
  data: YearCompareDatum[];
  format: (n: number) => string;
  title: string;
  /** Shorter numbers for the axis, e.g. "$40k". */
  axisFormat?: (n: number) => string;
}) {
  const names = ["This year", "Last year"] as const;
  const width = 260;
  const height = 140;
  const pad = { top: 10, right: 14, bottom: 22, left: 42 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const values = data.flatMap((d) => [d.thisYear, d.lastYear]).filter((v): v is number => v !== null);
  const hi = niceMax(Math.max(0, ...values));
  const lowest = Math.min(0, ...values);
  const lo = lowest < 0 ? -niceMax(-lowest) : 0;
  const y = (v: number) => pad.top + ((hi - v) / (hi - lo)) * plotH;
  const slot = plotW / Math.max(1, data.length);
  const x = (i: number) => pad.left + slot * i + slot / 2;
  const ticks = lo < 0 ? [lo, 0, hi] : [0, hi / 2, hi];

  /** Line pieces between the gaps (nulls); a lone point becomes a dot. */
  const pieces = (pick: (d: YearCompareDatum) => number | null) => {
    const out: { i: number; v: number }[][] = [[]];
    data.forEach((d, i) => {
      const v = pick(d);
      if (v === null) out.push([]);
      else out.at(-1)!.push({ i, v });
    });
    return out.filter((p) => p.length > 0);
  };
  const series = [
    { name: names[0], pick: (d: YearCompareDatum) => d.thisYear, color: "var(--series-1)", dash: undefined },
    { name: names[1], pick: (d: YearCompareDatum) => d.lastYear, color: "var(--series-2)", dash: "5 3" },
  ];
  // Month names under every third month, always including the last one.
  const labelled = (i: number) => (data.length - 1 - i) % 3 === 0;
  const tipW = 140;

  return (
    <figure className="augustan-chart">
      <ChartStyles />
      <div className="mb-1 flex flex-wrap gap-3 text-xs text-muted" aria-hidden>
        {series.map((s) => (
          <span key={s.name} className="flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden>
              <line x1="1" x2="17" y1="3" y2="3" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash} strokeLinecap="round" />
            </svg>
            {s.name}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(t)}
              y2={y(t)}
              stroke={t === 0 ? "var(--axis)" : "var(--grid)"}
              strokeWidth={1}
            />
            <text x={pad.left - 6} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--axis)">
              {axisFormat(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          labelled(i) ? (
            <text key={d.label} x={x(i)} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--axis)">
              {d.label}
            </text>
          ) : null,
        )}
        {series.map((s) =>
          pieces(s.pick).map((p) =>
            p.length === 1 ? (
              <circle key={`${s.name}-${p[0].i}`} cx={x(p[0].i)} cy={y(p[0].v)} r={2.5} fill={s.color} />
            ) : (
              <polyline
                key={`${s.name}-${p[0].i}`}
                points={p.map((pt) => `${x(pt.i)},${y(pt.v)}`).join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeDasharray={s.dash}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ),
          ),
        )}
        {data.map((d, i) => {
          const tipX = Math.min(Math.max(x(i) - tipW / 2, pad.left), width - pad.right - tipW);
          return (
            <g key={d.label} className="hit">
              {/* The whole month's column is the hover target, not just the line. */}
              <rect x={x(i) - slot / 2} y={pad.top} width={slot} height={plotH} fill="transparent" />
              <g className="tip">
                <line x1={x(i)} x2={x(i)} y1={pad.top} y2={pad.top + plotH} stroke="var(--axis)" strokeWidth={1} />
                {series.map((s) => {
                  const v = s.pick(d);
                  return v === null ? null : (
                    <circle key={s.name} cx={x(i)} cy={y(v)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                  );
                })}
                <rect x={tipX} y={pad.top} width={tipW} height={36} rx={4} fill="var(--surface)" stroke="var(--grid)" />
                <text x={tipX + 8} y={pad.top + 15} fontSize={11} fill="var(--text)">
                  {d.label}: {d.thisYear === null ? "–" : format(d.thisYear)}
                </text>
                <text x={tipX + 8} y={pad.top + 29} fontSize={11} fill="var(--text)">
                  {d.lastLabel}: {d.lastYear === null ? "–" : format(d.lastYear)}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      <details className="mt-1 text-xs text-muted">
        <summary className="cursor-pointer">Show as a table</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead>
            <tr>
              <th className="text-left font-medium">Month</th>
              <th className="text-right font-medium">{names[0]}</th>
              <th className="text-right font-medium">{names[1]}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.label}>
                <td>{d.label.split(" ")[0]}</td>
                <td className="text-right">{d.thisYear === null ? "–" : format(d.thisYear)}</td>
                <td className="text-right">{d.lastYear === null ? "–" : format(d.lastYear)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/**
 * One bar per row (e.g. profit per shop), a name and a figure on each row, bars aligned.
 * Negative values (losses) are drawn left of the zero line.
 */
export function BarList({
  rows,
  linkTitle = "Open the profit & loss",
}: {
  rows: { key: string; label: string; value: number; display: string; href?: string; note?: string }[];
  linkTitle?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  const hasNegative = rows.some((r) => r.value < 0);
  return (
    <ul className="augustan-chart flex flex-col gap-2">
      <ChartStyles />
      {rows.map((r) => {
        const share = (Math.abs(r.value) / max) * (hasNegative ? 50 : 100);
        const bar = (
          <div className="grid grid-cols-[8rem_1fr_6.5rem] items-center gap-3 text-sm">
            <span className="truncate">{r.label}</span>
            <span className="relative h-3 rounded-sm bg-zinc-100 dark:bg-zinc-900">
              {hasNegative ? <span className="absolute inset-y-0 left-1/2 w-px bg-zinc-400" /> : null}
              <span
                className="absolute inset-y-0"
                style={{
                  background: "var(--series-1)",
                  width: `${share}%`,
                  left: hasNegative ? (r.value < 0 ? `${50 - share}%` : "50%") : 0,
                  borderRadius: r.value < 0 ? "4px 0 0 4px" : "0 4px 4px 0",
                }}
              />
            </span>
            <span className={`text-right tabular-nums ${r.value < 0 ? "text-red-700 dark:text-red-400" : ""}`}>
              {r.display}
              {r.note ? <span className="block text-xs text-zinc-500">{r.note}</span> : null}
            </span>
          </div>
        );
        return (
          <li key={r.key}>
            {r.href ? (
              <Link href={r.href} className="block rounded-md hover:bg-zinc-50 dark:hover:bg-zinc-900" title={linkTitle}>
                {bar}
              </Link>
            ) : (
              bar
            )}
          </li>
        );
      })}
    </ul>
  );
}
