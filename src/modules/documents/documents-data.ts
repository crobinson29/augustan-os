import "server-only";
import { createHash } from "node:crypto";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { readUpload, type DocumentText } from "./documents";

const dayText = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Bytes of documents an organization keeps. */
export async function usedBytes(organizationId: string): Promise<number> {
  const r = await db.document.aggregate({ where: { organizationId }, _sum: { size: true } });
  return r._sum.size ?? 0;
}

export type Attach = { entityId?: string; contactId?: string; invoiceId?: string };

/** Checks that what a document is attached to belongs to the organization; fills the company from a bill. */
async function checkAttach(organizationId: string, a: Attach): Promise<{ attach: Attach } | { error: string }> {
  const out: Attach = {};
  if (a.invoiceId) {
    const inv = await db.invoice.findFirst({ where: { id: a.invoiceId, entity: { organizationId } }, select: { id: true, entityId: true, contactId: true } });
    if (!inv) return { error: "Invoice or bill not found." };
    out.invoiceId = inv.id;
    out.entityId = inv.entityId;
    out.contactId = inv.contactId;
  }
  if (a.contactId && !out.contactId) {
    const c = await db.contact.findFirst({ where: { id: a.contactId, organizationId }, select: { id: true } });
    if (!c) return { error: "Contact not found." };
    out.contactId = c.id;
  }
  if (a.entityId && !out.entityId) {
    const e = await db.entity.findFirst({ where: { id: a.entityId, organizationId }, select: { id: true } });
    if (!e) return { error: "Company not found." };
    out.entityId = e.id;
  }
  return { attach: out };
}

/** Saves an uploaded file with its details. Audited (no file contents in the audit log). */
export async function uploadDocument(ctx: MemberContext, file: File, text: DocumentText, attach: Attach) {
  const checked = await checkAttach(ctx.organization.id, attach);
  if ("error" in checked) return checked;
  const data = new Uint8Array(await file.arrayBuffer());
  const read = readUpload(text, { name: file.name, size: data.length, head: data.slice(0, 16) }, await usedBytes(ctx.organization.id));
  if ("error" in read) return read;
  const sha256 = createHash("sha256").update(data).digest("hex");
  const same = await db.document.findFirst({ where: { organizationId: ctx.organization.id, sha256, ...checked.attach }, select: { title: true } });
  if (same) return { error: `That file is already here, as "${same.title}".` };
  const doc = await db.$transaction(async (tx) => {
    const created = await tx.document.create({
      data: {
        organizationId: ctx.organization.id,
        ...checked.attach,
        kind: read.values.kind,
        title: read.values.title,
        fileName: file.name.slice(0, 200),
        mimeType: read.type.mime,
        size: data.length,
        sha256,
        expiresOn: read.values.expiresOn ? new Date(`${read.values.expiresOn}T00:00:00Z`) : null,
        note: read.values.note,
        uploadedById: ctx.user.id,
        file: { create: { data } },
      },
      select: { id: true },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "Document",
      objectId: created.id,
      after: { title: read.values.title, kind: read.values.kind, size: data.length, sha256, expiresOn: read.values.expiresOn, ...checked.attach },
    });
    return created;
  });
  return { id: doc.id };
}

/** Changes a document's title, kind, expiry date or note. */
export async function updateDocument(ctx: MemberContext, id: string, values: { title: string; kind: string; expiresOn: string | null; note: string }) {
  const doc = await db.document.findFirst({ where: { id, organizationId: ctx.organization.id } });
  if (!doc) return { error: "Document not found." };
  await db.$transaction(async (tx) => {
    await tx.document.update({
      where: { id },
      data: { title: values.title, kind: values.kind as typeof doc.kind, expiresOn: values.expiresOn ? new Date(`${values.expiresOn}T00:00:00Z`) : null, note: values.note },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Document",
      objectId: id,
      before: { title: doc.title, kind: doc.kind, expiresOn: dayText(doc.expiresOn), note: doc.note },
      after: values,
    });
  });
  return { ok: true };
}

/** Deletes a document and its file (admins). The audit log keeps its details and fingerprint. */
export async function deleteDocument(ctx: MemberContext, id: string) {
  const doc = await db.document.findFirst({ where: { id, organizationId: ctx.organization.id } });
  if (!doc) return { error: "Document not found." };
  await db.$transaction(async (tx) => {
    await tx.document.delete({ where: { id } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "delete",
      objectType: "Document",
      objectId: id,
      before: { title: doc.title, kind: doc.kind, fileName: doc.fileName, size: doc.size, sha256: doc.sha256, contactId: doc.contactId, invoiceId: doc.invoiceId },
    });
  });
  return { ok: true };
}

export const documentListSelect = {
  id: true,
  title: true,
  kind: true,
  fileName: true,
  mimeType: true,
  size: true,
  expiresOn: true,
  note: true,
  createdAt: true,
  contact: { select: { id: true, name: true } },
  invoice: { select: { id: true, kind: true, number: true } },
  entity: { select: { id: true, name: true } },
} as const;
