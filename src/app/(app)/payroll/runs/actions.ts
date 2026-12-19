"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { readPeriod, readLine, shareByHours, weeksIn, whyNotApprovable, type LineInputs } from "@/modules/payroll/pay-runs";
import { createPayRun, recalculatePayRun, runSettings } from "@/modules/payroll/pay-run-data";
import { dayText, loadPayrollSettings, posTipsByShop } from "@/modules/payroll/payroll-data";

// Pay runs are for admins and owners only, like the rest of payroll.

export type RunFormState = { error?: string; saved?: string; values?: Record<string, string> };

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

async function ownRun(organizationId: string, id: string) {
  return db.payRun.findFirst({ where: { id, entity: { organizationId } } });
}

/** Starts a draft pay run for a period, with a line for everyone who worked in it. */
export async function startPayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({ where: { id: text(form, "entityId"), organizationId: ctx.organization.id } });
  if (!entity) return { error: "Company not found." };
  const typed = { start: text(form, "start"), payDate: text(form, "payDate") };
  const settings = await loadPayrollSettings(entity.id);
  const others = await db.payRun.findMany({
    where: { entityId: entity.id, status: { not: "VOID" } },
    select: { periodStart: true, periodEnd: true },
  });
  const read = readPeriod(
    typed,
    settings.payFrequency,
    others.map((o) => ({ start: dayText(o.periodStart), end: dayText(o.periodEnd) })),
  );
  if ("error" in read) return { error: read.error, values: typed };
  const run = runSettings(settings, read.period.payDate);
  if ("error" in run) return { error: run.error, values: typed };
  const id = await db.$transaction(async (tx) => {
    const created = await createPayRun(tx, { entityId: entity.id, period: read.period, settings, run, createdById: ctx.user.id });
    await recalculatePayRun(tx, created.id, settings);
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "PayRun",
      objectId: created.id,
      after: { ...read.period, frequency: settings.payFrequency, state: settings.workState },
    });
    return created.id;
  });
  redirect(`/payroll/runs/${id}`);
}

/**
 * Saves everyone's hours and tips and recalculates the paychecks. With intent
 * "share:<shop id>", also shares that shop's POS card tips by the hours typed.
 */
export async function savePayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const run = await ownRun(ctx.organization.id, text(form, "runId"));
  if (!run) return { error: "Pay run not found." };
  if (run.status !== "DRAFT") return { error: "This pay run is approved, so it can't change." };
  const values: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") values[k] = v;

  const lines = await db.payRunLine.findMany({
    where: { payRunId: run.id },
    include: { employee: { select: { firstName: true, lastName: true } } },
  });
  const weeks = weeksIn(run.payFrequency);
  const inputs = new Map<string, LineInputs>();
  for (const line of lines) {
    const k = line.id;
    const read = readLine(
      {
        weekHours: Array.from({ length: weeks }, (_, w) => text(form, `w${w}_${k}`)),
        regularHours: text(form, `reg_${k}`),
        overtimeHours: text(form, `ot_${k}`),
        cardTips: text(form, `card_${k}`),
        cashTips: text(form, `cash_${k}`),
      },
      weeks,
      `${line.employee.firstName} ${line.employee.lastName}`,
    );
    if ("error" in read) return { error: read.error, values };
    inputs.set(line.employeeId, read.inputs);
  }

  let message = "Saved and recalculated.";
  const intent = text(form, "intent");
  if (intent.startsWith("share:")) {
    const shopId = intent.slice("share:".length);
    const tips = (await posTipsByShop(run.entityId, dayText(run.periodStart), dayText(run.periodEnd))).get(shopId) ?? 0n;
    const shopLines = lines.filter((l) => l.locationId === shopId);
    const hours = shopLines.map((l) => {
      const i = inputs.get(l.employeeId)!;
      return i.regularHours + i.overtimeHours;
    });
    if (tips <= 0n) return { error: "The POS import has no card tips for this shop in this period.", values };
    if (hours.every((h) => h === 0)) return { error: "Type this shop's hours first: tips are shared by hours worked.", values };
    const shares = shareByHours(tips, hours);
    shopLines.forEach((l, i) => {
      inputs.get(l.employeeId)!.cardTips = shares[i];
    });
    message = "Card tips shared by hours and recalculated.";
  }

  const result = await db.$transaction(async (tx) => {
    const settings = await loadPayrollSettings(run.entityId);
    const done = await recalculatePayRun(tx, run.id, settings, inputs);
    if ("error" in done) return done;
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "PayRun",
      objectId: run.id,
      after: { saved: inputs.size, intent: intent || "save" },
    });
    return done;
  });
  if ("error" in result) return { error: result.error, values };
  refresh();
  return { saved: message };
}

/** Recalculates one last time and freezes the run. */
export async function approvePayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const run = await ownRun(ctx.organization.id, text(form, "runId"));
  if (!run) return { error: "Pay run not found." };
  const settings = await loadPayrollSettings(run.entityId);
  const result = await db.$transaction(async (tx) => {
    const done = await recalculatePayRun(tx, run.id, settings);
    if ("error" in done) return done;
    const lines = await tx.payRunLine.findMany({ where: { payRunId: run.id } });
    const why = whyNotApprovable(run, lines);
    if (why) return { error: why };
    // Only a draft becomes approved, even if two people press Approve at once.
    const changed = await tx.payRun.updateMany({
      where: { id: run.id, status: "DRAFT" },
      data: { status: "APPROVED", approvedById: ctx.user.id, approvedAt: new Date() },
    });
    if (changed.count !== 1) return { error: "Someone else changed this pay run. Reload the page." };
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "close",
      objectType: "PayRun",
      objectId: run.id,
      after: { status: "APPROVED", gross: lines.reduce((s, l) => s + l.grossPay, 0n).toString() },
    });
    return { ok: true as const };
  });
  if ("error" in result) return { error: result.error };
  refresh();
  return { saved: "Approved. The amounts are now fixed." };
}

/** Cancels an approved run. It stays on the list, marked void. */
export async function voidPayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const run = await ownRun(ctx.organization.id, text(form, "runId"));
  if (!run) return { error: "Pay run not found." };
  if (run.status !== "APPROVED") return { error: "Only an approved pay run can be voided. A draft can be deleted." };
  const reason = text(form, "reason").trim();
  if (!reason) return { error: "Say why it's being voided." };
  await db.$transaction(async (tx) => {
    await tx.payRun.update({ where: { id: run.id }, data: { status: "VOID", voidedById: ctx.user.id, voidedAt: new Date(), voidReason: reason } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "void",
      objectType: "PayRun",
      objectId: run.id,
      after: { status: "VOID", reason },
    });
  });
  refresh();
  return { saved: "Voided." };
}

/** Deletes a draft run (nothing in it was approved or recorded). */
export async function deletePayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const run = await ownRun(ctx.organization.id, text(form, "runId"));
  if (!run) return { error: "Pay run not found." };
  if (run.status !== "DRAFT") return { error: "An approved pay run can't be deleted. Void it instead." };
  await db.$transaction(async (tx) => {
    await tx.payRun.delete({ where: { id: run.id } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "delete",
      objectType: "PayRun",
      objectId: run.id,
      before: { periodStart: dayText(run.periodStart), periodEnd: dayText(run.periodEnd), payDate: dayText(run.payDate) },
    });
  });
  redirect(`/payroll/runs`);
}
