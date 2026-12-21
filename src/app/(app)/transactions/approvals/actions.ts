"use server";

import { redirect } from "next/navigation";
import { requireMember, requireRole } from "@/lib/session";
import { readRejectNote } from "@/modules/finance/approvals";
import { approveDraft, rejectDraft, withdrawDraft } from "@/modules/finance/approvals-data";
import { PostingError } from "@/modules/finance/post-entry";

const back = (message: string, kind: "error" | "done") =>
  redirect(`/transactions/approvals?${kind}=${encodeURIComponent(message)}`);

async function attempt(work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    if (error instanceof PostingError) back(error.message, "error");
    throw error;
  }
}

/** Approves a waiting entry: it goes into the books. Admins and owners, never their own. */
export async function approveAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  let entryId = "";
  await attempt(async () => {
    entryId = await approveDraft(ctx, String(form.get("draftId") ?? ""));
  });
  redirect(`/transactions/${entryId}?approved=1`);
}

/** Rejects a waiting entry with a reason. Admins and owners, never their own. */
export async function rejectAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  const read = readRejectNote(String(form.get("note") ?? ""));
  if ("error" in read) back(read.error, "error");
  else await attempt(() => rejectDraft(ctx, String(form.get("draftId") ?? ""), read.note));
  back("Rejected. The person who typed it in can see why.", "done");
}

/** Withdraws your own waiting entry. */
export async function withdrawAction(form: FormData): Promise<void> {
  const ctx = await requireMember();
  await attempt(() => withdrawDraft(ctx, String(form.get("draftId") ?? "")));
  back("Withdrawn. Nothing was recorded.", "done");
}
