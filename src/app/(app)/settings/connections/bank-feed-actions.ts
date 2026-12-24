"use server";

import { connection } from "next/server";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { connectBankFeed, disconnectBankFeed, fetchBankFeed, feedSummary, mapFeedAccount } from "@/modules/bookkeeping/bank-feed-data";

// Settings → Connections → Bank feed (SimpleFIN). Connecting, matching accounts and disconnecting are for
// admins and owners; members may fetch now (from here or the Review queue).

const back = (form: FormData, key: "error" | "done", message: string): never => {
  const entity = String(form.get("entityId") ?? "");
  if (form.get("from") === "review") redirect(`/bookkeeping/review?${new URLSearchParams({ entity, [key]: message })}`);
  redirect(`/settings/connections?${new URLSearchParams({ entity, [key]: message })}#bank-feed`);
};

export async function connectBankFeedAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const r = await connectBankFeed(ctx, String(form.get("entityId") ?? ""), String(form.get("token") ?? ""));
  if ("error" in r) return back(form, "error", r.error);
  back(form, "done", r.done);
}

export async function mapBankFeedAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const ledger = String(form.get("ledgerAccountId") ?? "");
  const r = await mapFeedAccount(ctx, String(form.get("entityId") ?? ""), String(form.get("feedAccountId") ?? ""), ledger || null);
  if ("error" in r) return back(form, "error", r.error);
  back(form, "done", r.done);
}

export async function fetchBankFeedAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  await connection();
  const today = new Date().toISOString().slice(0, 10);
  const r = await fetchBankFeed(ctx.organization.id, String(form.get("entityId") ?? ""), ctx.user.id, today);
  back(form, "error" in r ? "error" : "done", feedSummary(r));
}

export async function disconnectBankFeedAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  await disconnectBankFeed(ctx, String(form.get("entityId") ?? ""));
  back(form, "done", "Bank feed disconnected. Lines already in the Review queue stay there. To stop SimpleFIN too, disable the token at SimpleFIN Bridge.");
}
