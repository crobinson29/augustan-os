import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { accountGroupLabels } from "@/modules/finance/accounts";
import { AccountForm } from "../account-form";

export default function EditAccountPage({ params }: PageProps<"/accounts/[id]">) {
  return (
    <>
      <PageHeader title="Edit account" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EditAccount params={params} />
      </Suspense>
    </>
  );
}

async function EditAccount({ params }: { params: PageProps<"/accounts/[id]">["params"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "ADMIN")) {
    return (
      <p className="mt-6 text-sm text-zinc-600 dark:text-zinc-400">
        Only admins and owners can edit accounts.{" "}
        <Link href="/accounts" className="underline">
          Back to chart of accounts
        </Link>
      </p>
    );
  }
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  // Only accounts in the signed-in user's own organization.
  const account = await db.ledgerAccount.findFirst({
    where: { id, entity: { organizationId: organization.id } },
    include: { entity: { select: { name: true, legalName: true } } },
  });
  if (!account) notFound();

  return (
    <div className="mt-6 flex max-w-3xl flex-col gap-4">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        {account.entity.legalName ?? account.entity.name} · currently {account.code}{" "}
        {account.name} ({accountGroupLabels[account.group]})
        {account.isSystem ? " · used by Augustan, so its code and type are locked" : ""}
      </p>
      <div className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <AccountForm
          mode="edit"
          account={{
            id: account.id,
            code: account.code,
            name: account.name,
            group: account.group,
            description: account.description,
            isSystem: account.isSystem,
          }}
        />
      </div>
      <Link href={`/accounts?entity=${account.entityId}`} className="text-sm text-zinc-600 underline dark:text-zinc-400">
        Back to chart of accounts
      </Link>
    </div>
  );
}
