import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { contactRole } from "@/modules/operations/contacts";
import { billAccounts } from "./bill-accounts";
import { ContactForm } from "./contact-form";

export default function CustomersPage({ searchParams }: PageProps<"/customers">) {
  return (
    <>
      <PageHeader title="Customers & vendors" description="The people and companies you sell to and buy from." />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <ContactList searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const filters = [
  { key: "all", label: "All" },
  { key: "customers", label: "Customers" },
  { key: "vendors", label: "Vendors" },
  { key: "archived", label: "Archived" },
] as const;

async function ContactList({ searchParams }: { searchParams: PageProps<"/customers">["searchParams"] }) {
  const { organization, role } = await requireMember();
  const params = await searchParams;
  const show = filters.find((f) => f.key === params.show)?.key ?? "all";
  const q = (Array.isArray(params.q) ? params.q[0] : params.q)?.trim() ?? "";

  const contacts = await db.contact.findMany({
    where: {
      organizationId: organization.id,
      archivedAt: show === "archived" ? { not: null } : null,
      ...(show === "customers" ? { isCustomer: true } : show === "vendors" ? { isVendor: true } : {}),
      ...(q ? { name: { contains: q, mode: "insensitive" as const } } : {}),
    },
    orderBy: { name: "asc" },
    take: 500,
  });
  // What each one owes you (open invoices) and what you owe them (open bills).
  const open = await db.invoice.groupBy({
    by: ["contactId", "kind"],
    where: { contactId: { in: contacts.map((c) => c.id) }, status: "OPEN" },
    _sum: { total: true, amountPaid: true },
  });
  const owed = (id: string, kind: "INVOICE" | "BILL") => {
    const row = open.find((o) => o.contactId === id && o.kind === kind);
    return row ? (row._sum.total ?? 0n) - (row._sum.amountPaid ?? 0n) : 0n;
  };
  const currency = organization.baseCurrency;
  const fmt = (n: bigint) => (n === 0n ? "–" : formatMoney(money(n, currency)));
  const canEdit = hasRole(role, "MEMBER");

  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_24rem]">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Show" className="flex gap-2 text-sm">
            {filters.map((f) => (
              <Link
                key={f.key}
                href={`/customers?show=${f.key}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                aria-current={f.key === show ? "page" : undefined}
                className={`rounded-md border px-3 py-1 ${f.key === show ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900" : "border-zinc-300 dark:border-zinc-700"}`}
              >
                {f.label}
              </Link>
            ))}
            <Link href="/customers/1099" className="rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700">1099 list</Link>
          </nav>
          <form className="flex gap-2 text-sm">
            <input type="hidden" name="show" value={show} />
            <label className="sr-only" htmlFor="contact-search">
              Search by name
            </label>
            <input id="contact-search" name="q" defaultValue={q} placeholder="Search by name" className="rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700 dark:bg-zinc-900" />
            <button className="rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700">Search</button>
          </form>
        </div>
        <section className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <table className="w-full text-sm">
            <thead className="text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-2 text-left font-medium">Name</th>
                <th className="py-2 pr-4 text-left font-medium">Type</th>
                <th className="py-2 pr-4 text-left font-medium">Contact</th>
                <th className="py-2 pr-4 text-right font-medium">Owes you</th>
                <th className="py-2 pr-4 text-right font-medium">You owe</th>
              </tr>
            </thead>
            <tbody>
              {contacts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-4 text-zinc-500">
                    {q ? `No one called "${q}".` : show === "archived" ? "No archived contacts." : "No customers or vendors yet. Add one on the right."}
                  </td>
                </tr>
              ) : null}
              {contacts.map((c) => (
                <tr key={c.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="px-4 py-2">
                    <Link href={`/customers/${c.id}`} className="font-medium underline-offset-2 hover:underline">
                      {c.name}
                    </Link>
                  </td>
                  <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">{contactRole(c)}</td>
                  <td className="py-2 pr-4 text-zinc-600 dark:text-zinc-400">{c.email ?? c.phone ?? ""}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{fmt(owed(c.id, "INVOICE"))}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{fmt(owed(c.id, "BILL"))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <p className="text-xs text-zinc-500">
          Amounts are what&apos;s still unpaid on recorded invoices and bills. See all of them in{" "}
          <Link href="/invoices" className="underline">
            Invoices
          </Link>{" "}
          and{" "}
          <Link href="/bills" className="underline">
            Bills
          </Link>
          .
        </p>
      </div>
      {canEdit ? (
        <section className="h-fit rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-3 font-semibold">Add a customer or vendor</h2>
          <ContactForm accounts={await billAccounts(organization.id)} />
        </section>
      ) : null}
    </div>
  );
}
