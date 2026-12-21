"use client";

import { useActionState } from "react";
import { FormError, inputClass } from "@/components/form";
import type { ContactFormText } from "@/modules/operations/contacts";
import { createContact, updateContact, type ContactFormState } from "./actions";

const empty: ContactFormText = {
  name: "",
  isCustomer: true,
  isVendor: false,
  email: "",
  phone: "",
  address: "",
  notes: "",
  paymentTermsDays: "30",
  defaultAccountCode: "",
  is1099: false,
  w9OnFile: false,
};

export type AccountChoice = { code: string; name: string };

/** Add a contact (no `id`) or edit one. */
export function ContactForm({ id, initial, accounts = [] }: { id?: string; initial?: ContactFormText; accounts?: AccountChoice[] }) {
  const [state, action, pending] = useActionState<ContactFormState, FormData>(id ? updateContact : createContact, {});
  const v = state.values ?? initial ?? empty;
  return (
    <form key={JSON.stringify(state.values ?? null)} action={action} className="grid gap-3 sm:grid-cols-2">
      {id ? <input type="hidden" name="id" value={id} /> : null}
      <label className="text-sm sm:col-span-2">
        <span className="font-medium">Name</span>
        <input name="name" required defaultValue={v.name} className={inputClass} placeholder="e.g. Riverside Events Co." />
      </label>
      <fieldset className="flex gap-5 text-sm sm:col-span-2">
        <legend className="sr-only">Type</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="isCustomer" defaultChecked={v.isCustomer} /> Customer (you send them invoices)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="isVendor" defaultChecked={v.isVendor} /> Vendor (they send you bills)
        </label>
      </fieldset>
      <label className="text-sm">
        <span className="font-medium">Email</span>
        <input name="email" type="email" defaultValue={v.email} className={inputClass} />
      </label>
      <label className="text-sm">
        <span className="font-medium">Phone</span>
        <input name="phone" defaultValue={v.phone} className={inputClass} />
      </label>
      <label className="text-sm">
        <span className="font-medium">Address</span>
        <textarea name="address" rows={3} defaultValue={v.address} className={inputClass} />
        <span className="mt-1 block text-xs text-zinc-500">Printed on invoices.</span>
      </label>
      <label className="text-sm">
        <span className="font-medium">Payment terms (days)</span>
        <input name="paymentTermsDays" inputMode="numeric" defaultValue={v.paymentTermsDays} className={inputClass} />
        <span className="mt-1 block text-xs text-zinc-500">Due dates are suggested this many days after the date. 0 = due on receipt.</span>
      </label>
      <label className="text-sm sm:col-span-2">
        <span className="font-medium">Default account for bills (vendors)</span>
        <select name="defaultAccountCode" defaultValue={v.defaultAccountCode ?? ""} className={inputClass}>
          <option value="">None</option>
          {v.defaultAccountCode && !accounts.some((a) => a.code === v.defaultAccountCode) ? (
            <option value={v.defaultAccountCode}>{v.defaultAccountCode}</option>
          ) : null}
          {accounts.map((a) => (
            <option key={a.code} value={a.code}>
              {a.code} {a.name}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-zinc-500">New bills and imported bills from this vendor start with this account.</span>
      </label>
      <fieldset className="text-sm sm:col-span-2">
        <legend className="font-medium">1099 (vendors)</legend>
        <label className="mt-1 flex items-center gap-2">
          <input type="checkbox" name="is1099" defaultChecked={v.is1099} /> Paid for services (a person, partnership or LLC, not a corporation): goes on the 1099 list
        </label>
        <label className="mt-1 flex items-center gap-2">
          <input type="checkbox" name="w9OnFile" defaultChecked={v.w9OnFile} /> W-9 on file (keep the form itself outside Augustan: it has a tax ID)
        </label>
      </fieldset>
      <label className="text-sm sm:col-span-2">
        <span className="font-medium">Notes</span>
        <textarea name="notes" rows={2} defaultValue={v.notes} className={inputClass} />
      </label>
      <div className="flex items-center gap-3 sm:col-span-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {pending ? "Saving…" : id ? "Save changes" : "Add"}
        </button>
        {state.saved ? (
          <span role="status" className="text-sm text-green-700 dark:text-green-400">
            Saved.
          </span>
        ) : null}
      </div>
      <div className="sm:col-span-2">
        <FormError message={state.error} />
      </div>
    </form>
  );
}
