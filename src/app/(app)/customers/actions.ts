"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { hasRole } from "@/lib/roles";
import { removeSensitive, saveSensitive } from "@/lib/sensitive-data";
import { requireRole } from "@/lib/session";
import { readTaxIdChange, type TaxIdKind } from "@/lib/tax-ids";
import { readContact, type ContactFormText } from "@/modules/operations/contacts";

export type ContactFormState = { error?: string; saved?: boolean; values?: ContactFormText };

function readForm(form: FormData): ContactFormText {
  const text = (k: string) => String(form.get(k) ?? "");
  return {
    name: text("name"),
    isCustomer: form.get("isCustomer") === "on",
    isVendor: form.get("isVendor") === "on",
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    notes: text("notes"),
    paymentTermsDays: text("paymentTermsDays"),
    defaultAccountCode: text("defaultAccountCode"),
    is1099: form.get("is1099") === "on",
    w9OnFile: form.get("w9OnFile") === "on",
  };
}

/** A default account must be an account some company of this organization has. */
async function unknownAccount(organizationId: string, code: string | null): Promise<string | null> {
  if (!code) return null;
  const found = await db.ledgerAccount.findFirst({
    where: { code, archivedAt: null, entity: { organizationId } },
    select: { id: true },
  });
  return found ? null : `There is no account ${code}. Pick one from the list.`;
}

/**
 * The vendor tax ID boxes (admins and owners only): blank keeps the saved number, the Remove
 * box deletes it. The number is never sent back to the form or written to the audit log.
 */
function taxIdFromForm(form: FormData, existing: { taxIdKind: TaxIdKind | null; taxIdLast4: string | null }) {
  const typed = String(form.get("taxId") ?? "");
  const remove = form.get("taxIdRemove") === "on";
  const kind: TaxIdKind = form.get("taxIdKind") === "SSN" ? "SSN" : "EIN";
  const change = readTaxIdChange(kind, typed, remove);
  if ("keep" in change && existing.taxIdLast4 && form.has("taxIdKind") && kind !== existing.taxIdKind) {
    return { error: "Type the number again to change between EIN and SSN." };
  }
  return { kind, change, touched: typed.trim() !== "" || remove };
}

const isDuplicate = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Adds a customer or vendor (members and up), then opens their page. */
export async function createContact(_prev: ContactFormState, form: FormData): Promise<ContactFormState> {
  const ctx = await requireRole("MEMBER");
  const text = readForm(form);
  const result = readContact(text);
  if ("error" in result) return { error: result.error, values: text };
  const badCode = await unknownAccount(ctx.organization.id, result.values.defaultAccountCode);
  if (badCode) return { error: badCode, values: text };
  let id: string;
  try {
    id = await db.$transaction(async (tx) => {
      const contact = await tx.contact.create({ data: { organizationId: ctx.organization.id, ...result.values } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "create",
        objectType: "Contact",
        objectId: contact.id,
        after: result.values,
      });
      return contact.id;
    });
  } catch (e) {
    if (isDuplicate(e)) return { error: `There is already a contact called ${result.values.name}.`, values: text };
    throw e;
  }
  redirect(`/customers/${id}`);
}

/** Saves changes to a customer or vendor. */
export async function updateContact(_prev: ContactFormState, form: FormData): Promise<ContactFormState> {
  const ctx = await requireRole("MEMBER");
  const text = readForm(form);
  const existing = await db.contact.findFirst({
    where: { id: String(form.get("id") ?? ""), organizationId: ctx.organization.id },
  });
  if (!existing) return { error: "Contact not found." };
  const result = readContact(text);
  if ("error" in result) return { error: result.error, values: text };
  const badCode = await unknownAccount(ctx.organization.id, result.values.defaultAccountCode);
  if (badCode) return { error: badCode, values: text };
  // Someone with invoices can't stop being a customer (same for vendors and bills).
  const used = await db.invoice.groupBy({ by: ["kind"], where: { contactId: existing.id }, _count: true });
  if (!result.values.isCustomer && used.some((u) => u.kind === "INVOICE")) {
    return { error: `${existing.name} has invoices, so they stay a customer.`, values: text };
  }
  if (!result.values.isVendor && used.some((u) => u.kind === "BILL")) {
    return { error: `${existing.name} has bills, so they stay a vendor.`, values: text };
  }
  const tax = taxIdFromForm(form, existing);
  if ("error" in tax) return { error: tax.error, values: text };
  if ("error" in tax.change) return { error: tax.change.error, values: text };
  if (tax.touched && !hasRole(ctx.role, "ADMIN")) return { error: "Only admins and owners can change a tax ID.", values: text };
  if ("digits" in tax.change && !result.values.isVendor) return { error: "Only vendors have a tax ID here.", values: text };
  const owner = { organizationId: ctx.organization.id, contactId: existing.id };
  const taxIdNote = "digits" in tax.change ? (existing.taxIdLast4 ? "changed" : "set") : "remove" in tax.change && existing.taxIdLast4 ? "removed" : undefined;
  const taxData =
    "digits" in tax.change
      ? { taxIdKind: tax.kind, taxIdLast4: tax.change.last4 }
      : "remove" in tax.change
        ? { taxIdKind: null, taxIdLast4: null }
        : {};
  try {
    await db.$transaction(async (tx) => {
      if ("digits" in tax.change) await saveSensitive(tx, owner, tax.change.digits);
      if ("remove" in tax.change) await removeSensitive(tx, owner);
      await tx.contact.update({ where: { id: existing.id }, data: { ...result.values, ...taxData } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "update",
        objectType: "Contact",
        objectId: existing.id,
        before: {
          name: existing.name,
          email: existing.email,
          isCustomer: existing.isCustomer,
          isVendor: existing.isVendor,
          paymentTermsDays: existing.paymentTermsDays,
          defaultAccountCode: existing.defaultAccountCode,
          is1099: existing.is1099,
          w9OnFile: existing.w9OnFile,
        },
        after: { ...result.values, ...(taxIdNote ? { taxId: taxIdNote } : {}) },
      });
    });
  } catch (e) {
    if (isDuplicate(e)) return { error: `There is already a contact called ${result.values.name}.`, values: text };
    throw e;
  }
  refresh();
  return { saved: true };
}

/** Hides a contact from lists and forms (their history is kept), or brings them back. */
export async function setContactArchived(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const archive = form.get("archive") === "yes";
  const existing = await db.contact.findFirst({
    where: { id: String(form.get("id") ?? ""), organizationId: ctx.organization.id },
  });
  if (!existing) return;
  await db.$transaction(async (tx) => {
    await tx.contact.update({ where: { id: existing.id }, data: { archivedAt: archive ? new Date() : null } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: archive ? "archive" : "restore",
      objectType: "Contact",
      objectId: existing.id,
    });
  });
  refresh();
}
