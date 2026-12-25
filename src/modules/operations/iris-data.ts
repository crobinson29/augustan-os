/**
 * Database side of filing 1099-NECs in IRIS: the payer (company), the vendors that need a form with their
 * addresses and tax IDs (from the encrypted store, admins and owners only), the pasted template and the
 * filings recorded. Rules in iris-1099.ts.
 */
import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { contactTaxIds } from "@/lib/sensitive-data";
import type { MemberContext } from "@/lib/session";
import { planHeaders, readFiling, readHeaderRow, recipientProblems, hasBlocker, type Payer, type Recipient } from "./iris-1099";
import { vendorPayments } from "./vendor-data";
import { vendor1099s } from "./vendors";

export const NEC_FORM = "1099-NEC";

/** Everything the e-file page and the download need for one company and year. */
export async function loadEfile(organizationId: string, entityId: string, year: number) {
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId },
    select: { id: true, name: true, legalName: true, currency: true, payroll: { select: { federalEin: true, employerAddress: true } } },
  });
  if (!entity) return null;
  const rows = vendor1099s(await vendorPayments(organizationId, year, entityId), year).filter((r) => r.needs1099);
  const ids = rows.map((r) => r.contactId);
  const [contacts, taxIds, template, filings] = await Promise.all([
    db.contact.findMany({ where: { organizationId, id: { in: ids } }, select: { id: true, address: true, email: true } }),
    contactTaxIds(organizationId, ids),
    db.irisTemplate.findUnique({ where: { organizationId_form: { organizationId, form: NEC_FORM } } }),
    db.necFiling.findMany({ where: { entityId, year }, orderBy: { createdAt: "desc" } }),
  ]);
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const payer: Payer = {
    name: entity.legalName?.trim() || entity.name,
    ein: entity.payroll?.federalEin?.replace(/\D/g, "") || null,
    address: entity.payroll?.employerAddress ?? null,
    phone: null,
  };
  const recipients: Recipient[] = rows.map((r) => ({
    contactId: r.contactId,
    name: r.name,
    amount: r.reportable,
    taxIdKind: r.taxIdKind ?? null,
    taxId: taxIds.get(r.contactId) ?? null,
    address: byId.get(r.contactId)?.address ?? null,
    email: byId.get(r.contactId)?.email ?? null,
    w9OnFile: r.w9OnFile,
  }));
  return {
    entity,
    payer,
    recipients,
    template: template ? { headers: template.headers, dashes: template.dashes, updatedAt: template.updatedAt } : null,
    plan: planHeaders(template?.headers ?? []),
    filings,
  };
}

/** Saves the template's header row (pasted text or the first line of the template file). Audited. */
export async function saveTemplate(ctx: MemberContext, text: string, dashes: boolean): Promise<{ error: string } | { headers: number }> {
  const headers = readHeaderRow(text);
  if (headers.length < 3) return { error: "That doesn't look like the template's header row: paste the first line of the 1099-NEC template." };
  if (headers.length > 200 || headers.some((h) => h.length > 200)) return { error: "That header row is too long to be the 1099-NEC template." };
  const organizationId = ctx.organization.id;
  await db.$transaction(async (tx) => {
    const before = await tx.irisTemplate.findUnique({ where: { organizationId_form: { organizationId, form: NEC_FORM } } });
    const saved = await tx.irisTemplate.upsert({
      where: { organizationId_form: { organizationId, form: NEC_FORM } },
      create: { organizationId, form: NEC_FORM, headers, dashes, updatedById: ctx.user.id },
      update: { headers, dashes, updatedById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId,
      actorId: ctx.user.id,
      action: before ? "update" : "create",
      objectType: "IrisTemplate",
      objectId: saved.id,
      before: before ? { columns: before.headers.length, dashes: before.dashes } : undefined,
      after: { form: NEC_FORM, columns: headers.length, dashes },
    });
  });
  return { headers: headers.length };
}

/** Records that the year's forms were filed in IRIS (the forms and total are the ones ready now). Audited. */
export async function recordNecFiling(
  ctx: MemberContext,
  entityId: string,
  year: number,
  input: { filedOn: string; receiptId: string; note: string },
  today: string,
): Promise<{ error: string } | { done: string }> {
  const data = await loadEfile(ctx.organization.id, entityId, year);
  if (!data) return { error: "That company isn't in this organization." };
  const read = readFiling(input, year, today);
  if ("error" in read) return read;
  const ready = data.recipients.filter((r) => !hasBlocker(recipientProblems(r)));
  const total = ready.reduce((s, r) => s + r.amount, 0n);
  await db.$transaction(async (tx) => {
    const row = await tx.necFiling.create({
      data: { entityId, year, filedOn: new Date(`${read.filedOn}T00:00:00Z`), receiptId: read.receiptId, forms: ready.length, total, note: read.note || null, createdById: ctx.user.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "NecFiling",
      objectId: row.id,
      after: { year, filedOn: read.filedOn, receiptId: read.receiptId, forms: ready.length, total: total.toString() },
    });
  });
  return { done: `Recorded: ${ready.length} form${ready.length === 1 ? "" : "s"} for ${year} filed on ${read.filedOn}, receipt ${read.receiptId}.` };
}
