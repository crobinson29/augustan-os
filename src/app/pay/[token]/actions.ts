"use server";

import { redirect } from "next/navigation";
import { startCheckout } from "@/modules/operations/pay-link-data";
import { isPayToken } from "@/modules/operations/pay-links";

/**
 * The customer's "Pay by card" button: opens Stripe's payment page for the balance due. Public, like
 * the page: the pay link's code is the only key, and it can only start paying that one invoice.
 */
export async function payAction(form: FormData) {
  const token = String(form.get("token") ?? "");
  if (!isPayToken(token)) redirect("/");
  const r = await startCheckout(token);
  if ("error" in r) redirect(`/pay/${token}?${new URLSearchParams({ error: r.error })}`);
  redirect(r.url);
}
