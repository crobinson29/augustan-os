"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError } from "@/modules/finance/post-entry";
import { payBills } from "@/modules/operations/bill-pay-data";

/** "Pay selected": pays each ticked bill in full (members and up). */
export async function payBillsAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entity") ?? ""), organizationId: ctx.organization.id },
    select: { id: true, currency: true },
  });
  if (!entity) redirect("/bills/pay");
  const back = (key: "error" | "done", text: string) => redirect(`/bills/pay?${new URLSearchParams({ entity: entity.id, [key]: text })}`);
  const date = parseEntryDate(String(form.get("date") ?? ""));
  if (!date) back("error", "Enter the payment date.");
  let result: { count: number; total: bigint };
  try {
    result = await payBills({
      organizationId: ctx.organization.id,
      entityId: entity.id,
      billIds: form.getAll("bill").map(String),
      accountId: String(form.get("account") ?? ""),
      date: date!,
      actorId: ctx.user.id,
    });
  } catch (e) {
    if (e instanceof PostingError) back("error", e.message);
    throw e;
  }
  back("done", `Paid ${result!.count} bill${result!.count === 1 ? "" : "s"}, ${formatMoney(money(result!.total, entity.currency))} in all.`);
}
