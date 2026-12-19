// Small charts drawn on the server as SVG (no chart library). Colors come from the
// validated default palette (dataviz skill): series 1 blue, series 2 orange, with dark
// steps chosen for the dark surface. Hovering a bar shows its exact value.
import Link from "next/link";

const chartStyles = `
.augustan-chart { --series-1:#257de0; --series-2:#f47230; --grid:#e4e4e7; --axis:#71717a; --text:#18181b; --surface:#ffffff; }
@media (prefers-color-scheme: dark) {
  .augustan-chart { --series-1:#338ced; --series-2:#e76624; --grid:#27272a; --axis:#a1a1aa; --text:#f4f4f5; --surface:#09090b; }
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

/**
 * One bar per row (e.g. profit per shop), a name and a figure on each row, bars aligned.
 * Negative values (losses) are drawn left of the zero line.
 */
export function BarList({
  rows,
}: {
  rows: { key: string; label: string; value: number; display: string; href?: string; note?: string }[];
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
              <Link href={r.href} className="block rounded-md hover:bg-zinc-50 dark:hover:bg-zinc-900" title="Open the profit & loss">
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
