import Link from "next/link";
import { Suspense } from "react";
import { BarList } from "@/components/charts";
import { inputClass } from "@/components/form";
import { PageHeader } from "@/components/page-header";
import { GroupTabs } from "@/components/group-tabs";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import {
  bankAccountKind,
  bankFeed,
  byCategory,
  feedSummary,
  filterFeed,
  naturalBalance,
  type BankAccountKind,
  type FeedLine,
} from "@/modules/finance/bank";
import { formatEntryNumber, parseEntryDate, toDateInput } from "@/modules/finance/journal";
import { loadScope, readPeriod } from "@/modules/finance/report-data";
import { quickPeriods } from "@/modules/finance/reports";
import { BankImport } from "../transactions/import/import-forms";
import { feedBalanceNote } from "@/modules/bookkeeping/bank-feed";

/** More lines than this in one view are cut off (with a note): pick fewer days or one account. */
const MAX_LINES = 1500;

const sourceLabels: Record<string, string> = {
  MANUAL: "Typed in",
  SEED: "Demo data",
  BANK_IMPORT: "Bank file",
  POS_IMPORT: "POS",
  ONLINE_PAYMENT: "Online payment",
  QUICKBOOKS_IMPORT: "QuickBooks",
};

export default function BankPage({ searchParams }: PageProps<"/bank">) {
  return (
    <>
      <PageHeader title="Bank" description="Your bank accounts and cards, and every dollar in and out." />
      <GroupTabs group="banking" active="bank" />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <BankView searchParams={searchParams} />
      </Suspense>
    </>
  );
}

type Params = { entity: string; account: string; from: string; to: string; q: string; dir: string; code: string };

async function BankView({ searchParams }: { searchParams: PageProps<"/bank">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scope = await loadScope(organization.id, one(params.entity));
  if (!scope) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;

  const quick = quickPeriods(new Date());
  const { from, to } = readPeriod(one(params.from), one(params.to), quick[1]);
  const search = one(params.q).slice(0, 100);
  const direction = one(params.dir) === "in" || one(params.dir) === "out" ? (one(params.dir) as "in" | "out") : "";
  const code = /^\d{4,6}$/.test(one(params.code)) ? one(params.code) : "";

  const all = await db.ledgerAccount.findMany({
    where: { entityId: { in: scope.entityIds }, type: { in: ["ASSET", "LIABILITY"] } },
    select: { id: true, code: true, name: true, type: true, archivedAt: true, entity: { select: { name: true } } },
    orderBy: [{ code: "asc" }, { name: "asc" }],
  });
  const accounts = all.flatMap((a) => {
    const kind = bankAccountKind(a);
    return kind ? [{ ...a, kind }] : [];
  });
  if (accounts.length === 0) {
    return (
      <p className="mt-6 text-sm text-muted">
        No bank accounts or cards yet. Add one on the{" "}
        <Link href="/accounts" className="text-accent hover:underline">
          Chart of accounts
        </Link>{" "}
        (code 1000–1099 for a bank account, 2100–2199 for a credit card).
      </p>
    );
  }

  const start = parseEntryDate(from)!;
  const end = new Date(parseEntryDate(to)!.getTime() + 86_400_000);
  const ids = accounts.map((a) => a.id);
  const [atEnd, beforeStart] = await Promise.all([
    db.journalLine.groupBy({
      by: ["accountId"],
      where: { accountId: { in: ids }, entry: { date: { lt: end } } },
      _sum: { debit: true, credit: true },
    }),
    db.journalLine.groupBy({
      by: ["accountId"],
      where: { accountId: { in: ids }, entry: { date: { lt: start } } },
      _sum: { debit: true, credit: true },
    }),
  ]);
  const sumOf = (list: typeof atEnd, id: string) => {
    const row = list.find((r) => r.accountId === id);
    return (row?._sum.debit ?? 0n) - (row?._sum.credit ?? 0n);
  };
  // Archived accounts show only while they still hold money.
  const cards = accounts
    .map((a) => ({
      ...a,
      balance: naturalBalance(a.kind, sumOf(atEnd, a.id)),
      opening: naturalBalance(a.kind, sumOf(beforeStart, a.id)),
    }))
    .filter((a) => !a.archivedAt || a.balance !== 0n);

  // The bank's own balance from the live feed (SimpleFIN), against the books on the same day.
  const feedAccounts = await db.bankFeedAccount.findMany({
    where: { ledgerAccountId: { in: cards.map((a) => a.id) }, balance: { not: null }, balanceDate: { not: null } },
    select: { ledgerAccountId: true, balance: true, balanceDate: true, pendingCount: true, pendingTotal: true },
  });
  const feedBooks = await Promise.all(
    feedAccounts.map(async (f) => {
      const sum = await db.journalLine.aggregate({
        where: { accountId: f.ledgerAccountId!, entry: { date: { lt: new Date(f.balanceDate!.getTime() + 86_400_000) } } },
        _sum: { debit: true, credit: true },
      });
      return (sum._sum.debit ?? 0n) - (sum._sum.credit ?? 0n);
    }),
  );
  const waitingRows = feedAccounts.length
    ? await db.importedLine.groupBy({
        by: ["accountId"],
        where: { accountId: { in: feedAccounts.map((f) => f.ledgerAccountId!) }, status: "PENDING" },
        _count: { _all: true },
      })
    : [];
  const bankNote = new Map(
    feedAccounts.map((f, i) => {
      const card = cards.find((a) => a.id === f.ledgerAccountId)!;
      return [
        card.id,
        feedBalanceNote({
          bank: f.balance!,
          bankDate: f.balanceDate!.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
          books: naturalBalance(card.kind, feedBooks[i]),
          isCard: card.kind === "card",
          waiting: waitingRows.find((w) => w.accountId === card.id)?._count._all ?? 0,
          fmt: (n: bigint) => formatMoney(money(n, scope.currency)),
          pending: { count: f.pendingCount, total: f.pendingTotal },
        }),
      ];
    }),
  );

  const selected = cards.find((a) => a.id === one(params.account)) ?? null;
  const shownIds = selected ? [selected.id] : cards.map((a) => a.id);

  const found = await db.journalLine.findMany({
    where: { accountId: { in: shownIds }, entry: { date: { gte: start, lt: end } } },
    orderBy: [{ entry: { date: "asc" } }, { entry: { number: "asc" } }, { position: "asc" }],
    take: MAX_LINES + 1,
    select: {
      id: true,
      accountId: true,
      debit: true,
      credit: true,
      location: { select: { name: true } },
      entry: {
        select: {
          id: true,
          number: true,
          date: true,
          memo: true,
          source: true,
          lines: {
            select: { id: true, accountId: true, debit: true, credit: true, account: { select: { code: true, name: true } } },
          },
        },
      },
    },
  });
  const cut = found.length > MAX_LINES;
  const lines: FeedLine[] = found.slice(0, MAX_LINES).map((l) => ({
    id: l.id,
    entryId: l.entry.id,
    number: l.entry.number,
    date: toDateInput(l.entry.date),
    memo: l.entry.memo,
    source: l.entry.source,
    accountId: l.accountId,
    debit: l.debit,
    credit: l.credit,
    location: l.location?.name ?? null,
    others: l.entry.lines
      .filter((o) => o.id !== l.id)
      .map((o) => ({ accountId: o.accountId, code: o.account.code, name: o.account.name, debit: o.debit, credit: o.credit })),
  }));
  const rows = bankFeed(lines, {
    bankAccountIds: new Set(accounts.map((a) => a.id)),
    single: selected && !cut ? { kind: selected.kind, opening: selected.opening } : undefined,
  });
  const summary = feedSummary(rows);
  const spent = byCategory(rows, "out");
  const received = byCategory(rows, "in");
  const shown = filterFeed(rows, { search, direction, code }).reverse(); // newest first

  const cur = scope.currency;
  const fmt = (n: bigint) => formatMoney(money(n, cur));
  const base: Params = { entity: scope.key, account: selected?.id ?? "", from, to, q: search, dir: direction, code };
  const href = (change: Partial<Params>) => {
    const p = new URLSearchParams(Object.entries({ ...base, ...change }).filter(([, v]) => v !== ""));
    return `/bank?${p}`;
  };
  const accountName = (a: (typeof cards)[number]) => (scope.entityIds.length > 1 ? `${a.name} (${a.entity.name})` : a.name);
  const kindLabel: Record<BankAccountKind, string> = { bank: "Bank & cash", card: "Credit card" };
  const filtered = Boolean(search || direction || code);
  const codeName = code ? [...spent, ...received, ...rows.flatMap((r) => r.parts)].find((p) => p.code === code)?.name : null;
  const canImport = hasRole(role, "MEMBER") && scope.key !== "all";
  // The import panel: the same upload → check → record steps as Transactions → Import.
  const importInto = canImport
    ? await db.entity.findFirst({
        where: { id: scope.key, organizationId: organization.id, archivedAt: null },
        select: {
          id: true,
          currency: true,
          accounts: { where: { archivedAt: null }, orderBy: { code: "asc" }, select: { id: true, code: true, name: true, type: true } },
          locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, code: true } },
        },
      })
    : null;
  const importOpen = one(params.import) === "1";

  return (
    <div className="mt-6 flex flex-col gap-5">
      {/* Accounts */}
      <section aria-label="Accounts" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <AccountCard
          href={href({ account: "" })}
          active={!selected}
          label="All accounts"
          sub={`${cards.length} ${cards.length === 1 ? "account" : "accounts"}`}
          value={null}
          note="Pick one to see its running balance"
        />
        {cards.map((a) => (
          <AccountCard
            key={a.id}
            href={href({ account: a.id })}
            active={selected?.id === a.id}
            label={accountName(a)}
            sub={`${a.code} · ${kindLabel[a.kind]}`}
            value={`${a.kind === "card" ? "Owed " : ""}${fmt(a.balance)}`}
            note={changeNote(a.balance - a.opening, a.kind, fmt)}
            bad={a.kind === "bank" && a.balance < 0n}
            bankNote={bankNote.get(a.id)}
          />
        ))}
      </section>

      {/* Filters */}
      <section className="rounded-[10px] border border-line bg-panel p-4">
        <form action="/bank" className="flex flex-wrap items-end gap-3">
          {scope.entities.length > 1 ? (
            <label className="text-sm">
              <span className="font-medium">Company</span>
              <select name="entity" defaultValue={scope.key} className={`${inputClass} w-48`}>
                <option value="all">All companies</option>
                {scope.entities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <input type="hidden" name="entity" value={scope.key} />
          )}
          <label className="text-sm">
            <span className="font-medium">Account</span>
            <select name="account" defaultValue={selected?.id ?? ""} className={`${inputClass} w-52`}>
              <option value="">All accounts</option>
              {cards.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {accountName(a)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="font-medium">From</span>
            <input type="date" name="from" defaultValue={from} required className={`${inputClass} w-40`} />
          </label>
          <label className="text-sm">
            <span className="font-medium">To</span>
            <input type="date" name="to" defaultValue={to} required className={`${inputClass} w-40`} />
          </label>
          <label className="text-sm">
            <span className="font-medium">Search</span>
            <input
              type="search"
              name="q"
              defaultValue={search}
              placeholder="Rent, Sysco, 2880…"
              className={`${inputClass} w-48`}
            />
          </label>
          <label className="text-sm">
            <span className="font-medium">Show</span>
            <select name="dir" defaultValue={direction} className={`${inputClass} w-36`}>
              <option value="">In and out</option>
              <option value="in">Money in</option>
              <option value="out">Money out</option>
            </select>
          </label>
          {code ? <input type="hidden" name="code" value={code} /> : null}
          <button type="submit" className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90">
            Show
          </button>
          {importInto ? (
            <Link
              href={`${href({})}&import=1#bank-import`}
              className="ml-auto rounded-md border border-line px-4 py-2 text-sm hover:bg-page"
            >
              Import a bank statement
            </Link>
          ) : null}
          {importInto ? (
            <Link
              href={`/bank/reconcile?entity=${importInto.id}`}
              className="rounded-md border border-line px-4 py-2 text-sm hover:bg-page"
            >
              Reconcile
            </Link>
          ) : null}
        </form>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {quick.map((p) => (
            <Link key={p.key} href={href({ from: p.from, to: p.to })} className="text-muted underline underline-offset-2 hover:text-ink">
              {p.label}
            </Link>
          ))}
        </p>
        {scope.problem ? <p className="mt-2 text-xs text-warn">{scope.problem}</p> : null}
      </section>

      {/* Import a bank statement */}
      {importInto ? (
        <details id="bank-import" open={importOpen} className="rounded-[10px] border border-line bg-panel">
          <summary className="cursor-pointer px-5 py-3 text-sm font-semibold text-ink">
            Import a bank statement <span className="font-normal text-muted">(CSV, OFX, QFX or QBO from your bank&apos;s website)</span>
          </summary>
          <div className="border-t border-line p-5">
            <BankImport
              entityId={importInto.id}
              currency={importInto.currency}
              accounts={importInto.accounts}
              locations={importInto.locations}
              startAccountId={selected?.id}
            />
            <p className="mt-3 text-xs text-muted">
              You check every line before anything is recorded, and importing the same file twice never records anything twice.
              POS sales files go in{" "}
              <Link href={`/transactions/import?entity=${importInto.id}&type=pos`} className="text-accent hover:underline">
                Transactions → Import
              </Link>
              .
            </p>
          </div>
        </details>
      ) : null}

      {/* Summary */}
      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Money in" value={fmt(summary.moneyIn)} href={href({ dir: "in", code: "", q: "" })} tone="good" />
        <Tile label="Money out" value={fmt(summary.moneyOut)} href={href({ dir: "out", code: "", q: "" })} />
        <Tile
          label="Moved between your accounts"
          value={netText(summary.transfersIn - summary.transfersOut, fmt)}
          note={`In ${fmt(summary.transfersIn)}, out ${fmt(summary.transfersOut)}. Not counted as money in or out.`}
        />
        <Tile
          label={selected?.kind === "card" ? "Change in what's owed" : "Net change"}
          value={netText(selected?.kind === "card" ? -summary.net : summary.net, fmt)}
          note={selected ? "Everything, transfers included" : "All accounts together, transfers included"}
          tone={selected?.kind === "card" ? undefined : summary.net < 0n ? "bad" : summary.net > 0n ? "good" : undefined}
        />
      </section>

      {spent.length > 0 || received.length > 0 ? (
        <section className="grid gap-3 lg:grid-cols-2">
          <CategoryCard
            title="Where the money went"
            parts={spent}
            fmt={fmt}
            href={(c) => href({ code: c, dir: "out", q: "" })}
          />
          <CategoryCard
            title="Where it came from"
            parts={received}
            fmt={fmt}
            href={(c) => href({ code: c, dir: "in", q: "" })}
          />
        </section>
      ) : null}

      {/* Feed */}
      <section className="overflow-x-auto rounded-[10px] border border-line bg-panel">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pt-3 pb-2">
          <h2 className="font-semibold text-ink">{selected ? accountName(selected) : "All accounts"}</h2>
          <span className="text-sm text-muted">
            {from} to {to} · {shown.length} {shown.length === 1 ? "line" : "lines"}
            {codeName ? ` · ${code} ${codeName}` : ""}
            {search ? ` · “${search}”` : ""}
          </span>
          {filtered ? (
            <Link href={href({ q: "", dir: "", code: "" })} className="text-sm text-accent hover:underline">
              Clear filters
            </Link>
          ) : null}
        </div>
        {cut ? (
          <p className="mx-4 mb-2 rounded-md bg-warn-soft px-3 py-2 text-sm">
            Showing the first {MAX_LINES} lines only, without running balances. Pick fewer days or one account.
          </p>
        ) : null}
        {shown.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted">
            {rows.length === 0 ? "Nothing recorded on these days." : "No lines match these filters."}
          </p>
        ) : (
          <table className="w-full text-sm tabular-nums">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Description</th>
                <th className="hidden py-2 pr-4 font-medium md:table-cell">Category</th>
                <th className="hidden py-2 pr-4 font-medium lg:table-cell">Shop</th>
                {selected ? null : <th className="hidden py-2 pr-4 font-medium lg:table-cell">Account</th>}
                <th className="py-2 pr-4 text-right font-medium">Amount</th>
                {selected && !cut ? <th className="py-2 pr-4 text-right font-medium">Balance</th> : null}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const account = cards.find((a) => a.id === r.accountId);
                return (
                  <tr key={r.id} className="border-t border-line">
                    <td className="px-4 py-1.5 whitespace-nowrap">{r.date}</td>
                    <td className="py-1.5 pr-4">
                      <Link href={`/transactions/${r.entryId}`} className="hover:underline">
                        {r.memo}
                      </Link>
                      <span className="block text-xs text-muted">
                        {formatEntryNumber(r.number)} · {sourceLabels[r.source] ?? r.source}
                        <span className="md:hidden"> · {r.category}</span>
                      </span>
                    </td>
                    <td className="hidden py-1.5 pr-4 text-xs md:table-cell">
                      {r.transfer ? <span className="rounded bg-page px-1.5 py-0.5 text-muted">Transfer</span> : null}{" "}
                      {r.parts.length === 1 && !r.transfer ? (
                        <Link href={href({ code: r.parts[0].code })} className="hover:underline" title="Show only this category">
                          {r.category}
                        </Link>
                      ) : (
                        r.category
                      )}
                    </td>
                    <td className="hidden py-1.5 pr-4 text-xs text-muted lg:table-cell">{r.location ?? "—"}</td>
                    {selected ? null : (
                      <td className="hidden py-1.5 pr-4 text-xs text-muted lg:table-cell">{account ? accountName(account) : ""}</td>
                    )}
                    <td className={`py-1.5 pr-4 text-right whitespace-nowrap ${r.amount > 0n ? "text-good" : ""}`}>
                      {r.amount > 0n ? "+" : "−"}
                      {fmt(r.amount < 0n ? -r.amount : r.amount)}
                    </td>
                    {selected && !cut ? (
                      <td className="py-1.5 pr-4 text-right whitespace-nowrap text-muted">
                        {r.balance === null ? "" : fmt(r.balance)}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <p className="text-xs text-muted">
        This page shows what is recorded in the books. Lines get here from bank files (CSV, QFX or OFX), POS imports
        and transactions typed in. A live bank connection is not set up.
      </p>
    </div>
  );
}

function netText(n: bigint, fmt: (n: bigint) => string): string {
  return n === 0n ? fmt(0n) : `${n > 0n ? "+" : "−"}${fmt(n < 0n ? -n : n)}`;
}

function changeNote(change: bigint, kind: BankAccountKind, fmt: (n: bigint) => string): string {
  if (change === 0n) return "No change on these days";
  const size = fmt(change < 0n ? -change : change);
  if (kind === "card") return change > 0n ? `Owed ${size} more than at the start` : `Owed ${size} less than at the start`;
  return change > 0n ? `Up ${size} on these days` : `Down ${size} on these days`;
}

function AccountCard({
  href,
  active,
  label,
  sub,
  value,
  note,
  bad,
  bankNote,
}: {
  href: string;
  active: boolean;
  label: string;
  sub: string;
  value: string | null;
  note: string;
  bad?: boolean;
  bankNote?: { text: string; tone: "good" | "warn" };
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`block rounded-[10px] border bg-panel p-4 hover:border-accent ${active ? "border-accent ring-1 ring-accent" : "border-line"}`}
    >
      <span className="block truncate text-sm font-medium text-ink">{label}</span>
      <span className="block text-xs text-muted">{sub}</span>
      {value ? <span className={`mt-2 block text-xl font-semibold tabular-nums ${bad ? "text-bad" : "text-ink"}`}>{value}</span> : null}
      <span className="mt-1 block text-xs text-muted">{note}</span>
      {bankNote ? (
        <span className={`mt-1 block text-xs ${bankNote.tone === "good" ? "text-good" : "text-warn"}`}>
          {bankNote.tone === "good" ? "✓ " : "! "}
          {bankNote.text}
        </span>
      ) : null}
    </Link>
  );
}

function Tile({
  label,
  value,
  href,
  note,
  tone,
}: {
  label: string;
  value: string;
  href?: string;
  note?: string;
  tone?: "good" | "bad";
}) {
  const body = (
    <>
      <span className="block text-xs text-muted">{label}</span>
      <span className={`mt-1 block text-lg font-semibold tabular-nums ${tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"}`}>
        {value}
      </span>
      {note ? <span className="block text-xs text-muted">{note}</span> : null}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-[10px] border border-line bg-panel p-4 hover:border-accent" title="Show these lines">
      {body}
    </Link>
  ) : (
    <div className="rounded-[10px] border border-line bg-panel p-4">{body}</div>
  );
}

function CategoryCard({
  title,
  parts,
  fmt,
  href,
}: {
  title: string;
  parts: { code: string; name: string; amount: bigint }[];
  fmt: (n: bigint) => string;
  href: (code: string) => string;
}) {
  return (
    <div className="rounded-[10px] border border-line bg-panel p-4">
      <h2 className="mb-3 font-semibold text-ink">{title}</h2>
      {parts.length === 0 ? (
        <p className="text-sm text-muted">Nothing on these days.</p>
      ) : (
        <BarList
          linkTitle="Show these lines"
          rows={parts.map((p) => ({
            key: p.code || "rest",
            label: p.name,
            value: Number(p.amount),
            display: fmt(p.amount),
            href: p.code ? href(p.code) : undefined,
          }))}
        />
      )}
    </div>
  );
}
