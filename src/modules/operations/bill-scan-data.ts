import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { pdfText } from "@/lib/pdf-text";
import type { MemberContext } from "@/lib/session";
import { uploadDocument } from "@/modules/documents/documents-data";
import { aiCost } from "@/modules/finance/ai-chat";
import { aiFor, recordAiUsage } from "@/modules/finance/ai-usage-data";
import { PostingError } from "@/modules/finance/post-entry";
import { isCashAccount } from "@/modules/finance/reports";
import { readWithAi } from "@/modules/os/chat-documents";
import { billDuplicates } from "./bills";
import { fromAi, fromStored, readBillText, readReview, toStored, type ReadBill, type ReadMethod, type ReviewInput } from "./bill-reader";
import { lineAccountTypes, saveDraft } from "./invoice-posting";
import { dueDateFor, PAYABLE_CODE, RECEIVABLE_CODE } from "./invoices";

/**
 * Bills → Read a bill. A PDF or photo is saved in Documents, then read: a PDF with text by our
 * own reader (free), a photo or scan by the AI only when AI mode is on for this organization
 * (paid; only organizations allowed to send data). Nothing is made until a person checks the
 * fields and presses "Make a draft bill"; the draft goes through the usual Bills screens.
 */

const AI_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);
/** A PDF with fewer letters than this is treated as a scan. */
const MIN_TEXT = 40;

export class ScanError extends Error {}

async function vendorsOf(organizationId: string) {
  return db.contact.findMany({ where: { organizationId, archivedAt: null, isVendor: true }, select: { id: true, name: true, paymentTermsDays: true, defaultAccountCode: true }, orderBy: { name: "asc" } });
}

/** Uploads and reads a bill. Returns the document's id for the review screen. */
export async function scanBill(ctx: MemberContext, file: File, entityId: string): Promise<{ id: string } | { error: string }> {
  const organizationId = ctx.organization.id;
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId, archivedAt: null }, select: { id: true, name: true, legalName: true } });
  if (!entity) return { error: "Choose the company the bill is for." };
  const name = (file.name || "bill").slice(0, 120);
  const saved = await uploadDocument(ctx, file, { title: name.replace(/\.[a-z0-9]+$/i, "") || "Bill", kind: "INVOICE_COPY", expiresOn: "", note: "Uploaded in Bills → Read a bill." }, { entityId: entity.id });
  if ("error" in saved) return saved;
  const doc = await db.document.findUniqueOrThrow({ where: { id: saved.id }, select: { mimeType: true } });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const vendors = await vendorsOf(organizationId);
  const own = (await db.entity.findMany({ where: { organizationId }, select: { name: true, legalName: true } })).flatMap((e) => [e.name, e.legalName ?? ""]);

  let read: ReadBill | null = null;
  let method: ReadMethod = "none";
  let cost: string | null = null;
  const notes: string[] = [];
  if (doc.mimeType === "application/pdf") {
    const text = pdfText(bytes);
    const lines = text.pages.flat();
    if (text.encrypted) notes.push("The PDF is locked with a password, so its text couldn't be read.");
    else if (lines.join("").replace(/[^a-z0-9]/gi, "").length >= MIN_TEXT) {
      read = readBillText(lines, vendors, own);
      method = "pdf-text";
    } else notes.push("The PDF has no text in it (it's a scan).");
  }
  const ai = await aiFor(ctx.organization);
  const missing = !read || read.total === null || read.vendor === null;
  if (missing && ai.on && AI_TYPES.has(doc.mimeType)) {
    const r = await readWithAi(ai.model, doc.mimeType, bytes);
    if ("error" in r) notes.push(`The AI couldn't read it (${r.error}).`);
    else {
      const fromPicture = fromAi(r.details, vendors);
      // Keep what the free reader found; the AI fills the gaps.
      read = read
        ? { ...read, vendor: read.vendor ?? fromPicture.vendor, vendorId: read.vendorId ?? fromPicture.vendorId, reference: read.reference ?? fromPicture.reference, issueDate: read.issueDate ?? fromPicture.issueDate, total: read.total ?? fromPicture.total, notes: [...read.notes, "The AI filled in what the text didn't show."] }
        : fromPicture;
      method = "ai";
      await recordAiUsage(organizationId, "bill-reading", ai.model, r.inputTokens, r.outputTokens, ctx.user.id);
      cost = aiCost(ai.model, r.inputTokens, r.outputTokens);
    }
  } else if (!read && !ai.on) {
    notes.push(doc.mimeType === "application/pdf" ? "Type the details below." : "Photos are read only when AI mode is on. Type the details below.");
  }
  const result: ReadBill = read ?? { vendor: null, vendorId: null, reference: null, issueDate: null, dueDate: null, termsDays: null, total: null, notes: [] };
  result.notes = [...notes, ...result.notes];
  await db.document.update({ where: { id: saved.id }, data: { readDetails: toStored(result, method, cost) } });
  return { id: saved.id };
}

/** Bills read but not made into a draft yet (newest first). */
export async function waitingScans(organizationId: string) {
  const docs = await db.document.findMany({
    where: { organizationId, invoiceId: null, NOT: { readDetails: { equals: Prisma.AnyNull } }, kind: "INVOICE_COPY" },
    orderBy: { createdAt: "desc" },
    take: 25,
    select: { id: true, title: true, fileName: true, createdAt: true, readDetails: true, entity: { select: { name: true, currency: true } } },
  });
  return docs.flatMap((d) => {
    const r = fromStored(d.readDetails);
    return r ? [{ id: d.id, title: d.title, fileName: d.fileName, createdAt: d.createdAt, company: d.entity?.name ?? null, currency: d.entity?.currency ?? "USD", read: r }] : [];
  });
}

/** Everything the review screen needs. Null when the document isn't this organization's or was already made into a bill. */
export async function loadScan(organizationId: string, documentId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(documentId)) return null;
  const doc = await db.document.findFirst({
    where: { id: documentId, organizationId, invoiceId: null, NOT: { readDetails: { equals: Prisma.AnyNull } } },
    select: { id: true, title: true, fileName: true, mimeType: true, entityId: true, readDetails: true },
  });
  const read = doc ? fromStored(doc.readDetails) : null;
  if (!doc || !read || !doc.entityId) return null;
  const entity = await db.entity.findFirst({
    where: { id: doc.entityId, organizationId },
    select: {
      id: true,
      name: true,
      legalName: true,
      currency: true,
      locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true } },
      accounts: {
        where: { archivedAt: null, type: { in: lineAccountTypes.BILL }, code: { notIn: [RECEIVABLE_CODE, PAYABLE_CODE] } },
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true, type: true },
      },
    },
  });
  if (!entity) return null;
  const vendors = await vendorsOf(organizationId);
  const vendor = vendors.find((v) => v.id === read.vendorId) ?? null;
  const accounts = entity.accounts.filter((a) => !isCashAccount(a.code, a.type));
  const account = vendor?.defaultAccountCode ? accounts.find((a) => a.code === vendor.defaultAccountCode) : undefined;
  let dueDate = read.dueDate;
  if (!dueDate && read.issueDate) dueDate = dueDateFor(new Date(`${read.issueDate}T00:00:00Z`), vendor?.paymentTermsDays ?? 30).toISOString().slice(0, 10);
  // Bills of this vendor that this one may repeat (same number, or same total within 10 days).
  let duplicates: { id: string; number: number | null; reference: string | null; exact: boolean }[] = [];
  if (vendor && read.total !== null && read.issueDate) {
    const others = await db.invoice.findMany({
      where: { kind: "BILL", entityId: entity.id, contactId: vendor.id, status: { in: ["OPEN", "PAID"] } },
      select: { id: true, number: true, contactId: true, reference: true, total: true, issueDate: true, status: true },
    });
    const d = billDuplicates({ id: "", contactId: vendor.id, reference: read.reference, total: read.total, issueDate: new Date(`${read.issueDate}T00:00:00Z`), status: "DRAFT" }, others);
    duplicates = [...(d.exact ? [{ ...d.exact, exact: true }] : []), ...d.similar.map((s) => ({ ...s, exact: false }))].map((b) => ({ id: b.id, number: b.number, reference: b.reference, exact: b.exact }));
  }
  return { doc, read, entity: { id: entity.id, name: entity.legalName ?? entity.name, currency: entity.currency, locations: entity.locations }, accounts, vendors, vendor, startAccountId: account?.id ?? "", dueDate, duplicates };
}

/** Makes a DRAFT bill from the checked fields, with the document attached. Audited. */
export async function draftFromScan(ctx: MemberContext, documentId: string, input: ReviewInput): Promise<string> {
  const organizationId = ctx.organization.id;
  const scan = await loadScan(organizationId, documentId);
  if (!scan) throw new ScanError("That bill was already made into a draft, or isn't here.");
  const r = readReview(input);
  if ("error" in r) throw new ScanError(r.error);
  if (!scan.accounts.some((a) => a.id === r.accountId)) throw new ScanError("Choose what the bill was for (the account).");
  if (r.locationId && !scan.entity.locations.some((l) => l.id === r.locationId)) throw new ScanError("Choose a shop of this company.");
  const issueDate = new Date(`${r.issueDate}T00:00:00Z`);
  try {
    return await db.$transaction(async (tx) => {
      let contact = r.contactId ? await tx.contact.findFirst({ where: { id: r.contactId, organizationId, archivedAt: null } }) : null;
      if (r.contactId && !contact) throw new ScanError("Choose the vendor.");
      if (!contact && r.newVendor) {
        contact = await tx.contact.findFirst({ where: { organizationId, archivedAt: null, name: { equals: r.newVendor, mode: "insensitive" } } });
        if (!contact) {
          contact = await tx.contact.create({ data: { organizationId, name: r.newVendor, isCustomer: false, isVendor: true } });
          await recordAudit(tx, { organizationId, actorId: ctx.user.id, action: "create", objectType: "Contact", objectId: contact.id, after: { name: r.newVendor, isVendor: true, from: "Read a bill" } });
        }
      }
      if (!contact) throw new ScanError("Choose the vendor.");
      if (!contact.isVendor) throw new ScanError(`${contact.name} is a customer, not a vendor. Mark them as a vendor on their page first.`);
      const claimed = await tx.document.updateMany({ where: { id: scan.doc.id, organizationId, invoiceId: null }, data: { contactId: contact.id } });
      if (claimed.count !== 1) throw new ScanError("That bill was already made into a draft.");
      const bill = await saveDraft(tx, {
        organizationId,
        actorId: ctx.user.id,
        draft: {
          kind: "BILL",
          entityId: scan.entity.id,
          contactId: contact.id,
          reference: r.reference,
          issueDate,
          dueDate: r.dueDate ? new Date(`${r.dueDate}T00:00:00Z`) : dueDateFor(issueDate, contact.paymentTermsDays),
          locationId: r.locationId,
          memo: `Read from ${scan.doc.fileName}`.slice(0, 200),
          lines: [{ description: r.description, quantityMilli: 1000, unitPrice: r.total, accountId: r.accountId }],
        },
      });
      await tx.document.update({ where: { id: scan.doc.id }, data: { invoiceId: bill.id } });
      await recordAudit(tx, {
        organizationId,
        actorId: ctx.user.id,
        action: "create",
        objectType: "BillScan",
        objectId: scan.doc.id,
        after: auditJson({ billId: bill.id, vendor: contact.name, total: r.total, method: scan.read.method, changed: changedFields(scan.read, r, contact.id) }),
      });
      return bill.id;
    });
  } catch (e) {
    if (e instanceof PostingError) throw new ScanError(e.message);
    throw e;
  }
}

/** Which read fields the person changed (kept in the audit, to see how well reading works). */
function changedFields(read: { vendorId: string | null; reference: string | null; issueDate: string | null; total: bigint | null }, r: { reference: string | null; issueDate: string; total: bigint }, contactId: string): string[] {
  const out: string[] = [];
  if (read.vendorId !== contactId) out.push("vendor");
  if ((read.reference ?? null) !== r.reference) out.push("reference");
  if (read.issueDate !== r.issueDate) out.push("date");
  if (read.total !== r.total) out.push("total");
  return out;
}

/** Deletes a read bill that won't become a bill (members; the document goes too). Audited. */
export async function discardScan(ctx: MemberContext, documentId: string): Promise<void> {
  const organizationId = ctx.organization.id;
  await db.$transaction(async (tx) => {
    const doc = await tx.document.findFirst({ where: { id: documentId, organizationId, invoiceId: null, NOT: { readDetails: { equals: Prisma.AnyNull } } }, select: { id: true, title: true } });
    if (!doc) throw new ScanError("That bill isn't waiting any more.");
    await tx.document.delete({ where: { id: doc.id } });
    await recordAudit(tx, { organizationId, actorId: ctx.user.id, action: "delete", objectType: "BillScan", objectId: doc.id, before: { title: doc.title } });
  });
}
