import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { money, toDecimalString } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { assetChoices, loadAsset } from "@/modules/finance/asset-data";
import { AssetForm } from "../../asset-form";
import { methodValue } from "@/modules/finance/assets";

export default function Page({ params }: PageProps<"/assets/[id]/edit">) {
  return (
    <>
      <PageHeader title="Change an asset" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EditAsset params={params} />
      </Suspense>
    </>
  );
}

async function EditAsset({ params }: { params: PageProps<"/assets/[id]/edit">["params"] }) {
  const { organization } = await requireRole("ADMIN");
  const { id } = await params;
  const data = await loadAsset(organization.id, id, new Date().toISOString().slice(0, 10));
  if (!data) notFound();
  const { asset, terms, locked } = data;
  const c = await assetChoices(asset.entityId);
  const dec = (v: bigint) => (v === 0n ? "" : toDecimalString(money(v, asset.entity.currency)));
  return (
    <div className="mt-6 flex flex-col gap-4">
      <p className="text-sm">
        <Link href={`/assets/${asset.id}`} className="text-accent hover:underline">
          ‹ {asset.name}
        </Link>
      </p>
      <AssetForm
        entityId={asset.entityId}
        assetId={asset.id}
        values={{
          name: asset.name,
          note: asset.note,
          location: asset.locationId ?? "",
          cost: dec(asset.cost),
          salvage: dec(asset.salvage),
          lifeYears: String(Math.floor(asset.lifeMonths / 12)),
          lifeMonths: String(asset.lifeMonths % 12),
          inService: terms.inServiceMonth,
          start: terms.startMonth === terms.inServiceMonth ? "" : terms.startMonth,
          before: dec(asset.before),
          assetAccountId: asset.assetAccountId,
          accumAccountId: asset.accumAccountId,
          expenseAccountId: asset.expenseAccountId,
          method: methodValue(terms),
        }}
        accounts={{ fixed: c.fixed, expenses: c.expenses }}
        shops={c.shops}
        locked={locked}
      />
    </div>
  );
}
