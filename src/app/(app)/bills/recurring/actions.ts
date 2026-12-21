"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { parseEntryDate } from "@/modules/finance/journal";
import { PostingError } from "@/modules/finance/post-entry";
import { runSummary } from "@/modules/operations/bills";
import { createRecurringBill, deleteRecurringBill, runRecurringBills, setRecurringPaused } from "@/modules/operations/recurring-bills";

const back = (key: "error" | "done", text: string): never => redirect(`/bills/recurring?${new URLSearchParams({ [key]: text })}`);
const today = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
};

async function attempt(work: () => Promise<string>) {
  let message: string;
  try {
    message = await work();
  } catch (e) {
    if (e instanceof PostingError) back("error", e.message);
    throw e;
  }
  back("done", message);
}

export async function createRecurringAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const text = (k: string) => String(form.get(k) ?? "");
  await attempt(async () => {
    const start = parseEntryDate(text("startDate")) ?? today();
    await createRecurringBill(ctx.organization.id, ctx.user.id, {
      entityId: text("entityId"),
      contactId: text("contactId"),
      locationId: text("locationId") || null,
      accountId: text("accountId"),
      description: text("description"),
      amount: text("amount"),
      dayOfMonth: text("dayOfMonth"),
      startDate: start,
      autoRecord: form.get("autoRecord") === "on",
    });
    return "Recurring bill saved.";
  });
}

export async function pauseRecurringAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const pause = form.get("pause") === "yes";
  await attempt(async () => {
    await setRecurringPaused(ctx.organization.id, ctx.user.id, String(form.get("id") ?? ""), pause, today());
    return pause ? "Paused." : "Resumed from today.";
  });
}

export async function deleteRecurringAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  await attempt(async () => {
    await deleteRecurringBill(ctx.organization.id, ctx.user.id, String(form.get("id") ?? ""));
    return "Deleted. Bills it already made are kept.";
  });
}

export async function runRecurringAction(): Promise<void> {
  const ctx = await requireRole("MEMBER");
  await attempt(async () => runSummary(await runRecurringBills(ctx.organization.id, ctx.user.id, today())));
}
