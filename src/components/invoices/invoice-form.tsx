"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { saveInvoice, type InvoiceFormState, type InvoiceFormText, type LineText } from "@/app/(app)/invoices/actions";
import { FormError, inputClass } from "@/components/form";
import type { InvoiceKind } from "@/generated/prisma/enums";
import { formatMoney, money } from "@/lib/money";
import { dueDateFor, kindWords, lineAmount, parsePrice, parseQuantity } from "@/modules/operations/invoices";

export type FormEntity = {
  id: string;
  name: string;
  currency: string;
  locations: { id: string; name: string }[];
  accounts: { id: string; code: string; name: string; group: string }[];
};
export type FormContact = { id: string; name: string; paymentTermsDays: number; defaultAccountCode?: string | null };

const blankLine = (): LineText => ({ description: "", quantity: "1", price: "", accountId: "" });

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? date : dueDateFor(d, days).toISOString().slice(0, 10);
}

export function InvoiceForm({
  kind,
  entities,
  contacts,
  initial,
  invoiceId,
}: {
  kind: InvoiceKind;
  entities: FormEntity[];
  contacts: FormContact[];
  initial: InvoiceFormText;
  invoiceId?: string;
}) {
  const words = kindWords[kind];
  const [state, action, pending] = useActionState<InvoiceFormState, FormData>(saveInvoice, {});
  const start = state.values ?? initial;
  const [entityId, setEntityId] = useState(start.entityId);
  const [contactId, setContactId] = useState(start.contactId);
  const [issueDate, setIssueDate] = useState(start.issueDate);
  const [dueDate, setDueDate] = useState(start.dueDate);
  // The due date follows the date and the contact's terms until someone changes it by hand.
  const [dueTouched, setDueTouched] = useState(Boolean(invoiceId));
  const [lines, setLines] = useState<LineText[]>(start.lines.length > 0 ? start.lines : [blankLine()]);

  const entity = entities.find((e) => e.id === entityId) ?? entities[0];
  const terms = (id: string) => contacts.find((c) => c.id === id)?.paymentTermsDays ?? 30;
  const suggestDue = (date: string, id: string) => {
    if (!dueTouched) setDueDate(addDays(date, terms(id)));
  };
  const setLine = (i: number, change: Partial<LineText>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...change } : l)));

  const amountOf = (l: LineText): bigint | null => {
    const q = parseQuantity(l.quantity || "1");
    const p = parsePrice(l.price, entity.currency);
    return q === null || p === null ? null : lineAmount(q, p);
  };
  const total = lines.reduce((t, l) => t + (amountOf(l) ?? 0n), 0n);
  const fmt = (n: bigint) => formatMoney(money(n, entity.currency));
  const groups = [...new Set(entity.accounts.map((a) => a.group))];

  if (contacts.length === 0) {
    return (
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        First add a {words.contact.toLowerCase()} in{" "}
        <Link href="/customers" className="underline">
          Customers &amp; vendors
        </Link>
        .
      </p>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="kind" value={kind} />
      {invoiceId ? <input type="hidden" name="invoiceId" value={invoiceId} /> : null}
      <input type="hidden" name="lineCount" value={lines.length} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm lg:col-span-2">
          <span className="font-medium">{words.contact}</span>
          <select
            name="contactId"
            required
            value={contactId}
            onChange={(e) => {
              setContactId(e.target.value);
              suggestDue(issueDate, e.target.value);
              // A vendor's default account fills lines that have none yet.
              const code = contacts.find((c) => c.id === e.target.value)?.defaultAccountCode;
              const account = code ? entity.accounts.find((a) => a.code === code) : undefined;
              if (account) setLines((ls) => ls.map((l) => (l.accountId ? l : { ...l, accountId: account.id })));
            }}
            className={inputClass}
          >
            <option value="">Choose…</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {entities.length > 1 ? (
          <label className="text-sm lg:col-span-2">
            <span className="font-medium">Company</span>
            <select name="entityId" value={entityId} onChange={(e) => setEntityId(e.target.value)} className={inputClass}>
              {entities.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name="entityId" value={entity.id} />
        )}
        <label className="text-sm">
          <span className="font-medium">{kind === "INVOICE" ? "Invoice date" : "Bill date"}</span>
          <input
            type="date"
            name="issueDate"
            required
            value={issueDate}
            onChange={(e) => {
              setIssueDate(e.target.value);
              suggestDue(e.target.value, contactId);
            }}
            className={inputClass}
          />
        </label>
        <label className="text-sm">
          <span className="font-medium">Due date</span>
          <input
            type="date"
            name="dueDate"
            required
            value={dueDate}
            onChange={(e) => {
              setDueDate(e.target.value);
              setDueTouched(true);
            }}
            className={inputClass}
          />
        </label>
        <label className="text-sm">
          <span className="font-medium">Shop (optional)</span>
          <select name="locationId" defaultValue={start.locationId} className={inputClass}>
            <option value="">No shop / whole company</option>
            {entity.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {kind === "BILL" ? (
          <label className="text-sm">
            <span className="font-medium">Their invoice number</span>
            <input name="reference" defaultValue={start.reference} className={inputClass} placeholder="Optional" />
          </label>
        ) : (
          <input type="hidden" name="reference" value="" />
        )}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Lines</legend>
        <div className="hidden grid-cols-[1fr_5rem_7rem_14rem_7rem_2rem] gap-2 text-xs text-zinc-500 md:grid">
          <span>Description</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Price</span>
          <span>{kind === "INVOICE" ? "Income account" : "Cost account"}</span>
          <span className="text-right">Amount</span>
          <span />
        </div>
        {lines.map((l, i) => {
          const amount = amountOf(l);
          return (
            <div key={i} className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_5rem_7rem_14rem_7rem_2rem] md:items-center">
              <input
                aria-label={`Line ${i + 1} description`}
                name={`description_${i}`}
                value={l.description}
                onChange={(e) => setLine(i, { description: e.target.value })}
                placeholder={kind === "INVOICE" ? "e.g. Sundae bar for 40 guests" : "e.g. Freezer repair"}
                className={`${inputClass} col-span-2 mt-0 md:col-span-1`}
              />
              <input
                aria-label={`Line ${i + 1} quantity`}
                name={`quantity_${i}`}
                value={l.quantity}
                onChange={(e) => setLine(i, { quantity: e.target.value })}
                inputMode="decimal"
                className={`${inputClass} mt-0 text-right tabular-nums`}
              />
              <input
                aria-label={`Line ${i + 1} price`}
                name={`price_${i}`}
                value={l.price}
                onChange={(e) => setLine(i, { price: e.target.value })}
                inputMode="decimal"
                placeholder="0.00"
                className={`${inputClass} mt-0 text-right tabular-nums`}
              />
              <select
                aria-label={`Line ${i + 1} account`}
                name={`account_${i}`}
                value={l.accountId}
                onChange={(e) => setLine(i, { accountId: e.target.value })}
                className={`${inputClass} col-span-2 mt-0 md:col-span-1`}
              >
                <option value="">Choose an account…</option>
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {entity.accounts
                      .filter((a) => a.group === g)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} {a.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
              <span className="text-right text-sm tabular-nums">{amount === null ? "–" : fmt(amount)}</span>
              <button
                type="button"
                aria-label={`Remove line ${i + 1}`}
                disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                className="text-zinc-400 hover:text-zinc-900 disabled:opacity-30 dark:hover:text-zinc-100"
              >
                ×
              </button>
            </div>
          );
        })}
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={lines.length >= 50}
            onClick={() => setLines((ls) => [...ls, blankLine()])}
            className="text-sm font-medium underline-offset-2 hover:underline"
          >
            + Add a line
          </button>
          <p className="text-sm">
            Total <strong className="ml-2 tabular-nums">{fmt(total)}</strong>
          </p>
        </div>
      </fieldset>

      <label className="text-sm">
        <span className="font-medium">{kind === "INVOICE" ? "Note on the invoice" : "Note"}</span>
        <textarea
          name="memo"
          rows={2}
          defaultValue={start.memo}
          placeholder={kind === "INVOICE" ? "e.g. Please pay by check or bank transfer. Thank you!" : "Optional"}
          className={inputClass}
        />
      </label>

      <FormError message={state.error} />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          name="intent"
          value="record"
          disabled={pending}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {pending ? "Saving…" : `Save and record ${words.one}`}
        </button>
        <button
          type="submit"
          name="intent"
          value="draft"
          disabled={pending}
          className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
        >
          Save as draft
        </button>
        <span className="text-xs text-zinc-500">
          Recording puts it in the books ({kind === "INVOICE" ? "money owed to you" : "money you owe"}). A draft can still be changed.
        </span>
      </div>
    </form>
  );
}
