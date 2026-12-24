"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { AchReturnError, recordReturn, undoReturn, type ReturnTarget } from "@/modules/payroll/ach-return-data";

const back = (entity: string, key: "error" | "done", text: string): never => redirect(`/bank/returns?${new URLSearchParams({ entity, [key]: text })}`);

/** Records a returned direct deposit or vendor payment (admins and owners). */
export async function recordReturnAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = String(form.get("entity") ?? "");
  const kind = String(form.get("kind") ?? "");
  const target: ReturnTarget | null =
    kind === "PAYROLL"
      ? { kind: "PAYROLL", depositEntryId: String(form.get("depositEntryId") ?? "") }
      : kind === "VENDOR"
        ? { kind: "VENDOR", fileId: String(form.get("fileId") ?? ""), contactId: String(form.get("contactId") ?? "") }
        : null;
  if (!target) back(entity, "error", "Choose what came back.");
  let message: string;
  try {
    message = await recordReturn(ctx, {
      entityId: entity,
      target: target!,
      code: String(form.get("code") ?? ""),
      returnedOn: String(form.get("returnedOn") ?? ""),
      bankAccountId: String(form.get("bankAccountId") ?? ""),
      note: String(form.get("note") ?? ""),
    });
  } catch (e) {
    if (e instanceof AchReturnError) back(entity, "error", e.message);
    throw e;
  }
  back(entity, "done", message!);
}

/** Undoes a return entered by mistake (admins and owners). */
export async function undoReturnAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = String(form.get("entity") ?? "");
  let message: string;
  try {
    message = await undoReturn(ctx, String(form.get("returnId") ?? ""), String(form.get("reason") ?? ""));
  } catch (e) {
    if (e instanceof AchReturnError) back(entity, "error", e.message);
    throw e;
  }
  back(entity, "done", message!);
}
