import { Suspense } from "react";
import { requireStaff } from "@/lib/staff-session";
import { formatPhone } from "@/lib/sms-format";
import { loadStaffHome, loadStaffTexts, smsConfigured } from "@/modules/scheduling/staff-view-data";
import { staffSignOutAction, staffTextsAction } from "./actions";
import { SwapButton } from "./staff-forms";

// The staff app's home: the signed-in employee's own published shifts for four weeks, who they
// work with, and shift swaps. Nothing about pay and nothing outside the schedule.

const card = "rounded-[10px] border border-line bg-panel p-4";

export default function Page({ searchParams }: PageProps<"/staff">) {
  return (
    <Suspense fallback={<p className="mt-10 text-muted">Loading your schedule…</p>}>
      <Home searchParams={searchParams} />
    </Suspense>
  );
}

async function Home({ searchParams }: { searchParams: PageProps<"/staff">["searchParams"] }) {
  const staff = await requireStaff();
  const done = String((await searchParams).done ?? "").slice(0, 300);
  const { days, weekHours, swaps } = await loadStaffHome(staff);
  return (
    <main>
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Hi {staff.person.firstName}</h1>
          <p className="text-sm text-muted">
            {staff.shop} · {staff.company}
          </p>
        </div>
        <form action={staffSignOutAction}>
          <button className="rounded-lg border border-line bg-panel px-3 py-1.5 text-sm">Sign out</button>
        </form>
      </header>

      {done && (
        <p role="status" className="mt-4 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
          {done}
        </p>
      )}

      <section className="mt-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold">My shifts</h2>
          <span className="text-sm text-muted">Rest of this week: {weekHours} h</span>
        </div>
        {days.length === 0 ? (
          <p className={`${card} mt-2 text-muted`}>No shifts in the published schedule for the next four weeks.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {days.map((d) => (
              <li key={d.date} className={card}>
                <p className="text-sm font-medium text-muted">{d.label}</p>
                {d.shifts.map((s) => (
                  <div key={s.id} className="mt-1">
                    <p className="text-lg font-semibold">{s.time}</p>
                    <p className="text-sm text-muted">
                      {s.shop} · {s.hours} h
                    </p>
                    {s.with.length > 0 && (
                      <p className="mt-1 text-sm">
                        With {s.with.map((w) => `${w.name} (${w.time})`).join(", ")}
                      </p>
                    )}
                    {s.offered ? (
                      <p className="mt-2 text-sm text-warn">Offered to coworkers</p>
                    ) : s.canOffer ? (
                      <SwapButton id={s.id} kind="offer" label="Offer this shift" tone="plain" />
                    ) : null}
                  </div>
                ))}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">Only published weeks show. Shifts can be offered up to 14 days ahead.</p>
      </section>

      {swaps.mine.length > 0 && (
        <section className="mt-6">
          <h2 className="text-base font-semibold">My swaps</h2>
          <ul className="mt-2 space-y-3">
            {swaps.mine.map((m) => (
              <li key={m.id} className={card}>
                <p className="font-medium">{m.label}</p>
                <p className="text-sm text-muted">{m.status}</p>
                {m.canWithdraw && <SwapButton id={m.id} kind="withdraw" label="Withdraw" tone="plain" />}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6">
        <h2 className="text-base font-semibold">Shifts coworkers offer at {staff.shop}</h2>
        {swaps.open.length === 0 ? (
          <p className={`${card} mt-2 text-muted`}>None right now.</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {swaps.open.map((o) => (
              <li key={o.id} className={card}>
                <p className="font-medium">{o.label}</p>
                <p className="text-sm text-muted">From {o.from}</p>
                {o.canTake ? <SwapButton id={o.id} kind="take" label="Take this shift" /> : o.why ? <p className="mt-1 text-sm text-muted">{o.why}</p> : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">A manager approves every swap before the schedule changes.</p>
      </section>
      <Texts staff={staff} />
    </main>
  );
}

/** Schedule texts: the person's own number and choice (only when the business has texting set up). */
async function Texts({ staff }: { staff: Awaited<ReturnType<typeof requireStaff>> }) {
  if (!smsConfigured()) return null;
  const e = await loadStaffTexts(staff);
  if (!e) return null;
  const on = Boolean(e.textsOptInAt && !e.textsOptOutAt);
  return (
    <section className="mt-6">
      <h2 className="text-base font-semibold">Text me my shifts</h2>
      <form action={staffTextsAction} className={`${card} mt-2 space-y-3`}>
        <input type="hidden" name="on" value={on ? "no" : "yes"} />
        {on ? (
          <p className="text-sm">On: shifts are texted to {formatPhone(e.phone)} when the schedule goes out.</p>
        ) : (
          <>
            {e.textsOptOutAt ? <p className="text-sm text-muted">You replied STOP, so texts are off. Turn them on again here.</p> : null}
            <label className="block text-sm">
              Mobile number
              <input name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={e.phone ? formatPhone(e.phone) : ""} className="mt-1 w-full rounded-lg border border-line bg-panel px-3 py-2 text-base" />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="agree" className="mt-1" />
              <span>I agree to get my work schedule by text at this number. Usually one text a week; message and data rates may apply. Reply STOP to stop.</span>
            </label>
          </>
        )}
        <button className={on ? "rounded-lg border border-line px-3 py-1.5 text-sm" : "rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white"}>{on ? "Turn texts off" : "Turn texts on"}</button>
      </form>
    </section>
  );
}
