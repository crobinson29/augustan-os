"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { PostingError } from "@/modules/finance/post-entry";
import { readPeriod, readLine, shareByHours, splitWeeklyHours, weeksIn, type LineInputs } from "@/modules/payroll/pay-runs";
import { approvePayRunInBooks, voidPayRunInBooks } from "@/modules/payroll/payroll-posting";
import { createPayRun, recalculatePayRun, runSettings } from "@/modules/payroll/pay-run-data";
import { PAYROLL_SETTINGS_FIRST } from "@/modules/payroll/employees";
import { dayText, loadPayrollSettings, posTipsByShop } from "@/modules/payroll/payroll-data";
import { payWeekHours, periodHours } from "@/modules/scheduling/schedule";
import { shiftsByEmployee, timecardApprovals } from "@/modules/scheduling/schedule-data";
import { unapprovedWeeks } from "@/modules/scheduling/timecards";
import { weekStart } from "@/modules/finance/flash";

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
  if (!settings.saved) return { error: PAYROLL_SETTINGS_FIRST, values: typed };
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
  if (intent === "schedule" || intent === "timecards") {
    // Hours from the schedule or from timecards (all shops); tips stay as typed. People with no
    // shifts keep their typed hours. Timecards only once every shop-week in the period is approved.
    const start = dayText(run.periodStart);
    const end = dayText(run.periodEnd);
    const fromTimecards = intent === "timecards";
    const shifts = await shiftsByEmployee(run.entityId, start, end, fromTimecards ? "WORKED" : "SCHEDULED");
    if (fromTimecards) {
      const waiting = unapprovedWeeks([...shifts.values()].flat(), await timecardApprovals(run.entityId, start, end), weekStart);
      if (waiting.length) {
        const shops = new Map((await db.location.findMany({ where: { id: { in: waiting.map((w) => w.locationId) } }, select: { id: true, name: true } })).map((l) => [l.id, l.name]));
        const list = waiting.map((w) => `${shops.get(w.locationId) ?? "a shop"}, week of ${w.week}`).join("; ");
        return { error: `Approve these timecards first (Schedule → Timecards): ${list}.`, values };
      }
    }
    let filled = 0;
    for (const line of lines) {
      const own = shifts.get(line.employeeId);
      if (!own?.length) continue;
      const i = inputs.get(line.employeeId)!;
      if (weeks > 0) {
        i.weekHours = payWeekHours(own, start, end, weeks);
        const split = splitWeeklyHours(i.weekHours);
        i.regularHours = split.regular;
        i.overtimeHours = split.overtime;
      } else {
        const h = periodHours(own, start, end);
        i.weekHours = [];
        i.regularHours = h.regular;
        i.overtimeHours = h.overtime;
      }
      filled++;
    }
    const source = fromTimecards ? "timecards" : "the schedule";
    // Timecards that stop before the period ends (the week isn't over yet) leave hours out.
    const lastWorked = fromTimecards ? [...shifts.values()].flat().reduce((m, s) => (s.date > m ? s.date : m), "") : "";
    const shortOf = fromTimecards && lastWorked && lastWorked < end ? ` Timecards only go up to ${lastWorked}: fill again once the period is over.` : "";
    if (filled === 0) return { error: `Nobody on this run has ${fromTimecards ? "timecards" : "shifts on the schedule"} in this period.`, values };
    const left = lines.length - filled;
    message = `Hours filled from ${source} for ${filled} ${filled === 1 ? "person" : "people"}${left ? ` (${left} with no ${fromTimecards ? "timecards" : "shifts"} kept the hours typed)` : ""}.${fromTimecards ? "" : " Check them against timecards before approving."}${shortOf}`;
  }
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

/** Recalculates one last time, freezes the run and records it in the books. */
export async function approvePayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const run = await ownRun(ctx.organization.id, text(form, "runId"));
  if (!run) return { error: "Pay run not found." };
  const settings = await loadPayrollSettings(run.entityId);
  try {
    const result = await db.$transaction(async (tx) => {
      const done = await recalculatePayRun(tx, run.id, settings);
      if ("error" in done) return done;
      const approved = await approvePayRunInBooks(tx, { organizationId: ctx.organization.id, runId: run.id, actorId: ctx.user.id });
      // A refusal undoes the recalculation too.
      if ("error" in approved) throw new PostingError(approved.error);
      return approved;
    });
    if ("error" in result) return { error: result.error };
  } catch (e) {
    if (e instanceof PostingError) return { error: e.message };
    throw e;
  }
  refresh();
  return { saved: "Approved and recorded in the books. The amounts are now fixed." };
}

/** Cancels an approved run and reverses its entry. The run stays on the list, marked void. */
export async function voidPayRun(_prev: RunFormState, form: FormData): Promise<RunFormState> {
  const ctx = await requireRole("ADMIN");
  const run = await ownRun(ctx.organization.id, text(form, "runId"));
  if (!run) return { error: "Pay run not found." };
  const reason = text(form, "reason").trim();
  if (!reason) return { error: "Say why it's being voided." };
  // Money has been sent once a real direct deposit file exists: voiding would leave the books wrong.
  if (run.directDepositLockedAt) return { error: "A real direct deposit file was made for this run, so it can't be voided. Fix mistakes in the next pay run." };
  try {
    const result = await db.$transaction((tx) => voidPayRunInBooks(tx, { organizationId: ctx.organization.id, runId: run.id, actorId: ctx.user.id, reason }));
    if ("error" in result) return { error: result.error };
  } catch (e) {
    if (e instanceof PostingError) return { error: e.message };
    throw e;
  }
  refresh();
  return { saved: "Voided. Its entry in the books was reversed." };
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
