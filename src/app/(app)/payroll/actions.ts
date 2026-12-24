"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { removeSensitive, saveSensitive } from "@/lib/sensitive-data";
import { readTaxIdChange } from "@/lib/tax-ids";
import {
  belowMinimum,
  readEmployee,
  readPayChange,
  readPayrollSettings,
  readRehire,
  readTermination,
  type EmployeeFormText,
  type PayChange,
} from "@/modules/payroll/employees";
import { PAYROLL_SETTINGS_FIRST } from "@/modules/payroll/employees";
import { dayText, dayValue, loadEmployee, loadPayrollSettings, todayText, wageRulesFor } from "@/modules/payroll/payroll-data";
import { ratesOrLatest } from "@/modules/payroll/tax-rates";

// Payroll is for admins and owners only: wages and tax details are private.

export type PayrollFormState = { error?: string; saved?: string; values?: Record<string, string | boolean> };

const text = (form: FormData, key: string) => String(form.get(key) ?? "");
/** bigint → text, so amounts can go in the audit log (JSON has no bigint). */
const plain = (o: object) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));

function employeeText(form: FormData): EmployeeFormText {
  return {
    firstName: text(form, "firstName"),
    lastName: text(form, "lastName"),
    locationId: text(form, "locationId"),
    jobTitle: text(form, "jobTitle"),
    hourlyRate: text(form, "hourlyRate"),
    hiredOn: text(form, "hiredOn"),
    email: text(form, "email"),
    addressLine1: text(form, "addressLine1"),
    addressLine2: text(form, "addressLine2"),
    city: text(form, "city"),
    homeState: text(form, "homeState"),
    postalCode: text(form, "postalCode"),
    filingStatus: text(form, "filingStatus"),
    w4Form: text(form, "w4Form"),
    w4Allowances: text(form, "w4Allowances"),
    w4Step2: form.get("w4Step2") === "on",
    w4Step3Credits: text(form, "w4Step3Credits"),
    w4Step4aOther: text(form, "w4Step4aOther"),
    w4Step4bDeduction: text(form, "w4Step4bDeduction"),
    w4Step4cExtra: text(form, "w4Step4cExtra"),
    ilLine1: text(form, "ilLine1"),
    ilLine2: text(form, "ilLine2"),
    stateAllowances: text(form, "stateAllowances"),
    stateDependents: text(form, "stateDependents"),
    stateExtra: text(form, "stateExtra"),
  };
}

/** The Social Security number box: blank keeps it, the Remove box deletes it. Never sent back to the form. */
const ssnChange = (form: FormData) => readTaxIdChange("SSN", text(form, "ssn"), form.get("ssnRemove") === "on");

async function shopsOf(organizationId: string, entityId: string) {
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId },
    include: { locations: { where: { archivedAt: null }, select: { id: true } } },
  });
  return entity ? entity.locations.map((l) => l.id) : null;
}

/** Adds an employee with their starting rate (saved as the first row of their pay history). */
export async function createEmployee(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const ctx = await requireRole("ADMIN");
  const entityId = text(form, "entityId");
  const shopIds = await shopsOf(ctx.organization.id, entityId);
  if (!shopIds) return { error: "Company not found." };
  const typed = employeeText(form);
  // No state is assumed: the minimum wage check needs the company's own.
  if (!(await loadPayrollSettings(entityId)).saved) return { error: PAYROLL_SETTINGS_FIRST, values: typed };
  const rules = await wageRulesFor(entityId);
  const result = readEmployee(typed, { isNew: true, rules, today: todayText(), shopIds });
  if ("error" in result) return { error: result.error, values: typed };
  const ssn = ssnChange(form);
  if ("error" in ssn) return { error: ssn.error, values: typed };
  const { hiredOn, ...v } = result.values;
  const id = await db.$transaction(async (tx) => {
    const employee = await tx.employee.create({
      data: {
        ...v,
        ssnLast4: "digits" in ssn ? ssn.last4 : null,
        entityId,
        hiredOn: dayValue(hiredOn),
        payChanges: {
          create: {
            kind: "HIRE",
            effectiveOn: dayValue(hiredOn),
            newRate: v.hourlyRate,
            newTitle: v.jobTitle,
            createdById: ctx.user.id,
          },
        },
      },
    });
    if ("digits" in ssn) await saveSensitive(tx, { organizationId: ctx.organization.id, employeeId: employee.id }, ssn.digits);
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "Employee",
      objectId: employee.id,
      after: { ...plain(result.values), ssn: "digits" in ssn ? "set" : "not entered" },
    });
    return employee.id;
  });
  redirect(`/payroll/employees/${id}`);
}

/** Saves name, shop, address and withholding details. Pay changes go through changePay. */
export async function updateEmployee(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const ctx = await requireRole("ADMIN");
  const found = await loadEmployee(ctx.organization.id, text(form, "id"));
  if (!found) return { error: "Employee not found." };
  const { employee } = found;
  const shopIds = (await shopsOf(ctx.organization.id, employee.entityId)) ?? [];
  // A shop that was archived later still counts for someone already there.
  if (!shopIds.includes(employee.locationId)) shopIds.push(employee.locationId);
  const typed = employeeText(form);
  const rules = await wageRulesFor(employee.entityId);
  const result = readEmployee(typed, { isNew: false, rules, today: todayText(), shopIds });
  if ("error" in result) return { error: result.error, values: typed };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { hourlyRate, jobTitle, hiredOn, ...v } = result.values;
  if (hiredOn !== found.now.hiredOn) {
    return { error: "The hire date is part of the pay history and can't be changed here.", values: typed };
  }
  const ssn = ssnChange(form);
  if ("error" in ssn) return { error: ssn.error, values: typed };
  const owner = { organizationId: ctx.organization.id, employeeId: employee.id };
  // What the audit log says about the number: never the number itself.
  const ssnNote = "digits" in ssn ? (employee.ssnLast4 ? "changed" : "set") : "remove" in ssn && employee.ssnLast4 ? "removed" : undefined;
  const before = plain({ ...employee, payChanges: undefined, location: undefined });
  await db.$transaction(async (tx) => {
    const ssnLast4 = "digits" in ssn ? ssn.last4 : "remove" in ssn ? null : employee.ssnLast4;
    if ("digits" in ssn) await saveSensitive(tx, owner, ssn.digits);
    if ("remove" in ssn) await removeSensitive(tx, owner);
    await tx.employee.update({ where: { id: employee.id }, data: { ...v, jobTitle, ssnLast4 } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Employee",
      objectId: employee.id,
      before,
      after: { ...plain({ ...v, jobTitle }), ...(ssnNote ? { ssn: ssnNote } : {}) },
    });
  });
  refresh();
  return { saved: "Saved." };
}

async function savePayChange(
  ctx: Awaited<ReturnType<typeof requireRole>>,
  employeeId: string,
  change: PayChange,
  employeeData: { hourlyRate?: bigint; jobTitle?: string; terminatedOn?: Date | null; terminationReason?: string | null },
) {
  await db.$transaction(async (tx) => {
    await tx.employeePayChange.create({
      data: {
        employeeId,
        kind: change.kind,
        effectiveOn: dayValue(change.effectiveOn),
        oldRate: change.oldRate,
        newRate: change.newRate,
        oldTitle: change.oldTitle,
        newTitle: change.newTitle,
        note: change.note,
        createdById: ctx.user.id,
      },
    });
    await tx.employee.update({ where: { id: employeeId }, data: employeeData });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: change.kind === "TERMINATION" ? "archive" : change.kind === "REHIRE" ? "restore" : "update",
      objectType: "Employee",
      objectId: employeeId,
      after: plain(change),
    });
  });
}

/** Promote or demote: raises or lowers hourly pay by the amount typed. */
export async function changePay(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const ctx = await requireRole("ADMIN");
  const found = await loadEmployee(ctx.organization.id, text(form, "id"));
  if (!found) return { error: "Employee not found." };
  const rules = await wageRulesFor(found.employee.entityId);
  const typed = {
    direction: text(form, "direction"),
    amount: text(form, "amount"),
    jobTitle: text(form, "jobTitle"),
    effectiveOn: text(form, "effectiveOn"),
    note: text(form, "note"),
  };
  const result = readPayChange(typed, found.now, { rules, today: todayText() });
  if ("error" in result) return { error: result.error, values: typed };
  const { change } = result;
  await savePayChange(ctx, found.employee.id, change, { hourlyRate: change.newRate, jobTitle: change.newTitle });
  refresh();
  return { saved: change.kind === "PROMOTION" ? "Promoted." : "Demoted." };
}

/** Ends employment on the last day worked. Nothing is deleted. */
export async function terminateEmployee(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const ctx = await requireRole("ADMIN");
  const found = await loadEmployee(ctx.organization.id, text(form, "id"));
  if (!found) return { error: "Employee not found." };
  const typed = { lastDay: text(form, "lastDay"), reason: text(form, "reason"), note: text(form, "note") };
  const result = readTermination(typed, found.now, todayText());
  if ("error" in result) return { error: result.error, values: typed };
  await savePayChange(ctx, found.employee.id, result.change, {
    terminatedOn: dayValue(result.change.effectiveOn),
    terminationReason: result.change.note,
  });
  refresh();
  return { saved: "Terminated." };
}

/** Brings a terminated employee back. */
export async function rehireEmployee(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const ctx = await requireRole("ADMIN");
  const found = await loadEmployee(ctx.organization.id, text(form, "id"));
  if (!found) return { error: "Employee not found." };
  const rules = await wageRulesFor(found.employee.entityId);
  const typed = { date: text(form, "date"), hourlyRate: text(form, "hourlyRate") };
  const result = readRehire(typed, found.now, { rules, today: todayText() });
  if ("error" in result) return { error: result.error, values: typed };
  await savePayChange(ctx, found.employee.id, result.change, {
    hourlyRate: result.change.newRate,
    terminatedOn: null,
    terminationReason: null,
  });
  refresh();
  return { saved: "Rehired." };
}

/** Saves the company's state, pay frequency, card tip payout and employer IDs. */
export async function savePayrollSettings(_prev: PayrollFormState, form: FormData): Promise<PayrollFormState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({ where: { id: text(form, "entityId"), organizationId: ctx.organization.id } });
  if (!entity) return { error: "Company not found." };
  const typed = {
    workState: text(form, "workState"),
    payFrequency: text(form, "payFrequency"),
    cardTipPayout: text(form, "cardTipPayout"),
    depositSchedule: text(form, "depositSchedule"),
    stateUnemploymentRate: text(form, "stateUnemploymentRate"),
    stateUnemploymentWageBase: text(form, "stateUnemploymentWageBase"),
    federalEin: text(form, "federalEin"),
    stateWithholdingId: text(form, "stateWithholdingId"),
    stateUnemploymentId: text(form, "stateUnemploymentId"),
    employerAddress: text(form, "employerAddress"),
  };
  const today = todayText();
  const { rates } = ratesOrLatest(today);
  const result = readPayrollSettings(typed, rates);
  if ("error" in result) return { error: result.error, values: typed };
  const before = await db.payrollSettings.findUnique({ where: { entityId: entity.id } });
  await db.$transaction(async (tx) => {
    await tx.payrollSettings.upsert({
      where: { entityId: entity.id },
      create: { entityId: entity.id, ...result.values },
      update: result.values,
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: before ? "update" : "create",
      objectType: "PayrollSettings",
      objectId: entity.id,
      before: before ? plain(before) : undefined,
      after: plain(result.values),
    });
  });
  // Changing the state can leave people below the new minimum wage: say who.
  const staff = await db.employee.findMany({
    where: { entityId: entity.id },
    select: { firstName: true, lastName: true, hourlyRate: true, terminatedOn: true },
  });
  const low = belowMinimum(
    staff.map((s) => ({ ...s, terminatedOn: s.terminatedOn ? dayText(s.terminatedOn) : null })),
    { state: result.values.workState, rates },
    today,
  );
  refresh();
  if (low.length === 0) return { saved: "Saved." };
  const names = low.slice(0, 5).map((s) => `${s.firstName} ${s.lastName}`).join(", ");
  return {
    saved: `Saved. ${low.length} ${low.length === 1 ? "person earns" : "people earn"} less than ${rates.states[result.values.workState].name}'s minimum wage: ${names}${low.length > 5 ? ` and ${low.length - 5} more` : ""}. Promote them to at least the minimum.`,
  };
}
