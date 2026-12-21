"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { isMonth, monthLabel } from "@/modules/finance/month-close";
import {
  addTemplate,
  closeMonth,
  removeTemplate,
  reopenMonth,
  setTaskDone,
  startMonth,
} from "@/modules/finance/month-close-data";
import { PostingError } from "@/modules/finance/post-entry";

function page(form: FormData, extra: Record<string, string>): never {
  const q = new URLSearchParams({ entity: String(form.get("entityId") ?? ""), ...extra });
  const month = String(form.get("month") ?? "");
  if (isMonth(month) && !extra.month) q.set("month", month);
  redirect(`/accounts/month-end?${q}`);
}

async function attempt(form: FormData, work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    if (error instanceof PostingError) page(form, { error: error.message });
    throw error;
  }
}

/** Starts the checklist for a month (members and above). */
export async function startMonthAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const month = String(form.get("month") ?? "");
  if (!isMonth(month)) page(form, { error: "Choose a month." });
  await attempt(form, async () => {
    await startMonth(ctx, String(form.get("entityId") ?? ""), month);
  });
  page(form, {});
}

/** Ticks or unticks a task (members and above). */
export async function toggleTaskAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  await attempt(form, () => setTaskDone(ctx, String(form.get("taskId") ?? ""), form.get("done") === "1"));
  page(form, {});
}

/** Closes the month and locks the books through its last day (admins and owners). */
export async function closeMonthAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  let month = "";
  await attempt(form, async () => {
    month = await closeMonth(ctx, String(form.get("closeId") ?? ""));
  });
  page(form, { done: `${monthLabel(month)} is closed. Nothing dated on or before its last day can be recorded or changed now.` });
}

/** Reopens the newest closed month (owners only). */
export async function reopenMonthAction(form: FormData): Promise<void> {
  const ctx = await requireRole("OWNER");
  let month = "";
  await attempt(form, async () => {
    month = await reopenMonth(ctx, String(form.get("closeId") ?? ""));
  });
  page(form, { month, done: `${monthLabel(month)} is open again.` });
}

/** Adds a task to the company's list (admins and owners). */
export async function addTemplateAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  await attempt(form, () => addTemplate(ctx, String(form.get("entityId") ?? ""), String(form.get("title") ?? "")));
  page(form, { done: "Task added. It appears on months started from now on." });
}

/** Removes a task from the company's list (admins and owners). */
export async function removeTemplateAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  await attempt(form, () => removeTemplate(ctx, String(form.get("templateId") ?? "")));
  page(form, { done: "Task removed from the list for months started from now on." });
}
