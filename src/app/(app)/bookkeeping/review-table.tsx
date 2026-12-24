"use client";

import { useState } from "react";

export type ReviewRow = {
  id: string;
  date: string;
  description: string;
  /** Formatted, with a minus for money out. */
  amount: string;
  out: boolean;
  /** The line's size in cents, for the split's running total. */
  cents: string;
  statement: string;
  accountId: string;
  locationId: string;
  vendor: string;
  memo: string;
  confidence: number;
  source: "payout" | "rule" | "transfer" | "ai" | "built_in" | "none";
  flags: { kind: string; note: string; href?: string }[];
  bulk: boolean;
  /** What a new rule would look for, from the vendor. */
  keyword: string;
};
type Option = { id: string; label: string };

const sourceText = { payout: "Square deposit", rule: "Your rule", transfer: "Transfer", ai: "AI", built_in: "Built-in guess", none: "No suggestion" } as const;
const flagText: Record<string, string> = { duplicate: "Duplicate?", in_books: "Already in the books?", transfer: "Transfer", personal: "Personal?" };
const select = "w-full rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900";
const button = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

function Confidence({ value, source }: { value: number; source: ReviewRow["source"] }) {
  const tone = value >= 85 ? "bg-good-soft text-good" : value >= 60 ? "bg-warn-soft text-warn" : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400";
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${tone}`} title={sourceText[source]}>
      {source === "none" ? "–" : `${value}%`}
      <span className="font-normal">{sourceText[source]}</span>
    </span>
  );
}

const toCents = (t: string) => {
  const m = /^\s*(\d+)(?:\.(\d{0,2}))?\s*$/.exec(t.replace(/,/g, ""));
  return m ? BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0") : null;
};
const showCents = (c: bigint) => `${c < 0n ? "-" : ""}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, "0")}`;

/** Rows of amount, account and shop that must add up to the line; read by readSplit on the server. */
function SplitRows({ row, accounts, shops }: { row: ReviewRow; accounts: Option[]; shops: Option[] }) {
  const [count, setCount] = useState(2);
  const [amounts, setAmounts] = useState<string[]>(["", "", "", "", "", ""]);
  const total = BigInt(row.cents);
  const typed = amounts.slice(0, count).reduce((s, a) => s + (toCents(a) ?? 0n), 0n);
  const left = total - typed;
  return (
    <div className="mt-2 flex flex-col gap-1 rounded-md border border-zinc-200 p-2 dark:border-zinc-700">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="grid grid-cols-[5rem_1fr_1fr] gap-1">
          <input
            name={`split_${row.id}_amount_${i}`}
            value={amounts[i]}
            onChange={(e) => setAmounts((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
            inputMode="decimal"
            placeholder={i === count - 1 && left > 0n ? showCents(left) : "0.00"}
            className={`${select} text-right tabular-nums`}
            aria-label={`Part ${i + 1} amount`}
          />
          <select name={`split_${row.id}_account_${i}`} defaultValue={i === 0 ? row.accountId : ""} className={select} aria-label={`Part ${i + 1} account`}>
            <option value="">Account…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <select name={`split_${row.id}_shop_${i}`} defaultValue={row.locationId} className={select} aria-label={`Part ${i + 1} shop`}>
            <option value="">Whole business</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {count < 6 && (
          <button type="button" onClick={() => setCount((c) => c + 1)} className="text-accent hover:underline">
            + Part
          </button>
        )}
        <span className={left === 0n ? "text-good" : "text-warn"}>
          {left === 0n ? "Adds up" : left > 0n ? `${showCents(left)} still to share out` : `${showCents(-left)} too much`}
        </span>
      </div>
    </div>
  );
}

function Row({ row, accounts, shops }: { row: ReviewRow; accounts: Option[]; shops: Option[] }) {
  const [split, setSplit] = useState(false);
  const [accountId, setAccountId] = useState(row.accountId);
  const [locationId, setLocationId] = useState(row.locationId);
  const [vendor, setVendor] = useState(row.vendor);
  const changed = !!accountId && (accountId !== row.accountId || locationId !== row.locationId);
  const offerRule = changed || (!!accountId && row.source === "none");
  return (
    <tr className="border-t border-zinc-100 align-top dark:border-zinc-800">
      <td className="px-2 py-2">
        <input type="hidden" name="shown" value={row.id} />
        <input type="checkbox" name="pick" value={row.id} aria-label={`Select ${row.description}`} />
      </td>
      <td className="px-2 py-2 whitespace-nowrap">{row.date}</td>
      <td className="px-2 py-2 min-w-48">
        <div className="break-words">{row.description}</div>
        <div className="text-xs text-zinc-500">{row.statement}</div>
        {row.flags.map((f) => (
          <div key={f.kind} className={`mt-1 text-xs ${f.kind === "transfer" ? "text-zinc-500" : "text-warn"}`}>
            <span className="font-medium">{flagText[f.kind] ?? f.kind}</span> {f.note}
            {f.href && (
              <>
                {" "}
                <a href={f.href} className="text-accent hover:underline">Open</a>
              </>
            )}
          </div>
        ))}
      </td>
      <td className="px-2 py-2 text-right whitespace-nowrap">
        <div className={`tabular-nums ${row.out ? "" : "text-good"}`}>{row.amount}</div>
        <div className="mt-1">
          <Confidence value={row.confidence} source={row.source} />
        </div>
      </td>
      <td className="px-2 py-2 min-w-48">
        <input name={`vendor_${row.id}`} value={vendor} onChange={(e) => setVendor(e.target.value)} className={select} aria-label="Vendor" placeholder="Vendor" />
        <input name={`memo_${row.id}`} defaultValue={row.memo} className={`${select} mt-1`} aria-label="Memo" placeholder="Memo" />
      </td>
      <td className="px-2 py-2 min-w-52">
        <select name={`account_${row.id}`} value={accountId} onChange={(e) => setAccountId(e.target.value)} className={select} aria-label="Account">
          <option value="">Choose…</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.label}</option>
          ))}
        </select>
        <select name={`shop_${row.id}`} value={locationId} onChange={(e) => setLocationId(e.target.value)} className={`${select} mt-1`} aria-label="Shop">
          <option value="">Whole business</option>
          {shops.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
        <label className="mt-1 flex items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400">
          <input type="checkbox" name={`split_${row.id}`} checked={split} onChange={(e) => setSplit(e.target.checked)} />
          Split across accounts or shops
        </label>
        {split && <SplitRows row={row} accounts={accounts} shops={shops} />}
        {offerRule && !split && (
          <label className="mt-1 flex flex-wrap items-center gap-1 text-xs text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" name={`rule_${row.id}`} defaultChecked={changed} />
            Save as a rule: contains
            <input name={`rulecontains_${row.id}`} defaultValue={row.keyword} className="w-28 rounded border border-zinc-300 px-1 py-0.5 dark:border-zinc-700 dark:bg-zinc-900" aria-label="Rule text" />
          </label>
        )}
      </td>
    </tr>
  );
}

export function ReviewTable({ rows, accounts, shops, hidden, action }: { rows: ReviewRow[]; accounts: Option[]; shops: Option[]; hidden: Record<string, string>; action: (form: FormData) => Promise<void> }) {
  const ready = rows.filter((r) => r.bulk).length;
  return (
    <form action={action} className="flex flex-col gap-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <button name="intent" value="selected" className={button}>Approve selected</button>
        <button name="intent" value="all" className="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-40" disabled={ready === 0}>
          Approve all ({ready})
        </button>
        <button name="intent" value="ignore" className={button}>Ignore selected</button>
        <span className="text-xs text-zinc-500">Approve all leaves out lines with no account and flagged duplicates, possible personal charges and lines already in the books.</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-zinc-500">
            <tr>
              <th className="px-2 py-2"><span className="sr-only">Select</span></th>
              <th className="px-2 py-2">Date</th>
              <th className="px-2 py-2">Description</th>
              <th className="px-2 py-2 text-right">Amount and confidence</th>
              <th className="px-2 py-2">Vendor and memo</th>
              <th className="px-2 py-2">Account and shop</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Row key={r.id} row={r} accounts={accounts} shops={shops} />
            ))}
          </tbody>
        </table>
      </div>
    </form>
  );
}
