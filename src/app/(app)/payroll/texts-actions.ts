"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { saveTextsAsManager } from "@/modules/scheduling/texts-data";

/** Admins and owners record someone's mobile number and that they agreed to schedule texts. */
export async function saveTextsAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = String(form.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/payroll");
  const on = form.get("on") === "on";
  const r = await saveTextsAsManager(ctx, id, { phone: String(form.get("phone") ?? "").slice(0, 40), on });
  const msg: Record<string, string> = "error" in r ? { error: r.error } : { done: r.on ? "Schedule texts are on." : "Schedule texts saved (off)." };
  redirect(`/payroll/employees/${id}?${new URLSearchParams(msg)}#texts`);
}
