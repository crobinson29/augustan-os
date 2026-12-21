import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { simpleValues, whyNotEditable } from "@/modules/finance/corrections";
import { RECONCILED_MESSAGE } from "@/modules/finance/reconcile";
import { formatEntryNumber, toDateInput } from "@/modules/finance/journal";
import { EditForm } from "./edit-form";

export default function EditEntryPage({ params }: PageProps<"/transactions/[id]/edit">) {
  return (
    <>
      <PageHeader title="Edit transaction" description="Change the date, description, amounts, accounts or shop." />
      <Suspense fallback={<p className="mt-6 text-sm text-muted">Loading…</p>}>
        <EditView params={params} />
      </Suspense>
    </>
  );
}

/** Cents as typed text for a form box: 12550n → "125.50"; 0 → "". */
const asText = (cents: bigint) => (cents === 0n ? "" : `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`);

async function EditView({ params }: { params: PageProps<"/transactions/[id]/edit">["params"] }) {
  const { organization, role } = await requireMember();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  // Only entries in the signed-in user's own organization.
  const entry = await db.journalEntry.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: {
      lines: { orderBy: { position: "asc" } },
      reversedBy: { select: { id: true } },
      correctedBy: { select: { id: true } },
      entity: { include: { locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }] } } },
    },
  });
  if (!entry) notFound();
  const back = `/transactions/${entry.id}`;

  const why = !hasRole(role, "MEMBER")
    ? "Your role can view transactions but not change them."
    : ((await db.reconciliationLine.count({ where: { journalLine: { entryId: entry.id }, reconciliation: { status: "FINISHED" } } })) > 0
      ? RECONCILED_MESSAGE
      : whyNotEditable({ kind: entry.kind, reversed: entry.reversedBy !== null, corrected: entry.correctedBy !== null }));
  if (why) {
    return (
      <div className="mt-6 flex flex-col gap-3 text-sm">
        <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-warn">
          {why}
        </p>
        <Link href={back} className="text-accent hover:underline">
          Back to {formatEntryNumber(entry.number)}
        </Link>
      </div>
    );
  }

  const accounts = await db.ledgerAccount.findMany({
    where: { entityId: entry.entityId, archivedAt: null },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, type: true },
  });
  const simple = simpleValues(entry.kind, entry.lines);

  return (
    <div className="mt-6 max-w-4xl rounded-[10px] border border-line bg-panel p-4">
      <p className="mb-4 text-sm text-muted">
        Editing{" "}
        <Link href={back} className="text-accent hover:underline">
          {formatEntryNumber(entry.number)}
        </Link>{" "}
        · {entry.entity.legalName ?? entry.entity.name}
      </p>
      <EditForm
        entryId={entry.id}
        backHref={back}
        currency={entry.currency}
        date={toDateInput(entry.date)}
        memo={entry.memo}
        simple={
          simple
            ? {
                kind: entry.kind as "MONEY_IN" | "MONEY_OUT" | "TRANSFER",
                amount: asText(simple.amount),
                accountA: simple.accountA,
                accountB: simple.accountB,
                locationId: simple.locationId ?? "",
              }
            : null
        }
        lines={entry.lines.map((l) => ({ accountId: l.accountId, locationId: l.locationId ?? "", debit: asText(l.debit), credit: asText(l.credit) }))}
        accounts={accounts}
        locations={entry.entity.locations.map((l) => ({ id: l.id, name: l.name, code: l.code }))}
      />
    </div>
  );
}
