"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import {
  discardReconciliation,
  finishReconciliation,
  saveTicks,
  startReconciliation,
  undoReconciliation,
} from "@/modules/finance/reconcile-data";

export type RecState = { error?: string; done?: string };

const today = () => new Date().toISOString().slice(0, 10);

/** The company's currency for an account of this organization (for reading the statement balance). */
async function currencyOf(organizationId: string, accountId: string) {
  const account = await db.ledgerAccount.findFirst({
    where: { id: accountId, entity: { organizationId } },
    select: { entity: { select: { currency: true } } },
  });
  return account?.entity.currency ?? "USD";
}

/** Starts reconciling one account against a statement (members and above). */
export async function startReconciliationAction(_prev: RecState, form: FormData): Promise<RecState> {
  const ctx = await requireRole("MEMBER");
  const accountId = String(form.get("accountId") ?? "");
  const result = await startReconciliation(
    { organizationId: ctx.organization.id, userId: ctx.user.id, currency: await currencyOf(ctx.organization.id, accountId), today: today() },
    { accountId, date: String(form.get("statementDate") ?? ""), balance: String(form.get("statementBalance") ?? "") },
  );
  if ("error" in result) return { error: result.error };
  redirect(`/bank/reconcile/${result.id}`);
}

/** Saves the ticks to carry on later. */
export async function saveTicksAction(id: string, ticked: string[]): Promise<RecState> {
  const ctx = await requireRole("MEMBER");
  const result = await saveTicks({ organizationId: ctx.organization.id, userId: ctx.user.id, currency: "USD", today: today() }, id, ticked);
  if ("error" in result) return { error: result.error };
  return { done: `Saved: ${result.totals.ticked} lines ticked.` };
}

/** Saves the ticks and finishes, when the difference is $0.00. */
export async function finishReconciliationAction(id: string, ticked: string[]): Promise<RecState> {
  const ctx = await requireRole("MEMBER");
  const result = await finishReconciliation({ organizationId: ctx.organization.id, userId: ctx.user.id, currency: "USD", today: today() }, id, ticked);
  if ("error" in result) return { error: result.error };
  refresh();
  return { done: "Finished: the books match the statement. These lines are now locked." };
}

/** Undoes the newest finished reconciliation of an account (admins and owners). */
export async function undoReconciliationAction(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  const id = String(form.get("id") ?? "");
  const result = await undoReconciliation({ organizationId: ctx.organization.id, userId: ctx.user.id, currency: "USD", today: today() }, id);
  if ("error" in result) redirect(`/bank/reconcile/${id}?problem=${encodeURIComponent(result.error)}`);
  redirect(`/bank/reconcile/${id}`);
}

/** Throws away a reconciliation in progress; the transactions are untouched. */
export async function discardReconciliationAction(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const id = String(form.get("id") ?? "");
  const entity = String(form.get("entity") ?? "");
  const result = await discardReconciliation({ organizationId: ctx.organization.id, userId: ctx.user.id, currency: "USD", today: today() }, id);
  if ("error" in result) redirect(`/bank/reconcile/${id}?problem=${encodeURIComponent(result.error)}`);
  redirect(`/bank/reconcile${entity ? `?entity=${encodeURIComponent(entity)}` : ""}`);
}
