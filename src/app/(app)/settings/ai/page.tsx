import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { aiOffReason, formatNano, usageSummary } from "@/modules/finance/ai-chat";
import { loadAiSettings } from "@/modules/finance/ai-usage-data";
import { SettingsTabs } from "../settings-tabs";
import { setAiCapAction, setAiConsentAction } from "./actions";

const card = "rounded-[10px] border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const featureLabel: Record<string, string> = {
  chat: "Ask Augustan answers",
  "expense-review": "Review queue suggestions",
  "bill-reading": "Reading bill photos",
  "chat-upload": "Reading chat uploads",
};
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

export default function AiSettingsPage({ searchParams }: PageProps<"/settings/ai">) {
  return (
    <>
      <PageHeader title="Settings" description="Your organization, its companies, members and permissions." />
      <SettingsTabs active="ai" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <AiSettings searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function AiSettings({ searchParams }: { searchParams: PageProps<"/settings/ai">["searchParams"] }) {
  await connection();
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const s = await loadAiSettings(organization);
  const isOwner = hasRole(role, "OWNER");
  const usage = usageSummary(s.rows, new Date());
  const cap = (Number(s.aiMonthlyCapCents) / 100).toFixed(2);
  const capNano = s.aiMonthlyCapCents * 10_000_000n;
  const share = capNano > 0n ? Number((usage.spentNano * 1000n) / capNano) / 10 : 100;
  const error = one(params.error);
  const done = one(params.done);

  return (
    <div className="mt-4 flex flex-col gap-4">
      {error ? <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">{error}</p> : null}
      {done ? <p className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200">{done}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <h2 className="font-medium">AI mode</h2>
          <p className="mt-1 text-sm">
            {s.status.on ? (
              <><span className="font-medium text-green-700 dark:text-green-400">On.</span> Using {s.status.model}.</>
            ) : (
              aiOffReason(s.status.why)
            )}
          </p>
          <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
            Without AI mode everything still works: Ask Augustan answers with its built-in rules, the Review queue uses rules, and PDF bills are read free.
            AI mode adds plain-English answers to questions the rules can&apos;t place, category suggestions for bank lines, and reading bill photos.
          </p>
          <h3 className="mt-4 text-sm font-medium">What is sent to the AI (Anthropic&apos;s Claude API)</h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-zinc-600 dark:text-zinc-400">
            <li>Questions typed in Ask Augustan, and the figures from your books the AI looks up to answer them: totals, dates, and the names of shops, vendors and customers.</li>
            <li>For suggestions: bank and card lines waiting in the Review queue (date, amount, description) and your account and shop names.</li>
            <li>Bill photos and scans you upload to be read.</li>
            <li>When someone asks about hours or labor: staff names with their hours, and (for admins and owners) wage totals.</li>
            <li>Never: Social Security numbers, tax IDs, bank account numbers or passwords.</li>
          </ul>
          <p className="mt-2 text-xs text-zinc-500">
            Anthropic doesn&apos;t use data sent through its API to train its models. Answers are labelled &quot;AI answer&quot;, and the AI can only read and
            calculate: it never records anything.
          </p>
          {s.aiConsentAt ? (
            <p className="mt-3 text-sm">
              Allowed by {s.consentByName ?? "an owner"} on {s.aiConsentAt.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}.
            </p>
          ) : null}
          {isOwner ? (
            s.aiConsentAt ? (
              <form action={setAiConsentAction} className="mt-3">
                <input type="hidden" name="on" value="no" />
                <button className="rounded-md border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700">Turn AI mode off</button>
              </form>
            ) : (
              <form action={setAiConsentAction} className="mt-3 flex flex-col gap-2">
                <input type="hidden" name="on" value="yes" />
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="agree" className="mt-1" />
                  <span>As an owner, I agree to send the information listed above to Anthropic&apos;s Claude API so Augustan can answer with AI.</span>
                </label>
                <div><button className="rounded-md bg-[#1e6bff] px-4 py-2 text-sm font-medium text-white">Allow AI mode</button></div>
              </form>
            )
          ) : (
            <p className="mt-3 text-xs text-zinc-500">Only an owner can turn AI mode on or off.</p>
          )}
          {!s.keySet ? (
            <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
              The server has no Claude API key yet, so AI mode stays off even when allowed. The key goes in the hosting settings (ANTHROPIC_API_KEY), never on this page.
            </p>
          ) : null}
        </section>

        <section className={card}>
          <h2 className="font-medium">Spending</h2>
          <p className="mt-2 text-3xl font-semibold tabular-nums">{formatNano(usage.spentNano)}</p>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">this month, of a ${cap} limit ({share.toFixed(1)}%)</p>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800" aria-hidden>
            <div className={`h-full rounded-full ${share >= 100 ? "bg-red-600" : share >= 80 ? "bg-amber-500" : "bg-[#1e6bff]"}`} style={{ width: `${Math.min(100, share)}%` }} />
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            When the month&apos;s spending reaches the limit, AI mode pauses until the 1st and the free rules answer instead. Costs are worked out from Anthropic&apos;s
            price list; the real bill can be a little lower (cached prompts cost less).
          </p>
          {isOwner ? (
            <form action={setAiCapAction} className="mt-3 flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm">
                Monthly limit ($)
                <input name="cap" defaultValue={cap} inputMode="decimal" className="w-28 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
              </label>
              <button className="rounded-md border border-zinc-300 px-4 py-2 text-sm dark:border-zinc-700">Save limit</button>
            </form>
          ) : null}
          <h3 className="mt-5 text-sm font-medium">This month by feature</h3>
          {usage.features.length === 0 ? (
            <p className="mt-1 text-sm text-zinc-600">No AI used this month.</p>
          ) : (
            <table className="mt-1 w-full text-sm">
              <tbody>
                {usage.features.map((f) => (
                  <tr key={f.feature} className="border-t border-zinc-100 dark:border-zinc-800">
                    <td className="py-1.5">{featureLabel[f.feature] ?? f.feature}</td>
                    <td className="text-right text-zinc-500">{f.calls} {f.calls === 1 ? "call" : "calls"}</td>
                    <td className="text-right tabular-nums">{formatNano(f.costNano)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <h3 className="mt-5 text-sm font-medium">Last 6 months</h3>
          <table className="mt-1 w-full text-sm">
            <tbody>
              {usage.months.map((m) => (
                <tr key={m.month} className="border-t border-zinc-100 dark:border-zinc-800">
                  <td className="py-1.5">{monthLabel(m.month)}</td>
                  <td className="text-right text-zinc-500">{m.calls} {m.calls === 1 ? "call" : "calls"}</td>
                  <td className="text-right tabular-nums">{formatNano(m.costNano)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
