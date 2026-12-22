/** What the order form and pages need: vendors, shops, items and accounts of one company. */
import { db } from "@/lib/db";
import { toDecimalString, money } from "@/lib/money";
import { vendorPriceMap } from "./vendor-price-data";

export async function orderFormData(organizationId: string, entityId: string, currency: string) {
  const [vendors, shops, items, accounts] = await Promise.all([
    db.contact.findMany({ where: { organizationId, isVendor: true, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true, defaultAccountCode: true } }),
    db.location.findMany({ where: { entityId, archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } }),
    db.inventoryItem.findMany({ where: { entityId, archivedAt: null }, orderBy: { name: "asc" } }),
    db.ledgerAccount.findMany({
      where: { entityId, archivedAt: null, group: { in: ["COST_OF_SALES", "OPERATING_EXPENSE"] } },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
  ]);
  const byCode = new Map(accounts.map((a) => [a.code, a.id]));
  const prices = await vendorPriceMap(organizationId, items.map((i) => i.id));
  return {
    vendors: vendors.map((v) => ({ id: v.id, name: v.name, defaultAccountId: v.defaultAccountCode ? byCode.get(v.defaultAccountCode) ?? null : null })),
    shops,
    items: items.map((i) => ({ id: i.id, label: `${i.name} (${i.countUnit})`, description: `${i.name} (${i.countUnit})`, cost: toDecimalString(money(i.unitCost, currency)), accountId: i.accountId ?? "", vendorId: i.vendorId, prices: Object.fromEntries([...(prices.get(i.id) ?? new Map<string, bigint>())].map(([v, c]) => [v, toDecimalString(money(c, currency))])) })),
    accounts: accounts.map((a) => ({ id: a.id, label: `${a.code} ${a.name}` })),
  };
}
