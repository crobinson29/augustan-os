"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { inviteStaff, setStaffApp, signOutStaffPhones } from "@/modules/scheduling/staff-auth-data";

// Schedule → Staff app: admins and owners turn it on, email sign-in links and sign phones out.

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

function back(key: "error" | "done", message: string): never {
  redirect(`/schedule/staff-app?${new URLSearchParams({ [key]: message })}`);
}

export async function setStaffAppAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const on = text(form, "enabled") === "on";
  await setStaffApp(ctx, on);
  back("done", on ? "The staff app is on. Email sign-in links below." : "The staff app is off: staff phones can no longer open it.");
}

export async function inviteStaffAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = text(form, "employee");
  const r = await inviteStaff(ctx, /^[0-9a-f-]{36}$/.test(id) ? id : null);
  if ("error" in r) back("error", r.error);
  back("done", r.message);
}

export async function signOutStaffAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const r = await signOutStaffPhones(ctx, text(form, "employee"));
  if ("error" in r) back("error", r.error);
  back("done", r.message);
}
