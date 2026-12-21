"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { readDetails, safeReturn } from "@/modules/documents/documents";
import { deleteDocument, updateDocument, uploadDocument } from "@/modules/documents/documents-data";

// Members and above add and edit documents; only admins and owners delete them.

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

function back(form: FormData, key: "error" | "done", message: string): never {
  const path = safeReturn(text(form, "returnTo"));
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  params.set(key, message);
  redirect(`${base}?${params}#documents`);
}

export async function uploadDocumentAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) back(form, "error", "Choose a file to upload.");
  const result = await uploadDocument(
    ctx,
    file as File,
    { title: text(form, "title"), kind: text(form, "kind"), expiresOn: text(form, "expiresOn"), note: text(form, "note") },
    { entityId: text(form, "entityId") || undefined, contactId: text(form, "contactId") || undefined, invoiceId: text(form, "invoiceId") || undefined },
  );
  if ("error" in result && result.error) back(form, "error", result.error);
  back(form, "done", "Document added.");
}

export async function editDocumentAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const read = readDetails({ title: text(form, "title"), kind: text(form, "kind"), expiresOn: text(form, "expiresOn"), note: text(form, "note") });
  if ("error" in read) back(form, "error", read.error);
  const result = await updateDocument(ctx, text(form, "id"), read.values);
  if ("error" in result && result.error) back(form, "error", result.error);
  back(form, "done", "Document saved.");
}

export async function deleteDocumentAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const result = await deleteDocument(ctx, text(form, "id"));
  if ("error" in result && result.error) back(form, "error", result.error);
  back(form, "done", "Document deleted.");
}
