import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { uploadDocument } from "@/modules/documents/documents-data";
import { aiCost } from "@/modules/finance/ai-chat";
import { aiFor, recordAiUsage } from "@/modules/finance/ai-usage-data";
import { PostingError } from "@/modules/finance/post-entry";
import { saveDraft } from "@/modules/operations/invoice-posting";
import { dueDateFor } from "@/modules/operations/invoices";
import { DOC_PROMPT, docSchema, readDocDetails, readDollars, type DocDetails } from "./finance-basics";

/**
 * Photos and scans uploaded in the Augustan OS home chat. Each is saved in Augustan Finance →
 * Documents. When AI mode is on (paid; only organizations allowed to send data), the AI reads the
 * vendor, date, total and number to fill the card. Nothing is recorded until a person presses
 * "Send to Augustan Finance", which saves a DRAFT bill with the document attached.
 */

export class ChatDocError extends Error {}

let client: Anthropic | undefined;
const claude = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 60_000 }));

/** What's stored on the chat message: amounts as text (JSON has no bigint). */
export type StoredDetails = { kind: DocDetails["kind"]; vendor: string; date: string | null; total: string | null; reference: string; billId?: string; aiCost?: string | null };

const READABLE = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

export async function uploadChatDocument(ctx: MemberContext, file: File): Promise<void> {
  const name = (file.name || "photo").slice(0, 120);
  const saved = await uploadDocument(ctx, file, { title: name.replace(/\.[a-z0-9]+$/i, "") || "Photo", kind: "RECEIPT", expiresOn: "", note: "Uploaded in the Augustan OS chat." }, {});
  if ("error" in saved) throw new ChatDocError(saved.error);
  const doc = await db.document.findUniqueOrThrow({ where: { id: saved.id }, select: { mimeType: true } });

  let details: StoredDetails | null = null;
  let usage: { model: string; inputTokens: number; outputTokens: number } | null = null;
  let note = "";
  const ai = await aiFor(ctx.organization);
  if (ai.on && READABLE.has(doc.mimeType)) {
    const read = await readWithAi(ai.model, doc.mimeType, new Uint8Array(await file.arrayBuffer()));
    if ("error" in read) note = ` The AI couldn't read it (${read.error}): type the details below.`;
    else {
      usage = { model: ai.model, inputTokens: read.inputTokens, outputTokens: read.outputTokens };
      await recordAiUsage(ctx.organization.id, "chat-upload", ai.model, read.inputTokens, read.outputTokens, ctx.user.id);
      details = { ...read.details, total: read.details.total?.toString() ?? null, aiCost: aiCost(ai.model, read.inputTokens, read.outputTokens) };
      if (read.details.kind === "BILL") await db.document.update({ where: { id: saved.id }, data: { kind: "INVOICE_COPY" } });
    }
  } else if (!ai.on) {
    note = " Type its details below to send it to Augustan Finance as a draft bill.";
  }

  await db.chatMessage.create({
    data: {
      userId: ctx.user.id,
      organizationId: ctx.organization.id,
      question: `Uploaded ${name}`,
      mode: details ? "ai" : "upload",
      answer: details ? "Saved to Documents. Here's what I read: check it, then send it to Augustan Finance." : `Saved to Augustan Finance → Documents.${note}`,
      documentId: saved.id,
      docDetails: details ?? { kind: "OTHER", vendor: "", date: null, total: null, reference: "" },
      ...(usage ?? {}),
    },
  });
}

export async function readWithAi(model: string, mime: string, bytes: Uint8Array): Promise<{ details: DocDetails; inputTokens: number; outputTokens: number } | { error: string }> {
  const data = Buffer.from(bytes).toString("base64");
  const media: Anthropic.ContentBlockParam =
    mime === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: mime as "image/png" | "image/jpeg" | "image/webp", data } };
  let response: Anthropic.Message;
  try {
    response = await claude().messages.create({
      model,
      max_tokens: 1000,
      messages: [{ role: "user", content: [media, { type: "text", text: DOC_PROMPT }] }],
      output_config: { effort: "low", format: { type: "json_schema", schema: docSchema as unknown as Record<string, unknown> } },
    });
  } catch (error) {
    console.error("AI document reading failed:", error);
    if (error instanceof Anthropic.APIError) return { error: `the Claude API returned an error (${error.status ?? "no connection"})` };
    return { error: "the AI couldn't be reached" };
  }
  if (response.stop_reason === "refusal") return { error: "it declined" };
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const details = readDocDetails(text);
  if (!details) return { error: "its answer wasn't readable" };
  return { details, inputTokens: response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0), outputTokens: response.usage.output_tokens };
}

export type SendForm = { messageId: string; vendor: string; date: string; total: string; reference: string; accountId: string };

/**
 * Sends an uploaded document's details to Augustan Finance: a DRAFT bill (nothing in the books
 * until someone records it on the Bills page) with the document attached. A new vendor is added
 * when no vendor has that name. Audited.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function sendToFinance(ctx: MemberContext, f: SendForm): Promise<string> {
  const organizationId = ctx.organization.id;
  if (!UUID.test(f.messageId)) throw new ChatDocError("Upload not found.");
  const message = await db.chatMessage.findFirst({ where: { id: f.messageId, userId: ctx.user.id, organizationId, documentId: { not: null } } });
  if (!message?.documentId) throw new ChatDocError("Upload not found.");
  const stored = (message.docDetails ?? {}) as StoredDetails;
  if (stored.billId) throw new ChatDocError("Already sent to Augustan Finance.");
  const vendor = f.vendor.trim().replace(/\s+/g, " ").slice(0, 120);
  if (!vendor) throw new ChatDocError("Type the vendor's name.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) throw new ChatDocError("Choose the date on the document.");
  const total = readDollars(f.total);
  if (!total || total <= 0n) throw new ChatDocError("Type the total, e.g. 125.40.");
  if (!UUID.test(f.accountId)) throw new ChatDocError("Choose what it was for (the account).");
  // The account chosen says which company the bill belongs to.
  const account = await db.ledgerAccount.findFirst({ where: { id: f.accountId, archivedAt: null, type: "EXPENSE", entity: { organizationId, archivedAt: null } } });
  if (!account) throw new ChatDocError("Choose what it was for (the account).");
  const entity = { id: account.entityId };
  const issueDate = new Date(`${f.date}T00:00:00Z`);

  try {
    const billId = await db.$transaction(async (tx) => {
      let contact = await tx.contact.findFirst({ where: { organizationId, archivedAt: null, name: { equals: vendor, mode: "insensitive" } } });
      if (contact && !contact.isVendor) throw new ChatDocError(`${contact.name} is a customer, not a vendor. Mark them as a vendor on their page first.`);
      if (!contact) {
        contact = await tx.contact.create({ data: { organizationId, name: vendor, isCustomer: false, isVendor: true } });
        await recordAudit(tx, { organizationId, actorId: ctx.user.id, action: "create", objectType: "Contact", objectId: contact.id, after: { name: vendor, isVendor: true, from: "OS chat upload" } });
      }
      const bill = await saveDraft(tx, {
        organizationId,
        actorId: ctx.user.id,
        draft: {
          kind: "BILL",
          entityId: entity.id,
          contactId: contact.id,
          reference: f.reference.trim().slice(0, 60) || null,
          issueDate,
          dueDate: dueDateFor(issueDate, contact.paymentTermsDays),
          locationId: null,
          memo: "From a document uploaded in the Augustan OS chat",
          lines: [{ description: "From uploaded document", quantityMilli: 1000, unitPrice: total, accountId: account.id }],
        },
      });
      await tx.document.update({ where: { id: message.documentId! }, data: { invoiceId: bill.id, entityId: entity.id, contactId: contact.id } });
      await tx.chatMessage.update({ where: { id: message.id }, data: { docDetails: { ...stored, billId: bill.id } } });
      await recordAudit(tx, {
        organizationId,
        actorId: ctx.user.id,
        action: "create",
        objectType: "Invoice",
        objectId: bill.id,
        after: auditJson({ kind: "BILL", draft: true, vendor: contact.name, total, date: f.date, documentId: message.documentId, from: "OS chat" }),
      });
      return bill.id;
    });
    return billId;
  } catch (e) {
    if (e instanceof PostingError) throw new ChatDocError(e.message);
    throw e;
  }
}
