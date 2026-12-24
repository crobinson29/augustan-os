"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";
import { runBackfill, type BackfillOutcome, type BackfillTotals } from "@/modules/finance/toast-api";
import { Field, FormError, inputClass } from "@/components/form";
import {
  backfillToastChunk,
  fetchFromToast,
  planToastBackfill,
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

export type ToastConnectionView = {
  provider: "TOAST" | "SQUARE";
  apiHost: string;
  clientIdHint: string;
  timeZone: string;
  updatedAt: string;
};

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
  const [settingsSaved, settingsAction, savingSettings] = useActionState<ToastState, FormData>(saveToastSettings, {});
  const [removed, removeAction, removing] = useActionState<ToastState, FormData>(removeToastSettings, {});
  const [tested, testAction, testing] = useActionState<ToastState, FormData>(testToastConnection, {});
  const [provider, setProvider] = useState<"TOAST" | "SQUARE">(connection?.provider ?? "SQUARE");
  // Saved credentials are only kept when the same kind of POS stays chosen.
  const keeps = connection !== null && connection.provider === provider;
  const zones = connection && !timeZones.some((z) => z.value === connection.timeZone)
    ? [...timeZones, { value: connection.timeZone, label: connection.timeZone }]
    : timeZones;
  const [fetched, fetchAction, fetching] = useActionState<ToastState, FormData>(fetchFromToast, {});
  const linked = shops.filter((l) => l.toastGuid).length;
  // Kept here, so the message stays when the rows start again after a save.
  const [saved, saveAction, saving] = useActionState<ToastState, FormData>(saveToastShops, {});

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Fetches each shop&apos;s sales straight from your POS, one entry per shop per day, the same as a POS Daily
        Summary file. Days already in the books (from files or an earlier fetch) are never recorded twice. The access is
        read-only: Augustan can&apos;t change anything in your POS.
      </p>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold">1. Connection</h2>
        {connection ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {connection.provider === "SQUARE"
              ? `Connected to Square with an access token ending …${connection.clientIdHint}`
              : `Connected to ${connection.apiHost} with client ID ending …${connection.clientIdHint}`}{" "}
            (saved{" "}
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
            <Field label="Your POS">
              <select
                name="provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value === "TOAST" ? "TOAST" : "SQUARE")}
                className={inputClass}
              >
                <option value="SQUARE">Square (access token)</option>
                <option value="TOAST">Other POS (client ID and secret)</option>
              </select>
            </Field>
            {provider === "SQUARE" ? (
              <p className="text-xs text-zinc-500">
                Sign in at developer.squareup.com with your Square account, create an application (any name), open its
                Credentials page, switch to <span className="font-medium">Production</span> and copy the Production access
                token into the box below. Never send it by email, text or chat. It is saved encrypted and never shown again.
                Square doesn&apos;t charge for this; Augustan only reads locations, orders, refunds, timecards and team members.
              </p>
            ) : (
              <p className="text-xs text-zinc-500">
                In your POS&apos;s back office, create read-only API credentials (orders only, every location). Copy each
                value from there into these boxes; never send them by email, text or chat. The client ID and secret are
                saved encrypted and never shown again.
              </p>
            )}
            <p className="text-sm">
              <span className="font-medium">Organization:</span> {organizationName}{" "}
              <span className="text-xs text-zinc-500">(these details work for this organization only)</span>
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {provider === "SQUARE" ? (
                <Field label="Production access token" hint={keeps ? "Leave empty to keep the saved one." : undefined}>
                  <input
                    name="accessToken"
                    type="password"
                    required={!keeps}
                    autoComplete="new-password"
                    spellCheck={false}
                    placeholder={keeps ? `Saved (ending …${connection?.clientIdHint})` : ""}
                    className={`${inputClass} font-mono text-xs`}
                  />
                </Field>
              ) : (
                <Field label="API hostname" hint="The API address your POS shows with the credentials.">
                  <input
                    name="apiHost"
                    required
                    defaultValue={connection?.provider === "TOAST" ? connection.apiHost : ""}
                    autoComplete="off"
                    spellCheck={false}
                    className={inputClass}
                  />
                </Field>
              )}
              <Field label="Shops' time zone" hint="For which day counts as yesterday.">
                <select name="timeZone" required defaultValue={connection?.timeZone ?? ""} className={inputClass}>
                  {connection ? null : <option value="">Choose…</option>}
                  {zones.map((z) => (
                    <option key={z.value} value={z.value}>
                      {z.label}
                    </option>
                  ))}
                </select>
              </Field>
              {provider === "TOAST" ? (
                <>
                  <Field label="Client ID" hint={keeps ? "Leave empty to keep the saved one." : undefined}>
                    <input
                      name="clientId"
                      required={!keeps}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={keeps ? `Saved (ending …${connection?.clientIdHint})` : ""}
                      className={`${inputClass} font-mono text-xs`}
                    />
                  </Field>
                  <Field label="Client secret" hint={keeps ? "Leave empty to keep the saved one." : undefined}>
                    <input
                      name="clientSecret"
                      type="password"
                      required={!keeps}
                      autoComplete="new-password"
                      spellCheck={false}
                      placeholder={keeps ? "Saved" : ""}
                      className={`${inputClass} font-mono text-xs`}
                    />
                  </Field>
                </>
              ) : null}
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
          <p className="text-xs text-zinc-500">An admin or owner can connect the POS here.</p>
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
            {tested.locations && tested.locations.length > 0 ? (
              <table className="order-last w-full max-w-xl basis-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-zinc-500">
                    <th className="py-1 font-medium">Square location</th>
                    <th className="py-1 font-medium">Location ID (copy into 2. Locations)</th>
                  </tr>
                </thead>
                <tbody>
                  {tested.locations.map((l) => (
                    <tr key={l.id} className="border-t border-zinc-200 dark:border-zinc-800">
                      <td className="py-1">
                        {l.name}
                        {l.active ? null : <span className="ml-2 text-xs text-zinc-500">(inactive)</span>}
                      </td>
                      <td className="py-1 font-mono text-xs select-all">{l.id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            <form
              action={removeAction}
              onSubmit={(e) => {
                if (!confirm("Remove the POS connection? Augustan stops fetching sales until it's entered again.")) e.preventDefault();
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
        <h2 className="text-sm font-semibold">2. Locations</h2>
        <p className="text-xs text-zinc-500">
          Each location&apos;s ID in your POS (shown in its back office next to the credentials; for Square, click
          Test connection above to list them). Type a
          location&apos;s name as it is in Augustan to link it; a new name adds a new location.
        </p>
        {/* Starts again from the saved rows after each save. */}
        <LocationRows
          key={shops.map((l) => `${l.id}:${l.name}:${l.toastGuid ?? ""}`).join("|")}
          entityId={entityId}
          shops={shops}
          isAdmin={isAdmin}
          saveAction={saveAction}
          saving={saving}
        />
        <FormError message={saved.error} />
        <Done message={saved.done} />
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
            {fetching ? "Fetching from the POS…" : "Fetch from POS"}
          </button>
        </form>
        <FormError message={fetched.error} />
        <Done message={fetched.done} />
        <Backfill entityId={entityId} disabled={fetching || !!setupProblem || linked === 0} />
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

type Row = { key: number; id: string; name: string; posId: string };

/**
 * 2. Locations: one row per linked location (one empty row when none is), "Add a location"
 * for more. Removing a row unlinks its location; it is never deleted.
 */
function LocationRows({
  entityId,
  shops,
  isAdmin,
  saveAction,
  saving,
}: {
  entityId: string;
  shops: { id: string; name: string; toastGuid: string | null }[];
  isAdmin: boolean;
  saveAction: (form: FormData) => void;
  saving: boolean;
}) {
  const linked = shops.filter((l) => l.toastGuid);
  const [rows, setRows] = useState<Row[]>(() =>
    linked.length
      ? linked.map((l, i) => ({ key: i, id: l.id, name: l.name, posId: l.toastGuid ?? "" }))
      : [{ key: 0, id: "", name: "", posId: "" }],
  );
  const [nextKey, setNextKey] = useState(rows.length);
  const change = (key: number, field: "name" | "posId", value: string) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  const add = () => {
    setRows((rs) => [...rs, { key: nextKey, id: "", name: "", posId: "" }]);
    setNextKey((k) => k + 1);
  };
  const remove = (key: number) => setRows((rs) => rs.filter((r) => r.key !== key));
  const listId = `locations-${entityId}`;

  return (
    <form action={saveAction} className="flex flex-col gap-2">
      <input type="hidden" name="entityId" value={entityId} />
      <datalist id={listId}>
        {shops.map((l) => (
          <option key={l.id} value={l.name} />
        ))}
      </datalist>
      {rows.map((r, i) => (
        <div key={r.key} className="flex flex-wrap items-end gap-3 text-sm">
          <input type="hidden" name="locationId" value={r.id} />
          <label className="flex flex-col gap-1">
            <span className="text-xs text-zinc-500">Location name</span>
            <input
              name="locationName"
              value={r.name}
              onChange={(e) => change(r.key, "name", e.target.value)}
              list={listId}
              disabled={!isAdmin}
              maxLength={80}
              placeholder="e.g. Downtown"
              aria-label={`Location name, row ${i + 1}`}
              className={`${inputClass} mt-0 w-56`}
            />
          </label>
          <label className="flex min-w-72 flex-1 flex-col gap-1 sm:max-w-md">
            <span className="text-xs text-zinc-500">POS location ID</span>
            <input
              name="posId"
              value={r.posId}
              onChange={(e) => change(r.key, "posId", e.target.value)}
              disabled={!isAdmin}
              placeholder="Copied from your POS"
              aria-label={`POS location ID, row ${i + 1}`}
              className={`${inputClass} mt-0 w-full font-mono text-xs`}
            />
          </label>
          {isAdmin && rows.length > 1 ? (
            <button
              type="button"
              onClick={() => remove(r.key)}
              aria-label={`Remove row ${i + 1}`}
              title="Remove (unlinks the location; it is not deleted)"
              className="mb-1 rounded px-2 py-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800"
            >
              ×
            </button>
          ) : null}
        </div>
      ))}
      {isAdmin ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={add} className={secondaryClass}>
            + Add a location
          </button>
          <button type="submit" disabled={saving} className={secondaryClass}>
            {saving ? "Saving…" : "Save locations"}
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-500">Only admins and owners can change these.</p>
      )}
    </form>
  );
}

/**
 * "Backfill last 2 years": one request per 31-day chunk, newest first, one after another
 * (each inside the host's time limit; see runBackfill for carrying on and the one retry).
 */
function Backfill({ entityId, disabled }: { entityId: string; disabled: boolean }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ chunk: number; of: number; totals: BackfillTotals } | null>(null);
  const [outcome, setOutcome] = useState<(BackfillOutcome & { of: number }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function start() {
    if (!window.confirm("Fetch every shop's sales for the last 2 years from your POS, as far back as it has them? Days already in the books are skipped. Keep this page open until it finishes (several minutes).")) return;
    setRunning(true);
    setOutcome(null);
    setProblem(null);
    try {
      const plan = await planToastBackfill();
      if ("error" in plan) {
        setProblem(plan.error);
        return;
      }
      const result = await runBackfill(
        plan.chunks,
        (c) => backfillToastChunk({ entityId, ...c }),
        (chunk, of, totals) => setProgress({ chunk, of, totals: { ...totals } }),
      );
      setOutcome({ ...result, of: plan.chunks.length });
      if (result.recorded > 0) router.refresh();
    } catch {
      setProblem("The backfill couldn't start. Check the connection and try again.");
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  const count = (t: BackfillTotals) =>
    [`${t.recorded} shop-days recorded`, t.already ? `${t.already} already in` : "", t.closed ? `${t.closed} with no sales` : "", t.skipped ? `${t.skipped} left out` : ""]
      .filter(Boolean)
      .join(", ");

  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-900">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={start} disabled={disabled || running} className={secondaryClass}>
          {running ? "Backfilling…" : "Backfill last 2 years"}
        </button>
        <span className="text-xs text-zinc-500">From the same date two years ago up to yesterday, 31 days at a time, newest first.</span>
      </div>
      {progress ? (
        <div className="flex flex-col gap-1" role="status" aria-live="polite">
          <p className="text-sm">
            <strong>
              {progress.chunk} of {progress.of}
            </strong>{" "}
            <span className="text-zinc-500">· {count(progress.totals)} so far. Keep this page open.</span>
          </p>
          <progress value={progress.chunk - 1} max={progress.of} className="h-2 w-72 accent-blue-600" />
        </div>
      ) : null}
      <FormError message={problem ?? undefined} />
      {outcome ? (
        outcome.failed ? (
          <FormError
            message={`Stopped at ${outcome.failed.chunk} of ${outcome.of} (${outcome.failed.from} to ${outcome.failed.to}), after one retry: ${outcome.failed.error} ${count(outcome)} before that. Press the button again to carry on; days already in are skipped.`}
          />
        ) : (
          <Done message={`Done: ${outcome.done} of ${outcome.of}. ${count(outcome)}.`} />
        )
      ) : null}
      {outcome && outcome.leftOut.length > 0 ? (
        <ul className="text-xs text-amber-700 dark:text-amber-400">
          {outcome.leftOut.map((d) => (
            <li key={`${d.shop}-${d.date}`}>
              {d.date} {d.shop}: left out{d.detail ? `: ${d.detail}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
