"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import type { AccountType } from "@/generated/prisma/enums";
import { formatMoney, money } from "@/lib/money";
import { accountTypeLabels } from "@/modules/finance/accounts";
import {
  commitQbChart,
  commitQbContacts,
  commitQbJournal,
  previewQbChart,
  previewQbContacts,
  previewQbJournal,
  type QbState,
} from "./quickbooks-actions";
import { commitQbOpen, previewQbOpen, type QbOpenState } from "./quickbooks-open-actions";

type AccountOption = {
  id: string;
  code: string;
  name: string;
  type: AccountType;
};
type LocationOption = { id: string; name: string; code: string | null };
type Props = {
  entityId: string;
  currency: string;
  accounts: AccountOption[];
  locations: LocationOption[];
  isAdmin: boolean;
};

const buttonClass =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
const secondaryClass =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";
const cardClass =
  "flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950";
const fileAccept =
  ".csv,.xlsx,.iif,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function QuickBooksImport(props: Props) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Moving from QuickBooks (Online or Desktop)? Bring things over in this
        order: the chart of accounts, then customers and vendors, then the
        transactions. Every file is an export from QuickBooks&apos; Reports, as
        CSV or Excel; QuickBooks Desktop IIF files (File → Utilities → Export →
        Lists to IIF Files, or transactions exported as IIF) work in steps 1 to
        3 too. Nothing is saved until you press the button under the
        preview, and importing a file again never records anything twice.
      </p>
      <Restartable
        render={(restart) => <ChartStep {...props} onRestart={restart} />}
      />
      <Restartable render={(restart) => <ContactsStep onRestart={restart} />} />
      <Restartable
        render={(restart) => <JournalStep {...props} onRestart={restart} />}
      />
      <Restartable
        render={(restart) => (
          <OpenItemsStep
            entityId={props.entityId}
            currency={props.currency}
            onRestart={restart}
          />
        )}
      />
      <p className="text-xs text-zinc-500">
        Only starting fresh from a date instead of bringing the history? Use{" "}
        <Link href="/accounts/opening-balances" className="underline">
          Opening balances → Fill from QuickBooks
        </Link>{" "}
        with a trial balance. Don&apos;t do both for the same dates. The
        transactions bring over what customers owe you and what you owe
        vendors as account balances; step 4 adds the open invoices and bills
        themselves, so you can collect and pay them here. A sample file to try is in{" "}
        <code>docs/samples/quickbooks-journal-sample.csv</code>.
      </p>
    </div>
  );
}

/** Remounting with a new key clears a step, for "start over" and after an import. */
function Restartable({
  render,
}: {
  render: (restart: () => void) => React.ReactNode;
}) {
  const [round, setRound] = useState(0);
  return <div key={round}>{render(() => setRound((n) => n + 1))}</div>;
}

/**
 * One form for both steps of a card. The preview sends the file; the server answers with the
 * file as text, kept in a hidden field, so the confirm step reads exactly the rows previewed.
 * It submits by hand, because React empties a form's inputs after an action finishes.
 */
type StepState = QbState & QbOpenState;

function useSteps(
  preview: (s: StepState, f: FormData) => Promise<StepState>,
  commit: (s: StepState, f: FormData) => Promise<StepState>,
) {
  const [shown, previewAction, previewing] = useActionState<StepState, FormData>(
    preview,
    {},
  );
  const [result, commitAction, committing] = useActionState<StepState, FormData>(
    commit,
    {},
  );
  const [previewed, setPreviewed] = useState(false);
  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    data.delete("csv");
    startTransition(() => previewAction(data));
    setPreviewed(true);
  }
  function runCommit(form: HTMLFormElement | null) {
    if (!form) return;
    const data = new FormData(form);
    startTransition(() => commitAction(data));
  }
  return {
    shown: previewed ? shown : ({} as StepState),
    result,
    previewing,
    committing,
    onSubmit,
    runCommit,
    setPreviewed,
  };
}

function Hidden({ state }: { state: { csv?: string; fileName?: string } }) {
  return state.csv ? (
    <>
      <input type="hidden" name="csv" value={state.csv} />
      <input type="hidden" name="fileName" value={state.fileName ?? ""} />
    </>
  ) : null;
}

// ─── 1. Chart of accounts ───────────────────────────────────────────────────

function ChartStep({
  entityId,
  isAdmin,
  onRestart,
}: Props & { onRestart: () => void }) {
  const s = useSteps(previewQbChart, commitQbChart);
  if (!isAdmin) {
    return (
      <section className={cardClass}>
        <h2 className="text-sm font-semibold">1. Chart of accounts</h2>
        <p className="text-sm text-zinc-600">
          Only admins and owners add accounts. Ask one to import your QuickBooks
          Account List.
        </p>
      </section>
    );
  }
  if (s.result.done)
    return (
      <Done
        title="1. Chart of accounts"
        message={s.result.done}
        href="/accounts"
        link="See the chart of accounts"
        onRestart={onRestart}
      />
    );
  const rows = s.shown.chart;
  const adding = rows?.filter((r) => r.create && !r.match).length ?? 0;
  return (
    <form
      onSubmit={s.onSubmit}
      onChange={() => s.setPreviewed(false)}
      className={cardClass}
    >
      <h2 className="text-sm font-semibold">1. Chart of accounts</h2>
      <input type="hidden" name="entityId" value={entityId} />
      <Hidden state={s.shown} />
      <Field
        label="Account List file"
        hint="In QuickBooks: Reports → Account List → Export (CSV or Excel). Accounts already here are matched by number, then by name; the rest are added."
      >
        <input
          name="file"
          type="file"
          accept={fileAccept}
          required
          className={`${inputClass} py-1.5`}
        />
      </Field>
      <div>
        <button
          type="submit"
          disabled={s.previewing}
          className={rows ? secondaryClass : buttonClass}
        >
          {s.previewing ? "Reading…" : rows ? "Preview again" : "Preview"}
        </button>
      </div>
      <FormError message={s.shown.error} />
      <Problems problems={s.shown.problems} />
      {rows && !s.previewing ? (
        <>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">QuickBooks account</th>
                  <th className="py-2 pr-3 font-medium">Type</th>
                  <th className="py-2 pr-3 font-medium">In Augustan</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.line}
                    className="border-t border-zinc-100 dark:border-zinc-900"
                  >
                    <td className="px-3 py-1.5">{r.name}</td>
                    <td className="py-1.5 pr-3 text-zinc-500">
                      {r.qbType} → {r.group}
                    </td>
                    <td className="py-1.5 pr-3">
                      {r.match ? (
                        <span className="text-zinc-500">
                          Already here: {r.match}
                        </span>
                      ) : r.create ? (
                        <strong>Add {r.create}</strong>
                      ) : (
                        "—"
                      )}
                      {r.warning ? (
                        <span className="block text-xs text-amber-700 dark:text-amber-400">
                          {r.warning}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FormError message={s.result.error} />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => s.runCommit(e.currentTarget.form)}
              disabled={s.committing || adding === 0}
              className={buttonClass}
            >
              {s.committing
                ? "Adding…"
                : adding === 0
                  ? "Nothing to add"
                  : `Add ${adding} ${adding === 1 ? "account" : "accounts"}`}
            </button>
            <button
              type="button"
              onClick={onRestart}
              className={secondaryClass}
            >
              Start over
            </button>
          </div>
        </>
      ) : null}
    </form>
  );
}

// ─── 2. Customers and vendors ───────────────────────────────────────────────

const contactActions = {
  new: "Add",
  update: "Fill in details",
  same: "Already here",
} as const;

function ContactsStep({ onRestart }: { onRestart: () => void }) {
  const s = useSteps(previewQbContacts, commitQbContacts);
  if (s.result.done)
    return (
      <Done
        title="2. Customers and vendors"
        message={s.result.done}
        href="/customers"
        link="See customers & vendors"
        onRestart={onRestart}
      />
    );
  const rows = s.shown.contacts;
  const changes = rows?.filter((r) => r.action !== "same").length ?? 0;
  return (
    <form
      onSubmit={s.onSubmit}
      onChange={() => s.setPreviewed(false)}
      className={cardClass}
    >
      <h2 className="text-sm font-semibold">2. Customers and vendors</h2>
      <Hidden state={s.shown} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="These are">
          <select name="kind" defaultValue="" className={inputClass}>
            <option value="">From the file</option>
            <option value="customer">Customers</option>
            <option value="vendor">Vendors</option>
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Contact List file"
            hint="In QuickBooks: Reports → Customer Contact List (or Vendor Contact List) → Export. Names already here get any missing email, phone or address."
          >
            <input
              name="file"
              type="file"
              accept={fileAccept}
              required
              className={`${inputClass} py-1.5`}
            />
          </Field>
        </div>
      </div>
      <div>
        <button
          type="submit"
          disabled={s.previewing}
          className={rows ? secondaryClass : buttonClass}
        >
          {s.previewing ? "Reading…" : rows ? "Preview again" : "Preview"}
        </button>
      </div>
      <FormError message={s.shown.error} />
      <Problems problems={s.shown.problems} />
      {rows && !s.previewing ? (
        <>
          <div className="max-h-96 overflow-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="py-2 pr-3 font-medium">Email</th>
                  <th className="py-2 pr-3 font-medium">Phone</th>
                  <th className="py-2 pr-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.name}
                    className={`border-t border-zinc-100 dark:border-zinc-900 ${r.action === "same" ? "text-zinc-400" : ""}`}
                  >
                    <td className="px-3 py-1.5">{r.name}</td>
                    <td className="py-1.5 pr-3">{r.email ?? ""}</td>
                    <td className="py-1.5 pr-3">{r.phone ?? ""}</td>
                    <td className="py-1.5 pr-3 text-xs">
                      {contactActions[r.action]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FormError message={s.result.error} />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => s.runCommit(e.currentTarget.form)}
              disabled={s.committing || changes === 0}
              className={buttonClass}
            >
              {s.committing
                ? "Saving…"
                : changes === 0
                  ? "Nothing to change"
                  : `Save ${changes} ${s.shown.contactKind === "vendor" ? "vendor" : "customer"}${changes === 1 ? "" : "s"}`}
            </button>
            <button
              type="button"
              onClick={onRestart}
              className={secondaryClass}
            >
              Start over
            </button>
          </div>
        </>
      ) : null}
    </form>
  );
}

// ─── 3. Transactions ────────────────────────────────────────────────────────

function JournalStep({
  entityId,
  currency,
  accounts,
  locations,
  onRestart,
}: Props & { onRestart: () => void }) {
  const s = useSteps(previewQbJournal, commitAllQb);
  const fmt = (cents: string) => formatMoney(money(BigInt(cents), currency));
  if (s.result.done) {
    return (
      <Done
        title="3. Transactions"
        message={s.result.done}
        href={`/transactions?entity=${entityId}`}
        link="See transactions"
        onRestart={onRestart}
      >
        <Problems problems={s.result.problems} />
      </Done>
    );
  }
  const j = s.shown.journal;
  const busy = s.committing;
  const toRecord = j ? j.transactions - j.already - j.closed : 0;
  return (
    <form
      onSubmit={s.onSubmit}
      onChange={(e) => {
        // Choosing accounts and shops on the preview keeps it; a new file clears it.
        if (e.target instanceof HTMLInputElement && e.target.name === "file")
          s.setPreviewed(false);
      }}
      className={cardClass}
    >
      <h2 className="text-sm font-semibold">3. Transactions</h2>
      <input type="hidden" name="entityId" value={entityId} />
      <Hidden state={s.shown} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Shop"
          hint="For lines without a QuickBooks class or location."
        >
          <select name="locationId" defaultValue="" className={inputClass}>
            <option value="">Whole company</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Journal report file"
            hint="In QuickBooks: Reports → Journal → choose the dates (e.g. this year so far; a few months at a time if it's big) → Export (CSV or Excel). Each QuickBooks transaction becomes one journal entry."
          >
            <input
              name="file"
              type="file"
              accept={fileAccept}
              required
              className={`${inputClass} py-1.5`}
            />
          </Field>
        </div>
      </div>
      <div>
        <button
          type="submit"
          disabled={s.previewing || busy}
          className={j ? secondaryClass : buttonClass}
        >
          {s.previewing ? "Reading…" : j ? "Preview again" : "Preview"}
        </button>
      </div>
      <FormError message={s.shown.error} />
      <Problems problems={s.shown.problems} />
      {j && !s.previewing ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {j.transactions} transactions from {j.first} to {j.last},{" "}
            {fmt(j.total)} in debits.
            {j.already ? ` ${j.already} are already in the books.` : ""}
            {j.closed
              ? ` ${j.closed} fall in closed books and will be left out.`
              : ""}
          </p>
          {j.overlap > 0 ? (
            <p className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
              The books already have {j.overlap}{" "}
              {j.overlap === 1 ? "entry" : "entries"} between {j.first} and{" "}
              {j.last} that didn&apos;t come from QuickBooks (POS or bank
              imports, typed in). Recording QuickBooks&apos; transactions for
              the same days may count sales or costs twice. Export only the days
              before you started using Augustan.
            </p>
          ) : null}
          {j.opening ? (
            <p className="rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
              There are opening balances dated {j.opening}, on or after the
              first transaction. Opening balances already include everything
              before them: import only transactions after {j.opening}, or change
              the opening balances.
            </p>
          ) : null}
          <h3 className="text-sm font-medium">Accounts</h3>
          <p className="text-xs text-zinc-500">
            Each QuickBooks account goes to the Augustan account chosen here
            (matched by number or name to start). Transactions using an account
            left on “Leave out” aren&apos;t recorded. Missing accounts? Import
            the Account List above, then press Preview again.
          </p>
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">QuickBooks account</th>
                  <th className="py-2 pr-3 font-medium">Lines</th>
                  <th className="py-2 pr-3 font-medium">Augustan account</th>
                </tr>
              </thead>
              <tbody>
                {j.accounts.map((a, i) => (
                  <tr
                    key={a.name}
                    className="border-t border-zinc-100 dark:border-zinc-900"
                  >
                    <td className="px-3 py-1.5">{a.name}</td>
                    <td className="py-1.5 pr-3 tabular-nums">{a.lines}</td>
                    <td className="py-1.5 pr-3">
                      <select
                        name={`acct_${i}`}
                        defaultValue={a.suggested}
                        aria-label={`Augustan account for ${a.name}`}
                        className={`${inputClass} ${a.suggested ? "" : "border-amber-500"}`}
                      >
                        <option value="">Leave out</option>
                        <AccountOptions accounts={accounts} />
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {j.shops.length > 0 ? (
            <>
              <h3 className="text-sm font-medium">Classes and locations</h3>
              <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
                <table className="w-full text-sm">
                  <tbody>
                    {j.shops.map((shop, i) => (
                      <tr
                        key={shop.name}
                        className="border-t border-zinc-100 first:border-t-0 dark:border-zinc-900"
                      >
                        <td className="px-3 py-1.5">{shop.name}</td>
                        <td className="py-1.5 pr-3">
                          <select
                            name={`shop_${i}`}
                            defaultValue={shop.suggested}
                            aria-label={`Shop for ${shop.name}`}
                            className={inputClass}
                          >
                            <option value="">The shop chosen above</option>
                            {locations.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
          <FormError message={s.result.error} />
          {busy ? (
            <p role="status" className="text-sm text-zinc-600">
              Recording… A big file takes a few minutes. Keep this page open.
            </p>
          ) : null}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => s.runCommit(e.currentTarget.form)}
              disabled={busy || toRecord <= 0}
              className={buttonClass}
            >
              {busy
                ? "Recording…"
                : toRecord <= 0
                  ? "Nothing new to record"
                  : `Record ${toRecord} ${toRecord === 1 ? "transaction" : "transactions"}`}
            </button>
            <button
              type="button"
              onClick={onRestart}
              disabled={busy}
              className={secondaryClass}
            >
              Start over
            </button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

/**
 * Records a whole Journal file: the server records what fits in one request and says how
 * many are left, so this keeps asking until none are.
 */
async function commitAllQb(prev: QbState, data: FormData): Promise<QbState> {
  let recorded = 0;
  const problems: string[] = [];
  for (let round = 0; round < 500; round++) {
    const batch = await commitQbJournal(prev, data);
    problems.push(...(batch.problems ?? []));
    const r = { ...batch, problems };
    if (!r.progress) {
      return recorded > 0 && r.done
        ? {
            ...r,
            done: r.done.replace(
              /^Recorded (\d+)/,
              (_, n) => `Recorded ${Number(n) + recorded}`,
            ),
          }
        : r;
    }
    if (r.progress.imported === 0)
      return {
        ...r,
        progress: undefined,
        error: "Recording stopped. Press Record again to carry on.",
      };
    recorded += r.progress.imported;
  }
  return { error: "Recording stopped. Press Record again to carry on." };
}

function AccountOptions({ accounts }: { accounts: AccountOption[] }) {
  return (["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"] as const).map(
    (type) => {
      const options = accounts.filter((a) => a.type === type);
      if (options.length === 0) return null;
      return (
        <optgroup key={type} label={accountTypeLabels[type]}>
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} {a.name}
            </option>
          ))}
        </optgroup>
      );
    },
  );
}

// ─── 4. Open invoices and unpaid bills ──────────────────────────────────────

function OpenItemsStep({
  entityId,
  currency,
  onRestart,
}: {
  entityId: string;
  currency: string;
  onRestart: () => void;
}) {
  const s = useSteps(previewQbOpen, commitQbOpen);
  const fmt = (c: string) => formatMoney(money(BigInt(c), currency));
  if (s.result.done)
    return (
      <Done
        title="4. Open invoices and unpaid bills"
        message={s.result.done}
        href={s.shown.kind === "bill" ? "/bills" : "/invoices"}
        link={s.shown.kind === "bill" ? "See bills" : "See invoices"}
        onRestart={onRestart}
      />
    );
  const rows = s.shown.rows;
  const adding = rows?.filter((r) => r.action === "new") ?? [];
  const noun = s.shown.kind === "bill" ? "bill" : "invoice";
  const differs =
    s.shown.booksBalance != null &&
    s.shown.fileTotal != null &&
    s.shown.booksBalance !== s.shown.fileTotal;
  return (
    <form
      onSubmit={s.onSubmit}
      onChange={() => s.setPreviewed(false)}
      className={cardClass}
    >
      <h2 className="text-sm font-semibold">
        4. Open invoices and unpaid bills
      </h2>
      <input type="hidden" name="entityId" value={entityId} />
      <Hidden state={s.shown} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="These are">
          <select name="kind" defaultValue="" className={inputClass}>
            <option value="">From the file</option>
            <option value="invoice">Open invoices (customers owe you)</option>
            <option value="bill">Unpaid bills (you owe vendors)</option>
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Open Invoices or Unpaid Bills report"
            hint="In QuickBooks: Reports → Open Invoices (or Unpaid Bills, or A/R / A/P Aging Detail) → Export. Each becomes an invoice or bill here with what is still owed. Nothing is posted: the transactions (step 3) or opening balances already put these amounts in the books."
          >
            <input
              name="file"
              type="file"
              accept={fileAccept}
              required
              className={`${inputClass} py-1.5`}
            />
          </Field>
        </div>
      </div>
      <div>
        <button
          type="submit"
          disabled={s.previewing}
          className={rows ? secondaryClass : buttonClass}
        >
          {s.previewing ? "Reading…" : rows ? "Preview again" : "Preview"}
        </button>
      </div>
      <FormError message={s.shown.error} />
      <Problems problems={s.shown.problems} />
      {rows && !s.previewing ? (
        <>
          <p className="text-sm">
            Still owed in the file: <strong>{fmt(s.shown.fileTotal ?? "0")}</strong>
            {s.shown.booksBalance != null ? (
              <>
                {" "}· account {s.shown.controlCode} in the books today:{" "}
                <strong>{fmt(s.shown.booksBalance)}</strong>
              </>
            ) : null}
          </p>
          {differs ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              These don&apos;t match. That&apos;s fine if the report is as of a
              different date, or some items are already here; otherwise import
              the transactions (or opening balances) first, so the books hold
              these amounts.
            </p>
          ) : null}
          <div className="max-h-96 overflow-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="py-2 pr-3 font-medium">Number</th>
                  <th className="py-2 pr-3 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Due</th>
                  <th className="py-2 pr-3 text-right font-medium">Still owed</th>
                  <th className="py-2 pr-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr
                    key={i}
                    className={`border-t border-zinc-100 dark:border-zinc-900 ${r.action === "already" ? "text-zinc-400" : ""}`}
                  >
                    <td className="px-3 py-1.5">
                      {r.name}
                      {r.newContact && r.action === "new" ? (
                        <span className="text-xs text-zinc-500"> (new)</span>
                      ) : null}
                    </td>
                    <td className="py-1.5 pr-3">{r.number}</td>
                    <td className="py-1.5 pr-3">{r.date}</td>
                    <td className="py-1.5 pr-3">{r.dueDate}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">
                      {fmt(r.open)}
                    </td>
                    <td className="py-1.5 pr-3 text-xs">
                      {r.action === "already" ? "Already here" : "Add"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <FormError message={s.result.error} />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={(e) => s.runCommit(e.currentTarget.form)}
              disabled={s.committing || adding.length === 0}
              className={buttonClass}
            >
              {s.committing
                ? "Saving…"
                : adding.length === 0
                  ? "Nothing new"
                  : `Bring in ${adding.length} ${noun}${adding.length === 1 ? "" : "s"}`}
            </button>
            <button
              type="button"
              onClick={onRestart}
              className={secondaryClass}
            >
              Start over
            </button>
          </div>
        </>
      ) : null}
    </form>
  );
}

function Problems({ problems }: { problems?: string[] }) {
  if (!problems || problems.length === 0) return null;
  return (
    <details className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <summary className="cursor-pointer">
        {problems.length} {problems.length === 1 ? "row was" : "rows were"} left
        out or refused. Show why
      </summary>
      <ul className="mt-2 list-disc pl-5">
        {problems.slice(0, 50).map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
    </details>
  );
}

function Done({
  title,
  message,
  href,
  link,
  onRestart,
  children,
}: {
  title: string;
  message: string;
  href: string;
  link: string;
  onRestart: () => void;
  children?: React.ReactNode;
}) {
  return (
    <section className={cardClass}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <p role="status" className="text-sm text-green-700 dark:text-green-400">
        {message}
      </p>
      {children}
      <div className="flex gap-3">
        <Link href={href} className={buttonClass}>
          {link}
        </Link>
        <button type="button" onClick={onRestart} className={secondaryClass}>
          Import another file
        </button>
      </div>
    </section>
  );
}
