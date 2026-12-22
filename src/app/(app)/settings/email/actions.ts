"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { emailConfigured, sendEmail } from "@/lib/email";
import { testEmail } from "@/lib/email-format";
import { requireMember, requireRole } from "@/lib/session";

export type TestEmailState = { error?: string; sentTo?: string };

/** At most this many test emails per organization a day (Resend's free plan allows 100 emails a day in all). */
const TESTS_PER_DAY = 5;

/** Settings → Email → "Send a test email to me": one email to the signed-in admin's own address. */
export async function sendTestEmail(): Promise<TestEmailState> {
  const ctx = await requireRole("ADMIN");
  if (!emailConfigured()) return { error: "Email isn't set up yet (RESEND_API_KEY and EMAIL_FROM in the hosting settings)." };
  const since = new Date(Date.now() - 86_400_000);
  const today = await db.outboundEmail.count({ where: { organizationId: ctx.organization.id, kind: "test", createdAt: { gte: since } } });
  if (today >= TESTS_PER_DAY) return { error: `That's ${TESTS_PER_DAY} test emails in the last 24 hours. Try again tomorrow.` };
  const r = await sendEmail({ organizationId: ctx.organization.id, kind: "test", to: [ctx.user.email], ...testEmail({ organizationName: ctx.organization.name }) });
  refresh();
  return r.sent ? { sentTo: ctx.user.email } : { error: r.error ?? "The email couldn't be sent." };
}

export type PrefsState = { error?: string; saved?: boolean; values?: { flash: boolean; documents: boolean } };

/** Settings → Email → Your emails: each person chooses their own, in this organization only. */
export async function saveEmailPrefs(_prev: PrefsState, form: FormData): Promise<PrefsState> {
  const ctx = await requireMember();
  const want = { DAILY_FLASH: form.get("flash") === "on", DOCUMENTS: form.get("documents") === "on" } as const;
  const where = { userId: ctx.user.id, organizationId: ctx.organization.id };
  await db.$transaction(async (tx) => {
    for (const kind of ["DAILY_FLASH", "DOCUMENTS"] as const) {
      if (want[kind]) await tx.emailSubscription.upsert({ where: { userId_organizationId_kind: { ...where, kind } }, create: { ...where, kind }, update: {} });
      else await tx.emailSubscription.deleteMany({ where: { ...where, kind } });
    }
  });
  refresh();
  return { saved: true, values: { flash: want.DAILY_FLASH, documents: want.DOCUMENTS } };
}
