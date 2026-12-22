import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { assetChoices } from "@/modules/finance/asset-data";
import { one } from "../../inventory/shared";
import { AssetForm } from "../asset-form";

export default function Page({ searchParams }: PageProps<"/assets/new">) {
  return (
    <>
      <PageHeader title="Add an asset" description="Something the business owns and uses for more than a year: equipment, a build-out, a vehicle." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <NewAsset searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewAsset({ searchParams }: { searchParams: PageProps<"/assets/new">["searchParams"] }) {
  const { organization } = await requireRole("ADMIN");
  const params = await searchParams;
  const entities = await db.entity.findMany({ where: { organizationId: organization.id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true } });
  const entity = entities.find((e) => e.id === one(params.entity)) ?? entities[0];
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const c = await assetChoices(entity.id);
  return (
    <div className="mt-6 flex flex-col gap-4">
      <p className="text-sm">
        <Link href={`/assets?entity=${entity.id}`} className="text-accent hover:underline">
          ‹ Fixed assets
        </Link>
      </p>
      <AssetForm
        entityId={entity.id}
        values={{ assetAccountId: c.defaults.asset, accumAccountId: c.defaults.accum, expenseAccountId: c.defaults.expense }}
        accounts={{ fixed: c.fixed, expenses: c.expenses }}
        shops={c.shops}
        locked={false}
      />
    </div>
  );
}
