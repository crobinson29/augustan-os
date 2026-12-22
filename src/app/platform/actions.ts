"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { applyNewPrice, deleteCostLine, saveCostLine, saveDivision } from "@/modules/billing/pricing-data";
import { StripeError } from "@/modules/billing/stripe-client";

const s = (form: FormData, k: string) => String(form.get(k) ?? "");
function back(result: { error?: string | null; done?: string }, anchor = ""): never {
  revalidatePath("/platform");
  const q: Record<string, string> = result.error ? { error: result.error } : { done: result.done ?? "Saved." };
  redirect(`/platform?${new URLSearchParams(q)}${anchor}`);
}

export async function saveCostLineAction(form: FormData) {
  const admin = await requirePlatformAdmin();
  const error = await saveCostLine(admin, { id: s(form, "id") || undefined, divisionId: s(form, "divisionId"), kind: s(form, "kind"), label: s(form, "label"), amount: s(form, "amount") });
  back({ error, done: "Cost saved." }, `#${s(form, "slug")}`);
}

export async function deleteCostLineAction(form: FormData) {
  await requirePlatformAdmin();
  await deleteCostLine(s(form, "id"));
  back({ done: "Cost removed." }, `#${s(form, "slug")}`);
}

export async function saveDivisionAction(form: FormData) {
  await requirePlatformAdmin();
  const error = await saveDivision({ id: s(form, "id") || undefined, slug: s(form, "slug"), name: s(form, "name"), description: s(form, "description"), status: s(form, "status"), homePath: s(form, "homePath"), sortOrder: s(form, "sortOrder") });
  back({ error, done: "Division saved." });
}

export async function applyPriceAction(form: FormData) {
  const admin = await requirePlatformAdmin();
  if (s(form, "confirm") !== "yes") back({ error: "Tick the box to confirm the new price." }, `#${s(form, "slug")}`);
  let result: { error: string } | { done: string };
  try {
    result = await applyNewPrice(admin, s(form, "divisionId"), s(form, "cents"));
  } catch (e) {
    if (!(e instanceof StripeError)) throw e;
    result = { error: `Stripe refused: ${e.message}` };
  }
  back(result, `#${s(form, "slug")}`);
}
