"use client";

// The tablet's screen: type a PIN, then choose Clock in / Start break / End break / Clock out,
// or open "My shifts & swaps" to offer a shift or take one a coworker offered.
// After each punch, and after 30 seconds without a choice, it goes back to the PIN so the next
// person can't act for someone else.
import { useActionState, useEffect, useState } from "react";
import { clockAction, type ClockPadState } from "./actions";

// Same as actionLabels in time-clock.ts (that file uses Node crypto, so it stays on the server).
const actionLabels = { in: "Clock in", "break-start": "Start break", "break-end": "End break", out: "Clock out" } as const;

const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
const big = "min-h-16 rounded-xl text-2xl font-semibold";

export function ClockPad({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState<ClockPadState, FormData>(clockAction, { step: "pin" });
  const [pin, setPin] = useState("");
  const [seen, setSeen] = useState(state);
  const [dismissed, setDismissed] = useState<ClockPadState | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [swapsFor, setSwapsFor] = useState<ClockPadState | null>(null);

  // Each answer from the server empties the PIN box.
  if (seen !== state) {
    setSeen(state);
    setPin("");
  }
  // An answer stays on screen until it's dismissed: by a button, or on its own (6 s after a
  // punch, 30 s without a choice) so the next person starts from the PIN.
  const view: ClockPadState = dismissed === state ? { step: "pin" } : state;
  const dismiss = () => setDismissed(state);
  useEffect(() => {
    if (state.step === "pin") return;
    const t = setTimeout(() => setDismissed(state), state.step === "done" ? 6000 : 60000);
    return () => clearTimeout(t);
  }, [state]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const press = (k: string) => {
    if (k === "⌫") setPin((p) => p.slice(0, -1));
    else if (k) setPin((p) => (p.length < 6 ? p + k : p));
  };

  return (
    <div className="w-full max-w-sm">
      <p className="text-center text-4xl font-semibold tabular-nums">
        {now ? now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : " "}
      </p>

      {view.step === "done" && (
        <div
          className="mt-8 rounded-xl border border-green-300 bg-green-50 p-6 text-center text-lg text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100"
          role="status"
        >
          {view.message}
          <button type="button" onClick={dismiss} className="mt-6 block w-full rounded-lg border border-green-400 py-3 text-base">
            Done
          </button>
        </div>
      )}

      {view.step === "choose" && swapsFor === state && view.schedule && (
        <form action={formAction} className="mt-6 space-y-4 text-base">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="pin" value={view.pin} />
          <p className="text-center text-xl">{view.firstName}&apos;s shifts, next 2 weeks</p>
          {view.schedule.shifts.length === 0 ? <p className="text-center text-muted">No published shifts coming up.</p> : null}
          <ul className="space-y-2">
            {view.schedule.shifts.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2">
                <span>
                  {s.label}
                  <span className="block text-sm text-muted">{s.shop}</span>
                </span>
                {s.offered ? (
                  <span className="text-sm text-muted">Offered</span>
                ) : s.canOffer ? (
                  <button name="do" value={`offer:${s.id}`} disabled={pending} className="rounded-lg border border-line px-3 py-2 text-sm">
                    Offer
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          {view.schedule.mine.length > 0 && (
            <>
              <p className="font-semibold">Your swaps</p>
              <ul className="space-y-2">
                {view.schedule.mine.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2">
                    <span>
                      {m.label}
                      <span className="block text-sm text-muted">{m.status}</span>
                    </span>
                    <button name="do" value={`withdraw:${m.id}`} disabled={pending} className="rounded-lg border border-line px-3 py-2 text-sm">
                      Withdraw
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="font-semibold">Shifts offered here</p>
          {view.schedule.open.length === 0 ? <p className="text-muted">None right now.</p> : null}
          <ul className="space-y-2">
            {view.schedule.open.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2">
                <span>
                  {o.label}
                  <span className="block text-sm text-muted">From {o.from}{o.why ? ` · ${o.why}` : ""}</span>
                </span>
                {o.canTake ? (
                  <button name="do" value={`take:${o.id}`} disabled={pending} className="rounded-lg bg-accent px-3 py-2 text-sm text-white">
                    Take
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-center text-sm text-muted">A manager approves every swap before the schedule changes.</p>
          <button type="button" onClick={() => setSwapsFor(null)} className="w-full py-3 text-base text-muted underline">
            Back
          </button>
        </form>
      )}

      {view.step === "choose" && swapsFor !== state && (
        <form action={formAction} className="mt-8 space-y-3">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="pin" value={view.pin} />
          <p className="text-center text-xl">
            Hi {view.firstName}.{" "}
            {view.state === "out" ? "You're not clocked in." : view.state === "in" ? `Clocked in since ${view.since}.` : `On a break since ${view.since}.`}
          </p>
          {view.actions.map((a) => (
            <button
              key={a}
              name="do"
              value={a}
              disabled={pending}
              className={`${big} w-full ${a === "out" ? "border border-line bg-panel text-ink" : "bg-accent text-white"} disabled:opacity-60`}
            >
              {actionLabels[a]}
            </button>
          ))}
          {view.schedule ? (
            <button type="button" onClick={() => setSwapsFor(state)} className={`${big} w-full border border-line bg-panel text-ink`}>
              My shifts &amp; swaps
            </button>
          ) : null}
          <button type="button" onClick={dismiss} className="w-full py-3 text-base text-muted underline">
            Not you? Cancel
          </button>
        </form>
      )}

      {view.step === "pin" && (
        <form action={formAction} className="mt-8">
          <input type="hidden" name="token" value={token} />
          <label className="block text-center text-lg" htmlFor="pin">
            Type your PIN
          </label>
          <input
            id="pin"
            name="pin"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="off"
            type="password"
            className="mt-2 w-full rounded-xl border border-line bg-panel py-3 text-center text-3xl tracking-[0.5em]"
          />
          {view.error && (
            <p className="mt-3 text-center text-base text-bad" role="alert">
              {view.error}
            </p>
          )}
          <div className="mt-4 grid grid-cols-3 gap-3">
            {keys.map((k, i) =>
              k ? (
                <button key={i} type="button" onClick={() => press(k)} className={`${big} border border-line bg-panel`} aria-label={k === "⌫" ? "Delete" : k}>
                  {k}
                </button>
              ) : (
                <span key={i} />
              ),
            )}
          </div>
          <button disabled={pending || pin.length < 4} className={`${big} mt-4 w-full bg-accent text-white disabled:opacity-50`}>
            {pending ? "Checking…" : "Next"}
          </button>
        </form>
      )}
    </div>
  );
}
