import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { aiSettings, costNano, readCap, type AiSettings } from "./ai-chat";

/**
 * Settings → AI: whether AI mode is on for an organization (API key on the server, the owner's
 * yes, and this month's spending under the cap), and a record of every AI call's cost.
 */

export type AiFeature = "chat" | "expense-review" | "bill-reading" | "chat-upload";

/** The first moment of the current month (UTC). */
export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

async function spentThisMonth(organizationId: string, now: Date): Promise<bigint> {
  const r = await db.aiUsage.aggregate({ where: { organizationId, createdAt: { gte: monthStart(now) } }, _sum: { costNano: true } });
  return r._sum.costNano ?? 0n;
}

/** AI mode for this organization right now. */
export async function aiFor(organization: { id: string; slug: string }, now = new Date()): Promise<AiSettings> {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return { on: false, why: "no_key" };
  const org = await db.organization.findUnique({ where: { id: organization.id }, select: { aiConsentAt: true, aiMonthlyCapCents: true } });
  return aiSettings(process.env, organization.slug, {
    consented: Boolean(org?.aiConsentAt),
    capCents: org?.aiMonthlyCapCents ?? 0n,
    spentNano: await spentThisMonth(organization.id, now),
  });
}

/** Records one AI call (also calls that gave no usable answer: they still cost). */
export async function recordAiUsage(organizationId: string, feature: AiFeature, model: string, inputTokens: number, outputTokens: number, userId: string | null) {
  if (inputTokens <= 0 && outputTokens <= 0) return;
  await db.aiUsage.create({
    data: { organizationId, feature, model, inputTokens, outputTokens, costNano: costNano(model, inputTokens, outputTokens) ?? 0n, userId },
  });
}

/** What the Settings → AI tab shows. */
export async function loadAiSettings(organization: { id: string; slug: string }, now = new Date()) {
  const org = await db.organization.findUniqueOrThrow({ where: { id: organization.id }, select: { aiConsentAt: true, aiConsentById: true, aiMonthlyCapCents: true } });
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const rows = await db.aiUsage.findMany({ where: { organizationId: organization.id, createdAt: { gte: since } }, select: { feature: true, costNano: true, inputTokens: true, outputTokens: true, createdAt: true } });
  const by = await (org.aiConsentById ? db.user.findUnique({ where: { id: org.aiConsentById }, select: { name: true } }) : null);
  return { ...org, consentByName: by?.name ?? null, rows, status: await aiFor(organization, now), keySet: Boolean(process.env.ANTHROPIC_API_KEY?.trim()) };
}

/** The owner turns AI on (agreeing to send the organization's data) or off. Audited. */
export async function setAiConsent(ctx: MemberContext, on: boolean) {
  await db.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { aiConsentAt: true } });
    await tx.organization.update({ where: { id: ctx.organization.id }, data: on ? { aiConsentAt: new Date(), aiConsentById: ctx.user.id } : { aiConsentAt: null, aiConsentById: null } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "AiConsent", objectId: ctx.organization.id, before: { on: Boolean(before.aiConsentAt) }, after: { on } });
  });
}

/** The owner sets the monthly limit. Audited. */
export async function setAiCap(ctx: MemberContext, text: string): Promise<{ error: string } | { cents: bigint }> {
  const cap = readCap(text);
  if (typeof cap !== "bigint") return cap;
  await db.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organization.id }, select: { aiMonthlyCapCents: true } });
    await tx.organization.update({ where: { id: ctx.organization.id }, data: { aiMonthlyCapCents: cap } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "AiCap", objectId: ctx.organization.id, before: { cents: before.aiMonthlyCapCents.toString() }, after: { cents: cap.toString() } });
  });
  return { cents: cap };
}
