import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { toDateInput } from "@/modules/finance/journal";
import { orderFormData } from "@/modules/purchasing/order-data";
import { card, one, pickEntity } from "../../inventory/shared";
import { OrderForm } from "../order-form";

export default function Page({ searchParams }: PageProps<"/purchasing/new">) {
  return (
    <>
      <PageHeader title="New purchase order" description="What to order from one vendor." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <NewOrder searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function NewOrder({ searchParams }: { searchParams: PageProps<"/purchasing/new">["searchParams"] }) {
  const { organization, role } = await requireMember();
  if (!hasRole(role, "MEMBER")) return <p className="mt-6 text-sm text-zinc-600">Viewers can&apos;t make orders.</p>;
  const params = await searchParams;
  const { entity } = await pickEntity(organization.id, one(params.entity));
  if (!entity) return <p className="mt-6 text-sm text-zinc-600">No companies yet.</p>;
  const data = await orderFormData(organization.id, entity.id, entity.currency);
  return (
    <section className={`mt-6 p-4 ${card}`}>
      <OrderForm
        currency={entity.currency}
        initial={{ id: "", entityId: entity.id, contactId: one(params.vendor), locationId: "", orderDate: toDateInput(new Date()), expectedDate: "", memo: "", lines: [] }}
        {...data}
      />
    </section>
  );
}
