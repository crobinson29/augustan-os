"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { emailConfigured } from "@/lib/email";
import { emailPayStubs } from "@/modules/payroll/stub-email-data";
import { hasRole } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import {
  createLiveDepositFile,
  createPrenoteFile,
  DirectDepositError,
  directDepositSettings,
  saveAchSettings,
  saveBankAccounts,
  setDirectDepositLive,
} from "@/modules/payroll/direct-deposit-data";
import { db } from "@/lib/db";

// Direct deposit. Bank details, ACH details and the live switch: owners only.
// Real files: owners only, and only while the switch is on (checked again in the data layer).

export type DdState = { error?: string; saved?: string };

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

async function run(fn: () => Promise<string>): Promise<DdState> {
  try {
    const saved = await fn();
    refresh();
    return { saved };
  } catch (e) {
    if (e instanceof DirectDepositError) return { error: e.message };
    throw e;
  }
}

export async function saveBankAccountsAction(_prev: DdState, form: FormData): Promise<DdState> {
  const ctx = await requireRole("OWNER");
  return run(() =>
    saveBankAccounts({
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      employeeId: text(form, "employeeId"),
      form: {
        routing1: text(form, "routing1"),
        account1: text(form, "account1"),
        type1: text(form, "type1"),
        second: form.get("second") === "on" ? "set" : "none",
        routing2: text(form, "routing2"),
        account2: text(form, "account2"),
        type2: text(form, "type2"),
        splitKind: text(form, "splitKind"),
        splitValue: text(form, "splitValue"),
        removeAll: form.get("removeAll") === "on",
      },
    }),
  );
}

export async function saveAchSettingsAction(_prev: DdState, form: FormData): Promise<DdState> {
  const ctx = await requireRole("OWNER");
  return run(() =>
    saveAchSettings({
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      entityId: text(form, "entityId"),
      form: {
        companyName: text(form, "companyName"),
        companyId: text(form, "companyId"),
        originRouting: text(form, "originRouting"),
        immediateDestination: text(form, "immediateDestination"),
        destinationName: text(form, "destinationName"),
        immediateOrigin: text(form, "immediateOrigin"),
        originName: text(form, "originName"),
      },
    }),
  );
}

export async function setDirectDepositLiveAction(_prev: DdState, form: FormData): Promise<DdState> {
  const ctx = await requireRole("OWNER");
  return run(() =>
    setDirectDepositLive({ organizationId: ctx.organization.id, actorId: ctx.user.id, entityId: text(form, "entityId"), on: text(form, "on") === "1", typed: text(form, "confirm") }),
  );
}

/** Makes a REAL file, then shows the run's direct deposit page with its download link. */
export async function createDepositFileAction(_prev: DdState, form: FormData): Promise<DdState> {
  const ctx = await requireRole("OWNER");
  const runId = text(form, "runId");
  const reason = text(form, "reissueReason").trim() || null;
  let fileId: string;
  try {
    fileId = await createLiveDepositFile({
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      isOwner: hasRole(ctx.role, "OWNER"),
      runId,
      reissueReason: reason,
      lineIds: form.getAll("lineId").map(String),
    });
  } catch (e) {
    if (e instanceof DirectDepositError) return { error: e.message };
    throw e;
  }
  redirect(`/payroll/runs/${runId}/direct-deposit?made=${fileId}`);
}

/** A real prenote file for accounts that have none (owners, switch on). */
export async function createPrenoteFileAction(_prev: DdState, form: FormData): Promise<DdState> {
  const ctx = await requireRole("OWNER");
  const entityId = text(form, "entityId");
  let fileId: string;
  try {
    fileId = await createPrenoteFile({ organizationId: ctx.organization.id, actorId: ctx.user.id, isOwner: hasRole(ctx.role, "OWNER"), entityId });
  } catch (e) {
    if (e instanceof DirectDepositError) return { error: e.message };
    throw e;
  }
  redirect(`/payroll/settings?${new URLSearchParams({ entity: entityId, prenote: fileId })}#prenotes`);
}

/** Pay stubs by email: only while direct deposit is live, and only once an email service is set up. */
export async function emailPayStubsAction(_prev: DdState, form: FormData): Promise<DdState> {
  const ctx = await requireRole("ADMIN");
  const payRun = await db.payRun.findFirst({ where: { id: text(form, "runId"), entity: { organizationId: ctx.organization.id } }, select: { entityId: true, status: true } });
  if (!payRun) return { error: "Pay run not found." };
  const settings = await directDepositSettings(ctx.organization.id, payRun.entityId);
  if (!settings.live) return { error: "Pay stubs are emailed only while direct deposit is live." };
  if (payRun.status !== "APPROVED") return { error: "Approve the pay run first." };
  if (!emailConfigured()) return { error: "No email service is set up yet, so stubs can't be emailed. Download them as PDFs instead." };
  const r = await emailPayStubs({ organizationId: ctx.organization.id, actorId: ctx.user.id, runId: text(form, "runId") });
  if ("error" in r) return { error: r.error };
  const parts = [
    `${r.sent} emailed`,
    r.skipped ? `${r.skipped} already sent before` : "",
    r.failed ? `${r.failed} failed (try again)` : "",
    r.noEmail.length ? `${r.noEmail.length} without an email address on their employee page` : "",
  ].filter(Boolean);
  return r.failed ? { error: `Pay stubs: ${parts.join(", ")}.` } : { saved: `Pay stubs: ${parts.join(", ")}.` };
}
