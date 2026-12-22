"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { portalUrl, startCheckout } from "@/modules/billing/billing-data";
import { StripeError } from "@/modules/billing/stripe-client";

/** This site's address for Stripe to send people back to. */
async function origin(): Promise<string> {
  const configured = process.env.BETTER_AUTH_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}

/** Stripe's own refusals are shown; anything else is a real error (the error page, no details). */
const failed = (e: unknown): { error: string } => {
  if (e instanceof StripeError) return { error: `Stripe refused: ${e.message}` };
  throw e;
};

/** Choose plan → Stripe Checkout for one division (owners only). */
export async function subscribeAction(form: FormData) {
  const ctx = await requireRole("OWNER");
  const result = await startCheckout(ctx, String(form.get("divisionId") ?? ""), await origin()).catch(failed);
  if ("error" in result) redirect(`/plans?${new URLSearchParams({ error: result.error })}`);
  redirect(result.url);
}

/** Settings → Billing → Manage billing: Stripe's customer portal (owners only). */
export async function manageBillingAction() {
  const ctx = await requireRole("OWNER");
  const result = await portalUrl(ctx, `${await origin()}/settings/billing`).catch(failed);
  if ("error" in result) redirect(`/settings/billing?${new URLSearchParams({ error: result.error })}`);
  redirect(result.url);
}
