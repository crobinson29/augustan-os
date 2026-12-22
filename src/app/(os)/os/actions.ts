"use server";

import { refresh } from "next/cache";
import { requireRole } from "@/lib/session";
import { divisionCards } from "@/modules/billing/billing-data";
import { ChatDocError, sendToFinance, uploadChatDocument } from "@/modules/os/chat-documents";

// The OS home chat's uploads. Questions go to Ask Augustan's `ask` action (with from=os).
// Uploads and sending to Finance change records, so members and above only.

export type ChatState = { error?: string; sent?: string; values?: Record<string, string> };

async function financeOpen(organizationId: string) {
  return (await divisionCards(organizationId)).cards.find((c) => c.slug === "finance")?.access.state === "open";
}

export async function uploadToChat(_prev: ChatState, form: FormData): Promise<ChatState> {
  const ctx = await requireRole("MEMBER");
  if (!(await financeOpen(ctx.organization.id))) return { error: "Uploads go to Augustan Finance: open it from Divisions first." };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a photo or PDF." };
  try {
    await uploadChatDocument(ctx, file);
  } catch (e) {
    if (e instanceof ChatDocError) return { error: e.message };
    throw e;
  }
  refresh();
  return {};
}

export async function sendToFinanceAction(_prev: ChatState, form: FormData): Promise<ChatState> {
  const ctx = await requireRole("MEMBER");
  if (!(await financeOpen(ctx.organization.id))) return { error: "Open Augustan Finance from Divisions first." };
  const t = (k: string) => String(form.get(k) ?? "");
  const values = { vendor: t("vendor"), date: t("date"), total: t("total"), reference: t("reference"), accountId: t("accountId") };
  try {
    await sendToFinance(ctx, { messageId: t("messageId"), vendor: t("vendor"), date: t("date"), total: t("total"), reference: t("reference"), accountId: t("accountId") });
  } catch (e) {
    // What was typed goes back, so an error doesn't empty the boxes.
    if (e instanceof ChatDocError) return { error: e.message, values };
    throw e;
  }
  refresh();
  return { sent: "Sent to Augustan Finance as a draft bill." };
}
