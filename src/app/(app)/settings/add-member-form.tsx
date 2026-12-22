"use client";

import { useActionState } from "react";
import { FormError, inputClass } from "@/components/form";
import { addMember, emailPasswordLink, type AddMemberState, type PasswordLinkState } from "./actions";

const roleOptions = [
  { value: "VIEWER", label: "Viewer: can look, can't change anything" },
  { value: "MEMBER", label: "Member: records transactions and imports" },
  { value: "ADMIN", label: "Admin: also edits accounts, fees and people" },
  { value: "OWNER", label: "Owner: full control" },
];

export function AddMemberForm({ canAddOwner, emailOn }: { canAddOwner: boolean; emailOn: boolean }) {
  const [state, action, pending] = useActionState<AddMemberState, FormData>(addMember, {});
  const v = state.values;
  return (
    <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
      {state.added ? (
        <div role="status" className="mb-4 rounded-md bg-green-50 p-3 text-sm text-green-900 dark:bg-green-950 dark:text-green-200">
          <p className="font-medium">Added {state.added.name}.</p>
          {state.added.invited ? (
            <p className="mt-1">We emailed {state.added.email} a link to choose their password. It works for 7 days.</p>
          ) : null}
          {state.added.inviteError ? <p className="mt-1">The invite email couldn&apos;t be sent ({state.added.inviteError}), so here is a temporary password instead.</p> : null}
          {state.added.temporaryPassword ? (
            <>
              <p className="mt-1">
                Give them these sign-in details privately (in person or by phone, not in the same email as the
                link). This password is shown only once.
              </p>
              <dl className="mt-2 grid grid-cols-[9rem_1fr] gap-y-1">
                <dt>Email</dt>
                <dd className="font-mono">{state.added.email}</dd>
                <dt>Temporary password</dt>
                <dd className="font-mono select-all">{state.added.temporaryPassword}</dd>
              </dl>
              <p className="mt-2">They should change it after signing in (Change password, at the bottom of the menu).</p>
            </>
          ) : (
            <p className="mt-1">They already had an Augustan login, so they sign in with their own password.</p>
          )}
        </div>
      ) : null}
      <h3 className="text-sm font-semibold">Add a person</h3>
      <form key={JSON.stringify(v ?? state.added ?? null)} action={action} className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className="font-medium">Name</span>
          <input name="name" required defaultValue={v?.name} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="font-medium">Email</span>
          <input name="email" type="email" required defaultValue={v?.email} className={inputClass} />
        </label>
        <label className="text-sm sm:col-span-2">
          <span className="font-medium">Role</span>
          <select name="role" defaultValue={v?.role ?? "MEMBER"} className={inputClass}>
            {roleOptions
              .filter((r) => canAddOwner || r.value !== "OWNER")
              .map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
          </select>
        </label>
        {emailOn ? (
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="invite" defaultChecked className="mt-0.5" />
            <span>Email them a link to choose their own password (instead of a temporary password for you to pass on)</span>
          </label>
        ) : null}
        <div className="sm:col-span-2">
          <FormError message={state.error} />
        </div>
        <div>
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {pending ? "Adding…" : "Add person"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** "Email a password link" next to a member (admins). */
export function PasswordLinkButton({ membershipId }: { membershipId: string }) {
  const [state, action, pending] = useActionState<PasswordLinkState, FormData>(emailPasswordLink, {});
  if (state.sentTo) return <span role="status" className="text-xs text-green-700 dark:text-green-400">Link emailed</span>;
  return (
    <form action={action} className="text-right">
      <input type="hidden" name="membershipId" value={membershipId} />
      <button type="submit" disabled={pending} className="text-xs font-medium text-accent hover:underline disabled:opacity-50">
        {pending ? "Sending…" : "Email a password link"}
      </button>
      {state.error ? <span role="alert" className="block text-xs text-red-700 dark:text-red-400">{state.error}</span> : null}
    </form>
  );
}
