"use server";

import { connection } from "next/server";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { recordNecFiling, saveTemplate } from "@/modules/operations/iris-data";

const back = (entity: string, year: string, key: "error" | "done", text: string): never =>
  redirect(`/customers/1099/efile?${new URLSearchParams({ entity, year, [key]: text })}`);

/** Saves the IRIS template's header row, pasted or from the template file (admins and owners). */
export async function saveTemplateAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = String(form.get("entity") ?? "");
  const year = String(form.get("year") ?? "");
  let text = String(form.get("headers") ?? "");
  const file = form.get("file");
  if (file instanceof File && file.size > 0) {
    if (file.size > 1_000_000) back(entity, year, "error", "That file is too big to be the template.");
    text = await file.text();
  }
  const r = await saveTemplate(ctx, text, form.get("dashes") === "on");
  if ("error" in r) back(entity, year, "error", r.error);
  back(entity, year, "done", `Template saved: ${"headers" in r ? r.headers : 0} columns.`);
}

/** Records that the forms were filed in IRIS, with the receipt ID (admins and owners). */
export async function recordFilingAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const entity = String(form.get("entity") ?? "");
  const year = String(form.get("year") ?? "");
  await connection();
  const today = new Date().toISOString().slice(0, 10);
  const r = await recordNecFiling(ctx, entity, Number(year), {
    filedOn: String(form.get("filedOn") ?? ""),
    receiptId: String(form.get("receiptId") ?? ""),
    note: String(form.get("note") ?? ""),
  }, today);
  if ("error" in r) back(entity, year, "error", r.error);
  back(entity, year, "done", "done" in r ? r.done : "");
}
