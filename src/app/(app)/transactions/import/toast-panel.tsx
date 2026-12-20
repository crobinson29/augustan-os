"use client";

import { useActionState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import { fetchFromToast, saveToastShops, testToastConnection, type ToastState } from "./toast-actions";

const buttonClass =
  "rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const secondaryClass =
  "rounded-md border border-zinc-300 px-4 py-2 text-sm hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800";

function Done({ message }: { message?: string }) {
  return message ? (
    <p role="status" className="text-sm text-green-700 dark:text-green-400">
      {message}
    </p>
  ) : null;
}

export function ToastPanel({
  entityId,
  shops,
  setupProblem,
  isAdmin,
  nightly,
  organizationSlug,
}: {
  entityId: string;
  shops: { id: string; name: string; toastGuid: string | null }[];
  /** Null when the credentials are in .env and belong to this organization. */
  setupProblem: string | null;
  isAdmin: boolean;
  /** Whether the nightly fetch is switched on (CRON_SECRET set). */
  nightly: boolean;
  /** For TOAST_ORG in .env. */
  organizationSlug: string;
}) {
  const [saved, saveAction, saving] = useActionState<ToastState, FormData>(saveToastShops, {});
  const [tested, testAction, testing] = useActionState<ToastState, FormData>(testToastConnection, {});
  const [fetched, fetchAction, fetching] = useActionState<ToastState, FormData>(fetchFromToast, {});
  const linked = shops.filter((s) => s.toastGuid).length;

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Fetches each shop&apos;s sales straight from Toast, one entry per shop per day, the same as a POS Daily Summary
        file. Days already in the books (from files or an earlier fetch) are never recorded twice. Toast access is
        read-only: Augustan can&apos;t change anything in Toast.
      </p>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">1. Connection</h2>
        {setupProblem ? (
          <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <p>{setupProblem}</p>
            <p className="mt-1 text-xs">
              In Toast Web: Integrations → Toast API access → Manage credentials → Create new credentials → Standard
              API, with the orders:read scope and all four shops. Put the client ID and secret only in the .env file
              (TOAST_API_HOST, TOAST_CLIENT_ID, TOAST_CLIENT_SECRET, and TOAST_ORG=&quot;{organizationSlug}&quot;), never in email
              or chat, then restart the app.
            </p>
          </div>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Credentials found on this computer.</p>
        )}
        {isAdmin && !setupProblem ? (
          <form action={testAction} className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={testing} className={secondaryClass}>
              {testing ? "Checking…" : "Test connection"}
            </button>
            <FormError message={tested.error} />
            <Done message={tested.done} />
          </form>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">
          2. Shops ({linked} of {shops.length} linked)
        </h2>
        <p className="text-xs text-zinc-500">
          Each shop&apos;s restaurant ID (GUID) is shown in Toast Web next to the credentials, one per location.
        </p>
        <form action={saveAction} className="flex flex-col gap-2">
          <input type="hidden" name="entityId" value={entityId} />
          {shops.map((s) => (
            <label key={s.id} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="w-40">{s.name}</span>
              <input
                name={`guid_${s.id}`}
                defaultValue={s.toastGuid ?? ""}
                disabled={!isAdmin}
                placeholder="Toast restaurant ID"
                aria-label={`Toast restaurant ID for ${s.name}`}
                className={`${inputClass} mt-0 w-96 font-mono text-xs`}
              />
            </label>
          ))}
          {isAdmin ? (
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={saving} className={secondaryClass}>
                {saving ? "Saving…" : "Save shop IDs"}
              </button>
              <FormError message={saved.error} />
              <Done message={saved.done} />
            </div>
          ) : (
            <p className="text-xs text-zinc-500">Only admins and owners can change these.</p>
          )}
        </form>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">3. Fetch sales</h2>
        <p className="text-xs text-zinc-500">
          Leave the dates empty to fetch the days missing in the last two weeks, up to yesterday. For older days,
          choose the dates (at most 31 at a time).{" "}
          {nightly
            ? "Online, this also runs by itself every morning."
            : "Online, it can also run by itself every morning (needs CRON_SECRET)."}
        </p>
        <form action={fetchAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="entityId" value={entityId} />
          <Field label="First day">
            <input name="from" type="date" className={`${inputClass} w-44`} />
          </Field>
          <Field label="Last day">
            <input name="to" type="date" className={`${inputClass} w-44`} />
          </Field>
          <button type="submit" disabled={fetching || !!setupProblem || linked === 0} className={buttonClass}>
            {fetching ? "Fetching from Toast…" : "Fetch from Toast"}
          </button>
        </form>
        <FormError message={fetched.error} />
        <Done message={fetched.done} />
        {fetched.days?.some((d) => d.status === "recorded" || d.status === "skipped") ? (
          <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Day</th>
                  <th className="py-2 pr-3 font-medium">Shop</th>
                  <th className="py-2 pr-3 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {fetched.days.filter((d) => d.status !== "closed" && d.status !== "already").map((d) => (
                  <tr key={`${d.shop}-${d.date}`} className="border-t border-zinc-100 dark:border-zinc-900">
                    <td className="px-3 py-1.5 tabular-nums">{d.date}</td>
                    <td className="py-1.5 pr-3">{d.shop}</td>
                    <td className={`py-1.5 pr-3 ${d.status === "skipped" ? "text-amber-700 dark:text-amber-400" : ""}`}>
                      {d.status === "recorded" ? "Recorded" : "Left out"}
                      {d.detail ? `: ${d.detail}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}
