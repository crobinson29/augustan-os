import Link from "next/link";
import { checkPaymentsAction, makePayLinkAction } from "@/app/(app)/invoices/pay-link-actions";
import { formatMoney, money } from "@/lib/money";
import { invoicePayInfo } from "@/modules/operations/pay-link-data";

const statusText = { OPEN: "Waiting for the customer", PAID: "Paid and recorded", EXPIRED: "Closed without paying", NEEDS_REVIEW: "Paid on Stripe: record it by hand" } as const;

/** "Online payment" on an invoice: its pay link and the payment pages customers opened. */
export async function OnlinePayment({ organizationId, invoiceId, currency, open, canEdit }: { organizationId: string; invoiceId: string; currency: string; open: boolean; canEdit: boolean }) {
  const info = await invoicePayInfo(organizationId, invoiceId);
  if (!info) return null;
  if (!open && info.checkouts.length === 0) return null;
  const fmt = (n: bigint) => formatMoney(money(n, currency));
  const waiting = info.checkouts.some((c) => c.status === "OPEN");

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <h3 className="mb-2 font-semibold">Online payment</h3>
      {!info.connected ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Let customers pay this invoice by card: connect Stripe under{" "}
          <Link href="/settings/connections#online-payments" className="underline">
            Settings → Connections
          </Link>{" "}
          (admins).
        </p>
      ) : info.url ? (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-zinc-600 dark:text-zinc-400">
              Pay link{info.live ? "" : " (Stripe test mode: no real money moves)"}. Send it to the customer: it shows this invoice and a Pay by card button.
            </span>
            <input readOnly value={info.url} className="w-full rounded-md border border-zinc-300 bg-zinc-50 px-3 py-2 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900" />
          </label>
          <p className="text-zinc-600 dark:text-zinc-400">
            Payments are recorded by themselves when the customer comes back from Stripe, and every night. Stripe&apos;s fee goes to 6300 Card fees.
          </p>
        </div>
      ) : open && canEdit ? (
        <form action={makePayLinkAction}>
          <input type="hidden" name="id" value={invoiceId} />
          <button className="rounded-md bg-accent px-3 py-2 text-sm font-medium text-white">Make a pay link</button>
        </form>
      ) : (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">No pay link yet.</p>
      )}

      {info.checkouts.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1 text-sm">
          {info.checkouts.map((c) => (
            <li key={c.id} className={c.status === "NEEDS_REVIEW" ? "text-bad" : ""}>
              {c.createdAt.toLocaleDateString("en-US")} · <span className="tabular-nums">{fmt(c.amount)}</span> · {statusText[c.status]}
              {c.note ? ` · ${c.note}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {waiting && canEdit ? (
        <form action={checkPaymentsAction} className="mt-2">
          <input type="hidden" name="id" value={invoiceId} />
          <button className="text-sm underline">Check for payment now</button>
        </form>
      ) : null}
    </section>
  );
}
