import type { Metadata } from "next";
import { Suspense } from "react";
import { formatMoney, money } from "@/lib/money";
import { checkReturn, payPage } from "@/modules/operations/pay-link-data";
import { payAction } from "./actions";

// An invoice's pay link (the invoice page makes it). Not signed in: the link's code opens this one
// invoice and nothing else. Kept out of search engines, and the code is never sent on to other sites.
export const metadata: Metadata = {
  title: "Pay an invoice",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page({ params, searchParams }: PageProps<"/pay/[token]">) {
  return (
    <main className="flex min-h-screen w-full justify-center bg-page p-4 sm:p-8">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Pay params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function Pay({ params, searchParams }: { params: PageProps<"/pay/[token]">["params"]; searchParams: PageProps<"/pay/[token]">["searchParams"] }) {
  const { token } = await params;
  const query = await searchParams;
  const paidSession = one(query.paid);
  // Back from Stripe: record the payment now rather than waiting for the nightly check.
  const outcome = paidSession ? await checkReturn(token, paidSession) : null;
  const invoice = await payPage(token);
  if (!invoice) {
    return (
      <div className="mt-16 max-w-sm text-center">
        <h1 className="text-xl font-semibold">This pay link doesn&apos;t work</h1>
        <p className="mt-2 text-muted">Check the link, or ask the business that sent it for a new one.</p>
      </div>
    );
  }
  const fmt = (n: bigint) => formatMoney(money(n, invoice.currency));
  const error = one(query.error);
  const canceled = one(query.canceled) === "1";

  return (
    <div className="w-full max-w-xl">
      <div className="rounded-[10px] border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
        <p className="text-sm text-muted">{invoice.company}</p>
        <h1 className="mt-1 text-xl font-semibold">
          Invoice {invoice.number} for {invoice.customer}
        </h1>
        <p className="mt-1 text-sm text-muted">
          Dated {invoice.issueDate} · due {invoice.dueDate}
        </p>

        {invoice.testMode ? (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">Test mode: no real money moves.</p>
        ) : null}
        {outcome === "recorded" || (paidSession && invoice.status === "PAID") ? (
          <p role="status" className="mt-4 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
            Thank you: your payment was received.
          </p>
        ) : paidSession && outcome === "review" ? (
          <p role="status" className="mt-4 rounded-lg bg-good-soft px-3 py-2 text-sm text-good">
            Thank you: your payment was received. The business will update the invoice shortly.
          </p>
        ) : paidSession ? (
          <p role="status" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
            Your payment is still being processed. This page shows it once it goes through.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-4 rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
            {error}
          </p>
        ) : null}
        {canceled ? <p className="mt-4 text-sm text-muted">Payment canceled. Nothing was charged.</p> : null}

        <table className="mt-5 w-full text-sm">
          <tbody>
            {invoice.lines.map((l, i) => (
              <tr key={i} className="border-t border-zinc-100 dark:border-zinc-900">
                <td className="py-2 pr-4">{l.description}</td>
                <td className="py-2 text-right tabular-nums">{fmt(l.amount)}</td>
              </tr>
            ))}
            <tr className="border-t border-zinc-200 font-semibold dark:border-zinc-800">
              <td className="py-2 pr-4">Total</td>
              <td className="py-2 text-right tabular-nums">{fmt(invoice.total)}</td>
            </tr>
            {invoice.paid > 0n ? (
              <tr>
                <td className="py-1 pr-4 text-muted">Paid</td>
                <td className="py-1 text-right tabular-nums">{fmt(-invoice.paid)}</td>
              </tr>
            ) : null}
            <tr className="font-semibold">
              <td className="py-2 pr-4">Balance due</td>
              <td className="py-2 text-right tabular-nums">{fmt(invoice.due)}</td>
            </tr>
          </tbody>
        </table>
        {invoice.memo ? <p className="mt-3 text-sm whitespace-pre-line text-muted">{invoice.memo}</p> : null}

        {invoice.canPay ? (
          <form action={payAction} className="mt-6">
            <input type="hidden" name="token" value={token} />
            <button className="w-full rounded-md bg-accent px-4 py-3 font-medium text-white hover:opacity-90">Pay {fmt(invoice.due)} by card</button>
            <p className="mt-2 text-center text-xs text-muted">You&apos;ll pay on Stripe&apos;s secure page, then come back here.</p>
          </form>
        ) : invoice.status === "PAID" ? (
          <p className="mt-6 text-center font-medium text-good">Paid in full. Thank you.</p>
        ) : invoice.status === "VOID" ? (
          <p className="mt-6 text-center text-muted">This invoice was canceled. Nothing is owed.</p>
        ) : (
          <p className="mt-6 text-center text-muted">Card payment isn&apos;t available for this invoice. Contact the business to pay.</p>
        )}
      </div>
    </div>
  );
}
