"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clearStaffCookie, requireStaff, setStaffCookie } from "@/lib/staff-session";
import { redeemStaffLink, requestStaffLink } from "@/modules/scheduling/staff-auth-data";
import { offerAs, takeAs, withdrawAs } from "@/modules/scheduling/swap-data";

// The staff app's actions. Asking for a link and using one are the only ones without a staff
// session (that is how a session starts); everything else starts with requireStaff() and acts
// only as that person, in their own company.

export type StaffFormState = { error?: string; message?: string } | null;

const text = (form: FormData, k: string, max = 200) => String(form.get(k) ?? "").slice(0, max);
const ID = /^[0-9a-f-]{36}$/;

export async function requestLinkAction(_prev: StaffFormState, form: FormData): Promise<StaffFormState> {
  await requestStaffLink(text(form, "email"));
  return { message: "If that email is on the staff list where the staff app is on, a sign-in link is on its way. It works for 30 minutes." };
}

export async function redeemLinkAction(_prev: StaffFormState, form: FormData): Promise<StaffFormState> {
  const r = await redeemStaffLink(text(form, "token", 100));
  if ("error" in r) return { error: r.error };
  await setStaffCookie(r.session);
  redirect("/staff");
}

export async function staffSignOutAction() {
  await requireStaff();
  await clearStaffCookie();
  redirect("/staff/sign-in");
}

export async function staffSwapAction(_prev: StaffFormState, form: FormData): Promise<StaffFormState> {
  const staff = await requireStaff();
  const id = text(form, "id", 36);
  const kind = text(form, "kind", 10);
  if (!ID.test(id)) return { error: "Choose a shift." };
  const r = kind === "offer" ? await offerAs(staff, id) : kind === "take" ? await takeAs(staff, id) : kind === "withdraw" ? await withdrawAs(staff, id) : { error: "Choose what to do." };
  if ("error" in r) return r;
  revalidatePath("/staff");
  redirect(`/staff?${new URLSearchParams({ done: r.message })}`);
}
