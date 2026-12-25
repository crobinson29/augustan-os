"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { setAiCap, setAiConsent } from "@/modules/finance/ai-usage-data";

/** Owners turn AI mode on (agreeing to send this organization's data to the Claude API) or off. */
export async function setAiConsentAction(form: FormData) {
  const ctx = await requireRole("OWNER");
  const on = form.get("on") === "yes";
  if (on && form.get("agree") !== "on") redirect(`/settings/ai?${new URLSearchParams({ error: "Tick the box to agree first." })}`);
  await setAiConsent(ctx, on);
  redirect(`/settings/ai?${new URLSearchParams({ done: on ? "AI mode is allowed for this organization." : "AI mode is off for this organization." })}`);
}

/** Owners set the monthly AI spending limit. */
export async function setAiCapAction(form: FormData) {
  const ctx = await requireRole("OWNER");
  const r = await setAiCap(ctx, String(form.get("cap") ?? ""));
  if ("error" in r) redirect(`/settings/ai?${new URLSearchParams({ error: r.error })}`);
  redirect(`/settings/ai?${new URLSearchParams({ done: "Monthly limit saved." })}`);
}
