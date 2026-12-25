"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { discardScan, draftFromScan, scanBill, ScanError } from "@/modules/operations/bill-scan-data";

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

/** Uploads a bill (PDF or photo) and reads it; then the review screen (members). */
export async function scanBillAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const file = form.get("file");
  const entity = text(form, "entity");
  if (!(file instanceof File) || file.size === 0) redirect(`/bills/scan?${new URLSearchParams({ entity, error: "Choose the bill's file (PDF or photo)." })}`);
  const r = await scanBill(ctx, file as File, entity);
  if ("error" in r) redirect(`/bills/scan?${new URLSearchParams({ entity, error: r.error })}`);
  redirect(`/bills/scan?doc=${"id" in r ? r.id : ""}`);
}

/** Makes a draft bill from the checked fields (members). */
export async function draftFromScanAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const doc = text(form, "doc");
  let billId: string;
  try {
    billId = await draftFromScan(ctx, doc, {
      contactId: text(form, "contactId"),
      newVendor: text(form, "newVendor"),
      reference: text(form, "reference"),
      issueDate: text(form, "issueDate"),
      dueDate: text(form, "dueDate"),
      total: text(form, "total"),
      accountId: text(form, "accountId"),
      locationId: text(form, "locationId"),
      description: text(form, "description"),
    });
  } catch (e) {
    if (e instanceof ScanError) redirect(`/bills/scan?${new URLSearchParams({ doc, error: e.message })}`);
    throw e;
  }
  redirect(`/bills/${billId}`);
}

/** Deletes a read bill and its file (members). */
export async function discardScanAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  try {
    await discardScan(ctx, text(form, "doc"));
  } catch (e) {
    if (e instanceof ScanError) redirect(`/bills/scan?${new URLSearchParams({ error: e.message })}`);
    throw e;
  }
  redirect(`/bills/scan?${new URLSearchParams({ done: "Deleted." })}`);
}
