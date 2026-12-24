"use server";

import { redirect } from "next/navigation";
import { hasRole } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { createVendorFile, saveVendorBank, VendorAchError } from "@/modules/operations/vendor-ach-data";

/** Makes the REAL vendor ACH file (owners; the company's live switch must be on). */
export async function createVendorFileAction(form: FormData) {
  const ctx = await requireRole("OWNER");
  const entity = String(form.get("entity") ?? "");
  const payments = String(form.get("payments") ?? "");
  const back = (key: "error" | "done", text: string, extra: Record<string, string> = {}) => redirect(`/bills/ach?${new URLSearchParams({ entity, payments, [key]: text, ...extra })}`);
  let id: string;
  try {
    id = await createVendorFile({ organizationId: ctx.organization.id, actorId: ctx.user.id, isOwner: hasRole(ctx.role, "OWNER"), entityId: entity, paymentIds: payments.split(",").filter(Boolean).slice(0, 500) });
  } catch (e) {
    if (e instanceof VendorAchError) back("error", e.message);
    throw e;
  }
  back("done", "The ACH file is made. Download it below and upload it to your bank's ACH or business portal.", { file: id! });
}

/** Saves or removes a vendor's bank account (owners). */
export async function saveVendorBankAction(form: FormData) {
  const ctx = await requireRole("OWNER");
  const contactId = String(form.get("contact") ?? "");
  const back = (key: "error" | "done", text: string) => redirect(`/customers/${contactId}?${new URLSearchParams({ [key]: text })}#bank-account`);
  let message: string;
  try {
    message = await saveVendorBank({
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      contactId,
      routing: String(form.get("routing") ?? ""),
      account: String(form.get("account") ?? ""),
      type: String(form.get("type") ?? ""),
      remove: form.get("remove") === "1",
    });
  } catch (e) {
    if (e instanceof VendorAchError) back("error", e.message);
    throw e;
  }
  back("done", message!);
}
