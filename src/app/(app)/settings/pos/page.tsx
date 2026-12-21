// Settings → POS Connection: link the organization's Toast account so each shop's daily sales
// come in by themselves (button or nightly). Moved here from Transactions → Import.
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toastConnectionInfo, toastSettingsFor } from "@/modules/finance/toast-sync";
import { SettingsTabs } from "../settings-tabs";
import { ToastPanel } from "./toast-panel";

// Each request (a backfill chunk, a fetch) may run this long: within Vercel Hobby's limit.
export const maxDuration = 60;

export default function PosConnectionPage({ searchParams }: PageProps<"/settings/pos">) {
  return (
    <>
      <PageHeader
        title="Settings"
        description="Your organization, its companies, members and permissions."
      />
      <SettingsTabs active="pos" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <PosConnection searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function PosConnection({ searchParams }: { searchParams: PageProps<"/settings/pos">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "MEMBER")) {
    return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t change the POS connection. Ask an admin or owner to change your role.</p>;
  }
  const params = await searchParams;
  const asked = Array.isArray(params.entity) ? params.entity[0] : params.entity;

  const entities = await db.entity.findMany({
    where: { organizationId: organization.id, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      locations: {
        where: { archivedAt: null },
        orderBy: [{ code: "asc" }, { name: "asc" }],
        select: { id: true, name: true, toastGuid: true },
      },
    },
  });
  if (entities.length === 0) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const entity = entities.find((e) => e.id === asked) ?? entities[0];

  // This organization's saved connection (never the ID or secret themselves).
  const [info, settings] = await Promise.all([toastConnectionInfo(organization.id), toastSettingsFor(organization.id)]);
  const connection = info
    ? { provider: info.provider, apiHost: info.apiHost, clientIdHint: info.clientIdHint, timeZone: info.timeZone, updatedAt: info.updatedAt.toISOString().slice(0, 10) }
    : null;

  return (
    <div className="mt-4 flex flex-col gap-4">
      <p className="text-sm text-zinc-600">
        Connect your POS so each shop&apos;s daily sales come in by themselves. Files from any POS can
        still be imported on{" "}
        <Link href="/transactions/import?type=pos" className="underline">
          Transactions → Import
        </Link>
        .
      </p>
      {entities.length > 1 ? (
        <p className="text-sm text-zinc-600">
          Shops of <strong>{entity.legalName ?? entity.name}</strong>.{" "}
          {entities
            .filter((e) => e.id !== entity.id)
            .map((e) => (
              <Link key={e.id} href={`/settings/pos?entity=${e.id}`} className="mr-2 underline">
                Switch to {e.name}
              </Link>
            ))}
        </p>
      ) : null}
      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <ToastPanel
          entityId={entity.id}
          shops={entity.locations}
          connection={connection}
          setupProblem={"problem" in settings ? settings.problem : null}
          isAdmin={hasRole(role, "ADMIN")}
          nightly={Boolean(process.env.CRON_SECRET)}
          organizationName={organization.name}
        />
      </section>
    </div>
  );
}
