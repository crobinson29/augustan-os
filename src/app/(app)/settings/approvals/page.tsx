// Settings → Approvals: whether entries typed in by hand (and edits of entries) must be
// approved by an admin or owner other than the person who typed them. Off by default.
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money, toDecimalString } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { whyNotRequireApproval } from "@/modules/finance/approvals";
import { SettingsTabs } from "../settings-tabs";
import { saveApprovalAction } from "./actions";

export default function ApprovalSettingsPage({ searchParams }: PageProps<"/settings/approvals">) {
  return (
    <>
      <PageHeader title="Settings" description="Your organization, its companies, members and permissions." />
      <SettingsTabs active="approvals" />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <ApprovalSettings searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function ApprovalSettings({ searchParams }: { searchParams: PageProps<"/settings/approvals">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const canChange = hasRole(role, "ADMIN");
  const [entities, approvers] = await Promise.all([
    db.entity.findMany({
      where: { organizationId: organization.id, archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true, currency: true, approvalRequired: true, approvalMinAmount: true, billApprovalRequired: true },
    }),
    db.membership.count({ where: { organizationId: organization.id, role: { in: ["OWNER", "ADMIN"] } } }),
  ]);
  if (entities.length === 0) return <p className="mt-6 text-sm text-muted">No companies yet.</p>;
  const error = one(params.error);
  const done = one(params.done);
  const tooFew = whyNotRequireApproval(approvers);

  return (
    <div className="mt-4 flex flex-col gap-4">
      <p className="max-w-2xl text-sm text-muted">
        With approval on, money in, money out, transfers and journal entries typed in by hand, and edits of
        transactions, wait on{" "}
        <Link href="/transactions/approvals" className="text-accent hover:underline">Waiting for approval</Link>{" "}
        until an admin or owner other than the person who typed them approves. Imports, invoices, bills and
        payroll are not affected.
      </p>
      {error ? <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p> : null}
      {done ? <p role="status" className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good">{done}</p> : null}
      {entities.map((e) => (
        <section key={e.id} className="rounded-[10px] border border-line bg-panel p-5">
          <h2 className="text-base font-semibold text-ink">{e.name}</h2>
          {canChange ? (
            <form action={saveApprovalAction} className="mt-3 flex flex-col gap-3 text-sm">
              <input type="hidden" name="entityId" value={e.id} />
              <label className="flex items-center gap-2">
                <input type="checkbox" name="required" defaultChecked={e.approvalRequired} />
                Typed-in entries need approval
              </label>
              <label className="flex flex-wrap items-center gap-2">
                Only entries of at least
                <input
                  name="minAmount"
                  inputMode="decimal"
                  defaultValue={e.approvalMinAmount > 0n ? toDecimalString(money(e.approvalMinAmount, e.currency)) : ""}
                  placeholder="0.00"
                  className="w-28 rounded-md border border-line bg-transparent px-2 py-1"
                />
                <span className="text-muted">(blank = every entry)</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="billsRequired" defaultChecked={e.billApprovalRequired} />
                Bills need approval (the person who enters a bill can&apos;t record it)
              </label>
              {tooFew && !e.approvalRequired && !e.billApprovalRequired ? <p className="text-warn">{tooFew}</p> : null}
              <div>
                <button className="rounded-md bg-accent px-3 py-1.5 font-medium text-white hover:opacity-90">Save</button>
              </div>
            </form>
          ) : (
            <p className="mt-2 text-sm text-muted">
              {e.approvalRequired
                ? `Typed-in entries${e.approvalMinAmount > 0n ? ` of ${formatMoney(money(e.approvalMinAmount, e.currency))} or more` : ""} need approval.`
                : "Typed-in entries go straight into the books."}{" "}
              {e.billApprovalRequired ? "Bills need approval. " : ""}
              Only admins and owners can change this.
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
