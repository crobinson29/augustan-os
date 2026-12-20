"use client";

import Link from "next/link";
import { startTransition, useActionState, useRef, useState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import type { AccountType } from "@/generated/prisma/enums";
import { formatMoney, money } from "@/lib/money";
import { accountTypeLabels } from "@/modules/finance/accounts";
import { posFields } from "@/modules/finance/pos-import";
import {
  commitBankImport,
  commitPosImport,
  commitToastMonthImport,
  previewBankImport,
  previewPosImport,
  previewToastMonthImport,
  type ImportState,
} from "./actions";

type AccountOption = { id: string; code: string; name: string; type: AccountType };
type LocationOption = { id: string; name: string; code: string | null };
type Common = { entityId: string; currency: string; accounts: AccountOption[]; locations: LocationOption[] };

const buttonClass =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
const secondaryClass =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

/** Remounting with a new key clears both steps, for "start over" and after an import. */
export function BankImport(props: Common & { startAccountId?: string }) {
  const [round, setRound] = useState(0);
  return <BankImportSteps key={round} {...props} onRestart={() => setRound((n) => n + 1)} />;
}

export function PosImport(props: Common) {
  const [round, setRound] = useState(0);
  return <PosImportSteps key={round} {...props} onRestart={() => setRound((n) => n + 1)} />;
}

function BankImportSteps({
  entityId,
  currency,
  accounts,
  locations,
  startAccountId,
  onRestart,
}: Common & { startAccountId?: string; onRestart: () => void }) {
  const [preview, previewAction, previewing] = useActionState<ImportState, FormData>(previewBankImport, {});
  const [result, commitAction, committing] = useActionState<ImportState, FormData>(commitBankImport, {});
  const [bankAccountId, setBankAccountId] = useState(
    accounts.find((a) => a.id === startAccountId)?.id ?? accounts.find((a) => a.code === "1010")?.id ?? "",
  );
  const [locationId, setLocationId] = useState("");
  const fmt = (cents: string) => formatMoney(money(BigInt(cents), currency));

  if (result.done) return <Done message={result.done} entityId={entityId} onRestart={onRestart} />;

  const rows = preview.bankRows;
  return (
    <div className="flex flex-col gap-4">
      <form action={previewAction} className="grid gap-4 sm:grid-cols-3">
        <input type="hidden" name="entityId" value={entityId} />
        <Field label="Statement for" hint="The bank account or credit card this file came from.">
          <select
            name="bankAccountId"
            required
            value={bankAccountId}
            onChange={(e) => setBankAccountId(e.target.value)}
            disabled={Boolean(rows)}
            className={inputClass}
          >
            <option value="" disabled>
              Choose an account…
            </option>
            <AccountOptions accounts={accounts} types={["ASSET", "LIABILITY"]} />
          </select>
        </Field>
        <Field label="Location" hint="Optional: tag every line with one shop.">
          <select
            name="locationId"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            disabled={Boolean(rows)}
            className={inputClass}
          >
            <option value="">Whole company</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        {rows ? null : (
          <Field
            label="Bank file"
            hint="Download it from your bank's website: CSV, or the Quicken / QuickBooks file (.qfx, .ofx, .qbo). Stick to one kind per account."
          >
            <input name="file" type="file" accept=".csv,.txt,.ofx,.qfx,.qbo,text/csv" required className={`${inputClass} py-1.5`} />
          </Field>
        )}
        {rows ? null : (
          <div className="sm:col-span-3">
            <button type="submit" disabled={previewing} className={buttonClass}>
              {previewing ? "Reading…" : "Preview"}
            </button>
          </div>
        )}
        <div className="sm:col-span-3">
          <FormError message={preview.error} />
        </div>
      </form>
      <Problems problems={preview.problems} />

      {rows ? (
        <form action={commitAction} className="flex flex-col gap-3">
          <input type="hidden" name="entityId" value={entityId} />
          <input type="hidden" name="bankAccountId" value={bankAccountId} />
          <input type="hidden" name="locationId" value={locationId} />
          <input type="hidden" name="csv" value={preview.csv} />
          <input type="hidden" name="fileName" value={preview.fileName} />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            <strong>{preview.fileName}</strong>: {rows.length} lines. Check each category; Augustan guessed where it
            could. Lines left on “Leave out” are not recorded.
          </p>
          {preview.balanceCheck ? <BalanceCheck check={preview.balanceCheck} fmt={fmt} /> : null}
          <FormError message={result.error} />
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Description</th>
                  <th className="py-2 pr-3 text-right font-medium">Amount</th>
                  <th className="py-2 pr-3 font-medium">Category</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-zinc-100 dark:border-zinc-900">
                    <td className="px-3 py-1.5 whitespace-nowrap tabular-nums">{r.date}</td>
                    <td className="py-1.5 pr-3">
                      {r.description}
                      {r.possibleMatch ? (
                        <span className="mt-0.5 block text-xs text-warn">
                          Looks already recorded:{" "}
                          <Link href={`/transactions/${r.possibleMatch.entryId}`} target="_blank" className="underline">
                            {r.possibleMatch.label}
                          </Link>
                          . Left out so it isn&apos;t counted twice; pick a category only if it&apos;s a different payment.
                        </span>
                      ) : null}
                    </td>
                    <td
                      className={`py-1.5 pr-3 text-right whitespace-nowrap tabular-nums ${r.amount.startsWith("-") ? "" : "text-green-700 dark:text-green-400"}`}
                    >
                      {fmt(r.amount)}
                    </td>
                    <td className="py-1.5 pr-3">
                      {r.alreadyImported ? (
                        <span className="text-xs text-zinc-500">Already imported</span>
                      ) : (
                        <select
                          name={`account_${i}`}
                          defaultValue={r.suggestedAccountId}
                          aria-label={`Category for ${r.description}`}
                          className={`${inputClass} mt-0 min-w-52 py-1`}
                        >
                          <option value="">Leave out</option>
                          <AccountOptions
                            accounts={accounts.filter((a) => a.id !== bankAccountId)}
                            types={["EXPENSE", "INCOME", "ASSET", "LIABILITY", "EQUITY"]}
                          />
                        </select>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-3">
            <button type="submit" disabled={committing} className={buttonClass}>
              {committing ? "Importing…" : "Import"}
            </button>
            <button type="button" onClick={onRestart} className={secondaryClass}>
              Start over
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function PosImportSteps({ entityId, currency, locations, onRestart }: Common & { onRestart: () => void }) {
  const [preview, previewAction, previewing] = useActionState<ImportState, FormData>(previewPosImport, {});
  const [result, commitAction, committing] = useActionState<ImportState, FormData>(commitPosImport, {});
  const [locationId, setLocationId] = useState("");
  const fmt = (cents: string) => formatMoney(money(BigInt(cents), currency));

  if (result.done) return <Done message={result.done} entityId={entityId} onRestart={onRestart} />;

  const rows = preview.posDays;
  const read = Boolean(preview.posHeaders);
  const fresh = rows?.filter((r) => !r.alreadyImported) ?? [];
  const totalSales = fresh.reduce((t, r) => t + BigInt(r.sales), 0n);
  const showFees = rows?.some((r) => r.fees !== "0") ?? false;
  const showGiftSold = rows?.some((r) => r.giftCardSales !== "0") ?? false;
  const showOverShort = rows?.some((r) => r.overShort !== "0") ?? false;
  const mapping = preview.posMapping;
  const keep = (
    <>
      <input type="hidden" name="entityId" value={entityId} />
      <input type="hidden" name="locationId" value={locationId} />
      <input type="hidden" name="csv" value={preview.csv ?? ""} />
      <input type="hidden" name="fileName" value={preview.fileName ?? ""} />
    </>
  );
  return (
    <div className="flex flex-col gap-4">
      <form action={previewAction} className="grid gap-4 sm:grid-cols-3">
        <input type="hidden" name="entityId" value={entityId} />
        <Field label="Shop" hint="Used when the file has no shop (Location) column, or its names don't match.">
          <select
            name="locationId"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            disabled={read}
            className={inputClass}
          >
            <option value="">From the file</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        {read ? null : (
          <div className="sm:col-span-2">
            <Field
              label="Sales file (CSV)"
              hint="From any POS: Toast, Square (Transactions CSV), Clover or another. One row per day or one row per payment; Augustan adds them up per shop per day."
            >
              <input name="file" type="file" accept=".csv,.txt,text/csv" required className={`${inputClass} py-1.5`} />
            </Field>
          </div>
        )}
        {read ? null : (
          <div className="sm:col-span-3">
            <button type="submit" disabled={previewing} className={buttonClass}>
              {previewing ? "Reading…" : "Preview"}
            </button>
          </div>
        )}
        {read ? null : (
          <div className="sm:col-span-3">
            <FormError message={preview.error} />
          </div>
        )}
      </form>

      {read && mapping && preview.posHeaders ? (
        <details open={Boolean(preview.error)} className="rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800">
          <summary className="cursor-pointer font-medium">
            Columns{preview.posDetected ? `: looks like a ${preview.posDetected} file` : ""}. Check or change which column is
            which.
          </summary>
          <form action={previewAction} key={JSON.stringify(mapping)} className="mt-3 flex flex-col gap-3">
            {keep}
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {posFields.map((f) => (
                <label key={f.key} className="text-sm">
                  <span className="font-medium">
                    {f.label}
                    {"required" in f && f.required ? " *" : ""}
                  </span>
                  <select name={`map_${f.key}`} defaultValue={String(mapping[f.key])} className={inputClass}>
                    <option value="-1">Not in this file</option>
                    {preview.posHeaders!.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p className="text-xs text-zinc-500">
              * needed, plus card or cash payments. Refunds and card fees count as money out whether the file writes them
              with a minus or not.
            </p>
            <div>
              <button type="submit" disabled={previewing} className={secondaryClass}>
                {previewing ? "Reading…" : "Read again with these columns"}
              </button>
            </div>
          </form>
        </details>
      ) : null}
      {read ? <FormError message={preview.error} /> : null}
      <Problems problems={preview.problems} />

      {rows && rows.length > 0 && mapping ? (
        <form action={commitAction} className="flex flex-col gap-3">
          {keep}
          {posFields.map((f) => (
            <input key={f.key} type="hidden" name={`map_${f.key}`} value={String(mapping[f.key])} />
          ))}
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            <strong>{preview.fileName}</strong>: {rows.length} shop-days, {fresh.length} new, sales{" "}
            {fmt(totalSales.toString())}. Each shop&apos;s day becomes one entry: card and cash in, sales, sales tax and
            tips owed{showFees ? ", and the card fees the POS kept back" : ""}.
          </p>
          <FormError message={result.error} />
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="py-2 pr-3 font-medium">Shop</th>
                  <th className="py-2 pr-3 text-right font-medium">Sales</th>
                  <th className="py-2 pr-3 text-right font-medium">Tax</th>
                  <th className="py-2 pr-3 text-right font-medium">Tips</th>
                  {showGiftSold ? <th className="py-2 pr-3 text-right font-medium">Gift cards sold</th> : null}
                  <th className="py-2 pr-3 text-right font-medium">Card</th>
                  <th className="py-2 pr-3 text-right font-medium">Cash</th>
                  <th className="py-2 pr-3 text-right font-medium">Gift cards used</th>
                  {showFees ? <th className="py-2 pr-3 text-right font-medium">Card fees</th> : null}
                  {showOverShort ? <th className="py-2 pr-3 text-right font-medium">Over/short</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr
                    key={i}
                    className={`border-t border-zinc-100 dark:border-zinc-900 ${r.alreadyImported ? "text-zinc-400" : ""}`}
                  >
                    <td className="px-3 py-1.5 whitespace-nowrap">
                      {r.date}
                      {r.alreadyImported ? <span className="block text-xs">already imported</span> : null}
                      {r.rows > 1 ? <span className="block text-xs text-zinc-500">{r.rows} rows</span> : null}
                    </td>
                    <td className="py-1.5 pr-3 font-sans">{r.locationName}</td>
                    {[
                      r.sales,
                      r.tax,
                      r.tips,
                      ...(showGiftSold ? [r.giftCardSales] : []),
                      r.card,
                      r.cash,
                      r.giftRedeemed,
                      ...(showFees ? [r.fees] : []),
                      ...(showOverShort ? [r.overShort] : []),
                    ].map((v, j) => (
                      <td key={j} className="py-1.5 pr-3 text-right whitespace-nowrap">
                        {fmt(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex gap-3">
            <button type="submit" disabled={committing || fresh.length === 0} className={buttonClass}>
              {committing ? "Importing…" : `Import ${fresh.length} shop-${fresh.length === 1 ? "day" : "days"}`}
            </button>
            <button type="button" onClick={onRestart} className={secondaryClass}>
              Start over
            </button>
          </div>
        </form>
      ) : read ? (
        <div>
          <button type="button" onClick={onRestart} className={secondaryClass}>
            Start over
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ToastMonthImport(props: Common) {
  const [round, setRound] = useState(0);
  return <ToastMonthImportSteps key={round} {...props} onRestart={() => setRound((n) => n + 1)} />;
}

const monthStatusLabels = {
  new: null,
  imported: "already imported",
  overlap: "another summary already covers some of these days",
  daily: "daily sales already imported for some of these days",
} as const;

/**
 * One form for both steps, so Import sends the same files that were previewed and the
 * server reads them again. It submits by hand (not through the form's `action`), because
 * React empties a form's inputs, the chosen files included, after an action finishes.
 */
function ToastMonthImportSteps({ entityId, currency, locations, onRestart }: Common & { onRestart: () => void }) {
  const [preview, previewAction, previewing] = useActionState<ImportState, FormData>(previewToastMonthImport, {});
  const [result, commitAction, committing] = useActionState<ImportState, FormData>(commitToastMonthImport, {});
  const formRef = useRef<HTMLFormElement>(null);
  // Changing the files or the shop after a preview hides it until the next preview.
  const [previewed, setPreviewed] = useState(false);
  const fmt = (cents: string) => formatMoney(money(BigInt(cents), currency));

  if (result.done) return <Done message={result.done} entityId={entityId} onRestart={onRestart} />;

  const rows = previewed ? preview.monthRows : undefined;
  const fresh = rows?.filter((r) => r.status === "new") ?? [];
  const totalSales = fresh.reduce((t, r) => t + BigInt(r.netSales), 0n);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => previewAction(data));
    setPreviewed(true);
  }
  function importRows() {
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    startTransition(() => commitAction(data));
  }

  return (
    <form ref={formRef} onSubmit={submit} onChange={() => setPreviewed(false)} className="flex flex-col gap-4">
      <input type="hidden" name="entityId" value={entityId} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Shop" hint="Leave on “From each file” to use the shop named in each report.">
          <select name="locationId" defaultValue="" className={inputClass}>
            <option value="">From each file</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field
            label="Sales Summary files"
            hint="Reads Toast's Sales Summary (.xlsx) for a week or a whole month. In Toast: Reports → Sales summary, one shop and the dates (e.g. last Monday to Sunday; a week that runs into a new month goes in two files), then Export as Excel. Choose as many files as you like. Another POS's totals can go through POS Daily Summary."
          >
            <input
              name="files"
              type="file"
              multiple
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              required
              className={`${inputClass} py-1.5`}
            />
          </Field>
        </div>
      </div>
      <div>
        <button type="submit" disabled={previewing} className={rows ? secondaryClass : buttonClass}>
          {previewing ? "Reading…" : rows ? "Preview again" : "Preview"}
        </button>
      </div>
      {previewed ? <FormError message={preview.error} /> : null}
      {previewed ? <Problems problems={preview.problems} noun="file" /> : null}

      {rows && !previewing ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {rows.length} {rows.length === 1 ? "file" : "files"}, {fresh.length} new, net sales{" "}
            {fmt(totalSales.toString())}. Each file becomes one entry on the last day it covers: card and cash in,
            sales and discounts, sales tax, tips and gift cards. Nothing is recorded until you press Import.
          </p>
          <FormError message={result.error} />
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Dates</th>
                  <th className="py-2 pr-3 font-medium">Shop</th>
                  {["Gross sales", "Discounts", "Net sales", "Tax", "Tips", "Card", "Cash", "Gift cards used", "Gift cards sold", "Over/short"].map((h) => (
                    <th key={h} className="py-2 pr-3 text-right font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const note = monthStatusLabels[r.status];
                  return (
                    <tr
                      key={`${r.locationName}-${r.label}`}
                      className={`border-t border-zinc-100 dark:border-zinc-900 ${note ? "text-zinc-400" : ""}`}
                    >
                      <td className="px-3 py-1.5 whitespace-nowrap">
                        {r.label}
                        {note ? <span className="block text-xs">{note}</span> : null}
                      </td>
                      <td className="py-1.5 pr-3 font-sans" title={r.fileName}>
                        {r.locationName}
                      </td>
                      {[
                        r.grossSales,
                        r.discounts,
                        r.netSales,
                        r.tax,
                        r.tips,
                        (BigInt(r.card) + BigInt(r.otherPayments)).toString(),
                        r.cash,
                        r.giftCardsRedeemed,
                        r.giftCardsSold,
                        r.overShort,
                      ].map((v, j) => (
                        <td key={j} className="py-1.5 pr-3 text-right whitespace-nowrap">
                          {fmt(v)}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-zinc-500">
            Card includes Toast&apos;s “Other” payments such as Scan to Pay. Over/short is what customers paid beyond what
            they owed (Toast lists it as unpaid orders); it goes to account 6950 Cash over/short.
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={importRows}
              disabled={committing || fresh.length === 0}
              className={buttonClass}
            >
              {committing ? "Importing…" : `Import ${fresh.length} ${fresh.length === 1 ? "summary" : "summaries"}`}
            </button>
            <button type="button" onClick={onRestart} className={secondaryClass}>
              Start over
            </button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

function AccountOptions({ accounts, types }: { accounts: AccountOption[]; types: AccountType[] }) {
  return types.map((type) => {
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
  });
}

function Problems({ problems, noun = "row" }: { problems?: string[]; noun?: "row" | "file" }) {
  if (!problems || problems.length === 0) return null;
  return (
    <details className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <summary className="cursor-pointer">
        {problems.length} {problems.length === 1 ? `${noun} was` : `${noun}s were`} left out. Show why
      </summary>
      <ul className="mt-2 list-disc pl-5">
        {problems.slice(0, 50).map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
    </details>
  );
}

function Done({ message, entityId, onRestart }: { message: string; entityId: string; onRestart: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p role="status" className="text-sm text-green-700 dark:text-green-400">
        {message}
      </p>
      <div className="flex gap-3">
        <Link href={`/transactions?entity=${entityId}`} className={buttonClass}>
          See transactions
        </Link>
        <button type="button" onClick={onRestart} className={secondaryClass}>
          Import another file
        </button>
      </div>
    </div>
  );
}

/** The bank's balance from an OFX file next to what the books say for the same day. */
function BalanceCheck({
  check,
  fmt,
}: {
  check: NonNullable<ImportState["balanceCheck"]>;
  fmt: (cents: string) => string;
}) {
  const gap = BigInt(check.bank) - BigInt(check.books);
  return (
    <p
      className={`rounded-md border px-3 py-2 text-sm ${gap === 0n ? "border-good/40 bg-good-soft" : "border-warn/40 bg-warn-soft"}`}
    >
      The bank says the balance on {check.date} was <strong>{fmt(check.bank)}</strong>; the books say{" "}
      <strong>{fmt(check.books)}</strong> before this import.{" "}
      {gap === 0n
        ? "They match."
        : `A gap of ${fmt((gap < 0n ? -gap : gap).toString())}: importing the new lines below may close it.`}
    </p>
  );
}
