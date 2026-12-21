// Documents (Module 8): pure rules (no database), tested in tests/documents.test.ts.
//
// Files are kept in the database. The server action body limit is 4 MB, so one file can be
// up to 3.5 MB, and each organization up to 100 MB, which keeps the free database tier safe.
// The file's type comes from its first bytes, never from its name or the browser.

export const MAX_FILE_BYTES = 3_500_000;
export const ORGANIZATION_QUOTA_BYTES = 100_000_000;
/** Documents that run out within this many days are shown as "soon". */
export const EXPIRY_WARNING_DAYS = 60;

export const documentKinds = {
  INVOICE_COPY: "Vendor invoice",
  RECEIPT: "Receipt",
  CONTRACT: "Contract or lease",
  INSURANCE: "Insurance certificate",
  LICENSE: "License",
  PERMIT: "Permit or inspection",
  OTHER: "Other",
} as const;
export type DocumentKindKey = keyof typeof documentKinds;

export type FileType = { mime: string; ext: string; inline: boolean };

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** PDF, PNG, JPEG, WebP or HEIC (iPhone photos), from the first bytes; null for anything else. */
export function detectFileType(b: Uint8Array): FileType | null {
  if (b.length < 12) return null;
  if (ascii(b, 0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf", inline: true };
  if (starts(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png", inline: true };
  if (starts(b, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg", inline: true };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { mime: "image/webp", ext: "webp", inline: true };
  if (ascii(b, 4, 8) === "ftyp" && ["heic", "heix", "mif1", "msf1", "hevc"].includes(ascii(b, 8, 12))) {
    // Most browsers can't show HEIC, so it is downloaded instead.
    return { mime: "image/heic", ext: "heic", inline: false };
  }
  return null;
}

/** Names that suggest a tax ID or Social Security number: those aren't stored until files are encrypted. */
export function looksSensitive(text: string): boolean {
  return /\bw[-\s]?9\b|\bssn\b|social security|\btin\b|tax\s?id|\bitin\b/i.test(text);
}

/** A file name safe for a download header: letters, digits, spaces, dots and dashes, with the real extension. */
export function safeFileName(name: string, ext: string): string {
  const base = name.replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9 ._-]/g, "").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim().slice(0, 80) || "document";
  return `${base}.${ext}`;
}

export type DocumentText = { title: string; kind: string; expiresOn: string; note: string };
export type DocumentValues = { title: string; kind: DocumentKindKey; expiresOn: string | null; note: string };

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * Checks an upload: the file (size, type, quota) and the typed details. The title defaults
 * to the file's name.
 */
export function readUpload(
  input: DocumentText,
  file: { name: string; size: number; head: Uint8Array },
  usedBytes: number,
): { values: DocumentValues; type: FileType } | { error: string } {
  if (file.size === 0) return { error: "Choose a file to upload." };
  if (file.size > MAX_FILE_BYTES) return { error: `That file is ${(file.size / 1_000_000).toFixed(1)} MB. Files can be up to 3.5 MB: scan at a lower resolution or split it.` };
  if (usedBytes + file.size > ORGANIZATION_QUOTA_BYTES) return { error: "Your organization's 100 MB of documents is full. Delete old files first." };
  const type = detectFileType(file.head);
  if (!type) return { error: "Upload a PDF or a photo (PNG, JPEG, WebP or HEIC)." };
  const title = (input.title.trim() || file.name.replace(/\.[^.]*$/, "")).slice(0, 120);
  if (looksSensitive(title) || looksSensitive(file.name)) {
    return { error: "Don't upload W-9s or anything with a Social Security or tax ID number: files aren't encrypted yet. Tick \"W-9 on file\" on the vendor instead." };
  }
  if (!(input.kind in documentKinds)) return { error: "Choose what kind of document it is." };
  const expiresOn = input.expiresOn.trim();
  if (expiresOn && !isDate(expiresOn)) return { error: "The expiry date isn't a date." };
  return { values: { title, kind: input.kind as DocumentKindKey, expiresOn: expiresOn || null, note: input.note.trim().slice(0, 500) }, type };
}

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;

export type ExpiryStatus = { status: "expired" | "soon" | "ok"; daysLeft: number };

/** Whether a document has run out, runs out within 60 days, or is fine; null without a date. */
export function expiryStatus(expiresOn: string | null, today: string, warnDays = EXPIRY_WARNING_DAYS): ExpiryStatus | null {
  if (!expiresOn) return null;
  const daysLeft = dayNumber(expiresOn) - dayNumber(today);
  return { status: daysLeft < 0 ? "expired" : daysLeft <= warnDays ? "soon" : "ok", daysLeft };
}

/** "Expired 3 days ago", "Expires today", "Expires in 12 days", "Expires 2027-06-30". */
export function expiryText(s: ExpiryStatus, expiresOn: string): string {
  if (s.daysLeft < 0) return `Expired ${-s.daysLeft} day${s.daysLeft === -1 ? "" : "s"} ago`;
  if (s.daysLeft === 0) return "Expires today";
  if (s.status === "soon") return `Expires in ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"}`;
  return `Expires ${expiresOn}`;
}

/** Documents expired or running out soon, the most urgent first. */
export function needsRenewal<T extends { expiresOn: string | null }>(docs: readonly T[], today: string): (T & { expiry: ExpiryStatus })[] {
  return docs
    .flatMap((d) => {
      const expiry = expiryStatus(d.expiresOn, today);
      return expiry && expiry.status !== "ok" ? [{ ...d, expiry }] : [];
    })
    .sort((a, b) => a.expiry.daysLeft - b.expiry.daysLeft);
}

/** 1,234,567 bytes → "1.2 MB"; 2,048 → "2 KB". */
export function sizeText(bytes: number): string {
  if (bytes === 0) return "0 KB";
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/** Checks edited details (title, kind, expiry date, note). */
export function readDetails(input: DocumentText): { values: DocumentValues } | { error: string } {
  const title = input.title.trim().slice(0, 120);
  if (title.length < 1) return { error: "Give the document a title." };
  if (looksSensitive(title)) return { error: "Don't keep W-9s or anything with a tax ID here: files aren't encrypted yet." };
  if (!(input.kind in documentKinds)) return { error: "Choose what kind of document it is." };
  const expiresOn = input.expiresOn.trim();
  if (expiresOn && !isDate(expiresOn)) return { error: "The expiry date isn't a date." };
  return { values: { title, kind: input.kind as DocumentKindKey, expiresOn: expiresOn || null, note: input.note.trim().slice(0, 500) } };
}

/** Where to go back to after a form: only a path inside the app. */
export function safeReturn(path: string, fallback = "/documents"): string {
  return /^\/(?!\/)[A-Za-z0-9/_\-?=&%.]*$/.test(path) && !path.includes("\\") ? path : fallback;
}
