/**
 * Journal entries with approval (Module 1, part D). Pure rules: no database here.
 *
 * When a company turns approval on (Settings → Approvals), entries typed in by hand and
 * edits of entries are saved as drafts. Nothing reaches the books until an admin or owner
 * other than the person who typed it approves it. Imports, invoices, bills, payroll and
 * other automatic entries are not affected.
 */
import type { LineDraft } from "./journal";

type Role = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";

export type ApprovalSetting = { required: boolean; minAmount: bigint };

/** The size of an entry: the total of its debits, in cents. */
export function entryAmount(lines: Pick<LineDraft, "debit">[]): bigint {
  return lines.reduce((sum, l) => sum + l.debit, 0n);
}

/** Whether an entry of these lines must wait for approval. */
export function needsApproval(setting: ApprovalSetting, lines: Pick<LineDraft, "debit">[]): boolean {
  return setting.required && entryAmount(lines) >= setting.minAmount;
}

/** Why approval can't be turned on, or null. Someone must be able to approve anyone's entry. */
export function whyNotRequireApproval(approverCount: number): string | null {
  if (approverCount < 2) {
    return "Approval needs at least two admins or owners, so nobody has to approve their own entries. Add one in Settings first.";
  }
  return null;
}

export type DraftForDecision = { status: string; createdById: string };

/** Why this person can't approve or reject the draft, or null. */
export function whyNotDecide(draft: DraftForDecision, userId: string, role: Role): string | null {
  if (draft.status !== "PENDING") return "This entry was already dealt with.";
  if (role !== "OWNER" && role !== "ADMIN") return "Only admins and owners approve entries.";
  if (draft.createdById === userId) return "You can't approve or reject an entry you typed in yourself.";
  return null;
}

/** Why this person can't withdraw the draft, or null. Only its author, while it waits. */
export function whyNotWithdraw(draft: DraftForDecision, userId: string): string | null {
  if (draft.status !== "PENDING") return "This entry was already dealt with.";
  if (draft.createdById !== userId) return "Only the person who typed it in can withdraw it.";
  return null;
}

/** A reason is required to reject, so the author knows what to fix. */
export function readRejectNote(raw: string): { note: string } | { error: string } {
  const note = raw.trim();
  if (!note) return { error: "Say why, so the person who typed it in knows what to fix." };
  if (note.length > 500) return { error: "Keep the reason under 500 characters." };
  return { note };
}

type StoredLine = { accountId: string; locationId: string | null; debit: string; credit: string; memo?: string | null };

/** Lines as stored in the draft's JSON column (bigints as strings). */
export function linesToJson(lines: LineDraft[]): StoredLine[] {
  return lines.map((l) => ({
    accountId: l.accountId,
    locationId: l.locationId,
    debit: l.debit.toString(),
    credit: l.credit.toString(),
    ...(l.memo ? { memo: l.memo } : {}),
  }));
}

/** Lines read back from the draft's JSON column. Throws on anything malformed. */
export function linesFromJson(value: unknown): LineDraft[] {
  if (!Array.isArray(value)) throw new Error("Draft lines are not a list.");
  return value.map((raw) => {
    const l = raw as Partial<StoredLine>;
    if (typeof l.accountId !== "string" || typeof l.debit !== "string" || typeof l.credit !== "string") {
      throw new Error("A draft line is malformed.");
    }
    if (!/^\d+$/.test(l.debit) || !/^\d+$/.test(l.credit)) throw new Error("A draft amount is malformed.");
    return {
      accountId: l.accountId,
      locationId: typeof l.locationId === "string" ? l.locationId : null,
      debit: BigInt(l.debit),
      credit: BigInt(l.credit),
      memo: typeof l.memo === "string" ? l.memo : null,
    };
  });
}

/** The message shown after typing in an entry that now waits. */
export const SENT_FOR_APPROVAL = "Sent for approval. It will be in the books once an admin or owner approves it.";
