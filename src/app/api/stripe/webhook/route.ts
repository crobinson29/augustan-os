import { verifyStripeSignature } from "@/modules/billing/billing";
import { handleStripeEvent } from "@/modules/billing/billing-data";
import { stripeClient } from "@/modules/billing/stripe-client";

/**
 * Stripe tells us here when a subscription starts, renews, fails to pay or is canceled. No one is
 * signed in: every request must carry Stripe's signature made with STRIPE_WEBHOOK_SECRET (the
 * endpoint's signing secret from the Stripe dashboard), not older than five minutes; anything
 * else gets 400. The subscription itself is then read back from Stripe, so only Stripe's own
 * record of it is saved (src/modules/billing/billing-data.ts).
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  const client = stripeClient();
  if (!secret || !client) return new Response("Billing is not set up", { status: 400 });
  const body = await request.text();
  if (!verifyStripeSignature(body, request.headers.get("stripe-signature"), secret, Math.floor(Date.now() / 1000))) {
    return new Response("Bad signature", { status: 400 });
  }
  let event: { id: string; type: string; data: { object: Record<string, unknown> } };
  try {
    event = JSON.parse(body);
    if (typeof event.id !== "string" || typeof event.type !== "string" || typeof event.data?.object !== "object") throw new Error();
  } catch {
    return new Response("Bad event", { status: 400 });
  }
  try {
    const result = await handleStripeEvent(client, event);
    return Response.json({ received: true, result });
  } catch (e) {
    // 500 makes Stripe send it again later.
    console.error("Stripe webhook failed", event.type, e instanceof Error ? e.message : e);
    return new Response("Could not handle the event", { status: 500 });
  }
}
