"use client";

import { useActionState } from "react";
import { Field, FormError, inputClass } from "@/components/form";
import {
  fetchFromToast,
  removeToastSettings,
  saveToastSettings,
  saveToastShops,
  testToastConnection,
  type ToastState,
} from "./toast-actions";

/** Same as US_TIME_ZONES in modules/finance/toast-api.ts (this file runs in the browser). */
const timeZones = [
  { value: "America/New_York", label: "Eastern" },
  { value: "America/Chicago", label: "Central" },
  { value: "America/Denver", label: "Mountain" },
  { value: "America/Phoenix", label: "Arizona (no daylight saving)" },
  { value: "America/Los_Angeles", label: "Pacific" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
];

export type ToastConnectionView = { apiHost: string; clientIdHint: string; timeZone: string; updatedAt: string };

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
  connection,
  setupProblem,
  isAdmin,
  nightly,
  organizationName,
}: {
  entityId: string;
  shops: { id: string; name: string; toastGuid: string | null }[];
  /** This organization's saved Toast connection, or null (never the ID or secret themselves). */
  connection: ToastConnectionView | null;
  /** Null when the saved connection can be used. */
  setupProblem: string | null;
  isAdmin: boolean;
  /** Whether the nightly fetch is switched on (CRON_SECRET set). */
  nightly: boolean;
  /** The saved details belong to this organization only. */
  organizationName: string;
}) {
  const [saved, saveAction, saving] = useActionState<ToastState, FormData>(saveToastShops, {});
  const [settingsSaved, settingsAction, savingSettings] = useActionState<ToastState, FormData>(saveToastSettings, {});
  const [removed, removeAction, removing] = useActionState<ToastState, FormData>(removeToastSettings, {});
  const [tested, testAction, testing] = useActionState<ToastState, FormData>(testToastConnection, {});
  const zones = connection && !timeZones.some((z) => z.value === connection.timeZone)
    ? [...timeZones, { value: connection.timeZone, label: connection.timeZone }]
    : timeZones;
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
        {connection ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Connected to {connection.apiHost} with client ID ending …{connection.clientIdHint} (saved{" "}
            {connection.updatedAt}). Shops&apos; time zone:{" "}
            {zones.find((z) => z.value === connection.timeZone)?.label ?? connection.timeZone}.
          </p>
        ) : null}
        {setupProblem ? (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {setupProblem}
          </p>
        ) : null}
        {isAdmin ? (
          <form action={settingsAction} className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <p className="text-xs text-zinc-500">
              In Toast Web: Integrations → Toast API access → Manage credentials → Create new credentials → Standard API,
              with the orders:read scope and every shop. Copy each value from there into these boxes; never send them by
              email, text or chat. The client ID and secret are saved encrypted and never shown again.
            </p>
            <p className="text-sm">
              <span className="font-medium">Organization:</span> {organizationName}{" "}
              <span className="text-xs text-zinc-500">(these details work for this organization only)</span>
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="API hostname" hint="Shown with the credentials, e.g. ws-api.toasttab.com.">
                <input
                  name="apiHost"
                  required
                  defaultValue={connection?.apiHost ?? ""}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="ws-api.toasttab.com"
                  className={inputClass}
                />
              </Field>
              <Field label="Shops' time zone" hint="For which day counts as yesterday.">
                <select name="timeZone" defaultValue={connection?.timeZone ?? "America/Chicago"} className={inputClass}>
                  {zones.map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Client ID" hint={connection ? "Leave empty to keep the saved one." : undefined}>
                <input
                  name="clientId"
                  required={!connection}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={connection ? `Saved (ending …${connection.clientIdHint})` : ""}
                  className={`${inputClass} font-mono text-xs`}
                />
              </Field>
              <Field label="Client secret" hint={connection ? "Leave empty to keep the saved one." : undefined}>
                <input
                  name="clientSecret"
                  type="password"
                  required={!connection}
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder={connection ? "Saved" : ""}
                  className={`${inputClass} font-mono text-xs`}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={savingSettings} className={secondaryClass}>
                {savingSettings ? "Saving…" : connection ? "Save changes" : "Save connection"}
              </button>
              <FormError message={settingsSaved.error} />
              <Done message={settingsSaved.done} />
            </div>
          </form>
        ) : connection ? null : (
          <p className="text-xs text-zinc-500">An admin or owner can connect Toast here.</p>
        )}
        {isAdmin && connection ? (
          <div className="flex flex-wrap items-center gap-3">
            <form action={testAction} className="flex flex-wrap items-center gap-3">
              <button type="submit" disabled={testing} className={secondaryClass}>
                {testing ? "Checking…" : "Test connection"}
              </button>
              <FormError message={tested.error} />
              <Done message={tested.done} />
            </form>
            <form
              action={removeAction}
              onSubmit={(e) => {
                if (!confirm("Remove the Toast connection? Augustan stops fetching sales until it's entered again.")) e.preventDefault();
              }}
            >
              <button type="submit" disabled={removing} className="text-sm text-red-700 underline dark:text-red-400">
                {removing ? "Removing…" : "Remove connection"}
              </button>
            </form>
            <FormError message={removed.error} />
            <Done message={removed.done} />
          </div>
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
