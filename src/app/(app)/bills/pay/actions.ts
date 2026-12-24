"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError } from "@/modules/finance/post-entry";
import { payBills } from "@/modules/operations/bill-pay-data";
import { readCheckNumber } from "@/modules/operations/checks";

/** "Pay selected": pays each ticked bill in full (members and up). */
export async function payBillsAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entity") ?? ""), organizationId: ctx.organization.id },
    select: { id: true, currency: true },
  });
  if (!entity) redirect("/bills/pay");
  const back = (key: "error" | "done", text: string, extra: Record<string, string> = {}) => redirect(`/bills/pay?${new URLSearchParams({ entity: entity.id, [key]: text, ...extra })}`);
  const check = readCheckNumber(String(form.get("firstCheck") ?? ""));
  if ("error" in check) back("error", check.error);
  const firstCheck = "number" in check ? check.number : null;
  const date = parseEntryDate(String(form.get("date") ?? ""));
  if (!date) back("error", "Enter the payment date.");
  let result: Awaited<ReturnType<typeof payBills>>;
  try {
    result = await payBills({
      organizationId: ctx.organization.id,
      entityId: entity.id,
      billIds: form.getAll("bill").map(String),
      accountId: String(form.get("account") ?? ""),
      date: date!,
      actorId: ctx.user.id,
      firstCheck,
    });
  } catch (e) {
    if (e instanceof PostingError) back("error", e.message);
    throw e;
  }
  const r = result!;
  const checks = r.checks ? ` on ${r.checks} check${r.checks === 1 ? "" : "s"}` : "";
  back("done", `Paid ${r.count} bill${r.count === 1 ? "" : "s"}, ${formatMoney(money(r.total, entity.currency))} in all${checks}.`, { paid: r.paymentIds.join(","), ...(r.checks ? { checks: r.paymentIds.join(",") } : {}) });
}
