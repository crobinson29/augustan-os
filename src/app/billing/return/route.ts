import { redirect } from "next/navigation";
import { requireMember } from "@/lib/session";
import { finishCheckout } from "@/modules/billing/billing-data";

/** Stripe Checkout comes back here after paying: the new subscription is read from Stripe straight
 *  away (the webhook may come a moment later), then Select a division opens. */
export async function GET(request: Request) {
  const ctx = await requireMember();
  const sessionId = new URL(request.url).searchParams.get("session_id") ?? "";
  let name: string | null = null;
  try {
    name = await finishCheckout(ctx, sessionId);
  } catch (e) {
    console.error("Checkout return failed", e instanceof Error ? e.message : e);
  }
  redirect(`/divisions?${new URLSearchParams(name ? { subscribed: name } : { pending: "1" })}`);
}
