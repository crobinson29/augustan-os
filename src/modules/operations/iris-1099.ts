/**
 * Filing Forms 1099-NEC through the IRS's IRIS Taxpayer Portal (the only e-file channel since FIRE closed
 * in November 2026). Pure: no database (tested in tests/iris-1099.test.ts).
 *
 * The IRS only accepts CSV uploads made from the template downloaded inside the portal, with the headers
 * exactly as written there, and it posts each year's template when the portal opens. So Augustan never
 * guesses the layout: the person pastes (or uploads) the template's header row, each header is matched to
 * what Augustan knows (`fieldFor`), and the file is written with those headers in that order. Headers it
 * can't place stay blank and are listed, so nothing is filled in by guesswork.
 */
import { yearEndDue } from "@/modules/payroll/tax-dates";
import type { TaxIdKind } from "@/lib/tax-ids";

// ─── Addresses ──────────────────────────────────────────────────────────────

/** US states, DC and the territories the IRS accepts as a state code. */
export const US_STATES = new Set(
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR GU VI AS MP".split(" "),
);

export type UsAddress = { line1: string; line2: string; city: string; state: string; zip: string };

/**
 * Reads a free-text US address ("123 Main St\nSuite 4\nSpringfield, IL 62701" or all on one line with
 * commas). The last part must be "City, ST 12345" (or ZIP+4). Null when it can't be read.
 */
export function parseUsAddress(text: string | null | undefined): UsAddress | null {
  if (!text) return null;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  // One line with commas: "123 Main St, Suite 4, Springfield, IL 62701".
  const parts = lines.length === 1 ? lines[0].split(/\s*,\s*/) : lines;
  const last = parts.length === 1 ? parts[0] : parts[parts.length - 1];
  let city: string;
  let rest: string;
  let street: string[];
  const tail = /^(.*?)[,\s]+([A-Za-z]{2})\.?\s+(\d{5}(?:-?\d{4})?)$/.exec(last);
  if (tail && tail[1].trim() && lines.length > 1) {
    city = tail[1].trim().replace(/,$/, "");
    rest = `${tail[2]} ${tail[3]}`;
    street = parts.slice(0, -1);
  } else {
    // "…, Springfield, IL 62701": the city is its own part, the state and ZIP the last.
    const stZip = /^([A-Za-z]{2})\.?\s+(\d{5}(?:-?\d{4})?)$/.exec(last);
    if (!stZip || parts.length < 3) return null;
    city = parts[parts.length - 2];
    rest = `${stZip[1]} ${stZip[2]}`;
    street = parts.slice(0, -2);
  }
  const [state, zipRaw] = rest.split(" ");
  const st = state.toUpperCase();
  if (!US_STATES.has(st) || street.length === 0 || !city) return null;
  const digits = zipRaw.replace("-", "");
  const zip = digits.length === 9 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
  return { line1: street[0], line2: street.slice(1).join(", "), city, state: st, zip };
}

// ─── Who files and who gets one ─────────────────────────────────────────────

export type Payer = { name: string; ein: string | null; address: string | null; phone: string | null };
export type Recipient = {
  contactId: string;
  name: string;
  /** Box 1: nonemployee compensation paid by cash, check or bank transfer (cents). */
  amount: bigint;
  taxIdKind: TaxIdKind | null;
  /** The 9 digits from the encrypted store, or null when none is saved (or it can't be read). */
  taxId: string | null;
  address: string | null;
  email: string | null;
  w9OnFile: boolean;
};

export type Problem = { level: "block" | "warn"; text: string };

/** What stops the payer (the company) from filing. */
export function payerProblems(p: Payer): Problem[] {
  const out: Problem[] = [];
  if (!p.ein || !/^\d{9}$/.test(p.ein)) out.push({ level: "block", text: "The company's EIN isn't set (Payroll → Settings → Federal EIN)." });
  if (!p.address) out.push({ level: "block", text: "The company's address isn't set (Payroll → Settings → Employer address)." });
  else if (!parseUsAddress(p.address)) out.push({ level: "block", text: 'The company\'s address can\'t be read: end it with a line like "Springfield, IL 62701".' });
  return out;
}

/** What stops one vendor's form, and what to check. */
export function recipientProblems(r: Recipient): Problem[] {
  const out: Problem[] = [];
  if (r.amount <= 0n) out.push({ level: "block", text: "Nothing reportable was paid." });
  if (!r.taxIdKind || !r.taxId || !/^\d{9}$/.test(r.taxId)) out.push({ level: "block", text: "No tax ID: an admin adds it from the W-9 on the vendor's Details." });
  if (!r.address) out.push({ level: "block", text: "No address on the vendor's Details." });
  else if (!parseUsAddress(r.address)) out.push({ level: "block", text: 'The address can\'t be read: end it with a line like "Springfield, IL 62701".' });
  if (!r.w9OnFile) out.push({ level: "warn", text: "No W-9 on file: the name and tax ID should come from one." });
  if (r.taxIdKind === "SSN" && splitName(r.name).last === "") out.push({ level: "warn", text: "One-word name with an SSN: the IRS needs a first and last name." });
  return out;
}

export const hasBlocker = (ps: readonly Problem[]) => ps.some((p) => p.level === "block");

/** A person's name split for first/last columns: the first word, then the rest. */
export function splitName(name: string): { first: string; last: string } {
  const words = name.trim().split(/\s+/);
  return { first: words[0] ?? "", last: words.slice(1).join(" ") };
}

/** The type of a recipient's TIN: an "SSN" starting with 9 is an ITIN. */
export function tinType(kind: TaxIdKind, digits: string): "SSN" | "EIN" | "ITIN" {
  if (kind === "EIN") return "EIN";
  return digits.startsWith("9") ? "ITIN" : "SSN";
}

/** When the forms are due to the IRS and to vendors: January 31, or the next business day. */
export const necDueDate = (year: number) => yearEndDue(year);

// ─── Matching the template's headers ────────────────────────────────────────

export type Field =
  | "taxYear"
  | "formType"
  | "accountNumber"
  | "box1"
  | "box2"
  | "box4"
  | "secondTin"
  | "fatca"
  | "payerTinType"
  | "payerTin"
  | "payerName"
  | "payerName2"
  | "payerAddress1"
  | "payerAddress2"
  | "payerCity"
  | "payerState"
  | "payerZip"
  | "payerCountry"
  | "payerPhone"
  | "recipientTinType"
  | "recipientTin"
  | "recipientName"
  | "recipientBusinessName"
  | "recipientFirstName"
  | "recipientMiddleName"
  | "recipientLastName"
  | "recipientSuffix"
  | "recipientName2"
  | "recipientAddress1"
  | "recipientAddress2"
  | "recipientCity"
  | "recipientState"
  | "recipientZip"
  | "recipientCountry"
  | "recipientEmail";

export const FIELD_LABELS: Record<Field, string> = {
  taxYear: "Tax year",
  formType: "Form (1099-NEC)",
  accountNumber: "Account number (Augustan's vendor reference)",
  box1: "Box 1: nonemployee compensation",
  box2: "Box 2: direct sales of $5,000+ (N)",
  box4: "Box 4: federal income tax withheld (blank: none)",
  secondTin: "Second TIN notice (N)",
  fatca: "FATCA filing requirement (N)",
  payerTinType: "Payer TIN type (EIN)",
  payerTin: "Payer EIN",
  payerName: "Payer name (the company's legal name)",
  payerName2: "Payer second name line (blank)",
  payerAddress1: "Payer street",
  payerAddress2: "Payer address line 2",
  payerCity: "Payer city",
  payerState: "Payer state",
  payerZip: "Payer ZIP",
  payerCountry: "Payer country (US)",
  payerPhone: "Payer phone",
  recipientTinType: "Recipient TIN type",
  recipientTin: "Recipient TIN",
  recipientName: "Recipient name",
  recipientBusinessName: "Recipient business name (EIN vendors)",
  recipientFirstName: "Recipient first name (SSN vendors)",
  recipientMiddleName: "Recipient middle name (blank)",
  recipientLastName: "Recipient last name (SSN vendors)",
  recipientSuffix: "Recipient suffix (blank)",
  recipientName2: "Recipient second name line (blank)",
  recipientAddress1: "Recipient street",
  recipientAddress2: "Recipient address line 2",
  recipientCity: "Recipient city",
  recipientState: "Recipient state",
  recipientZip: "Recipient ZIP",
  recipientCountry: "Recipient country (US)",
  recipientEmail: "Recipient email",
};

/** A header as plain words: lower case, no asterisks, quotes or punctuation. */
const words = (h: string) =>
  h
    .toLowerCase()
    .replace(/\(required\)/g, " ")
    .replace(/['’]s\b/g, "")
    .replace(/[*"'’:()#.\-/_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Whether a header marks its column as required (an asterisk or "(required)"). */
export const isRequired = (h: string) => /\*|\(required\)/i.test(h);

/**
 * What a template header holds, or null when Augustan doesn't know (left blank). Box and state-tax
 * columns are checked first, so "Payer's state no." isn't taken for the payer's state.
 */
export function fieldFor(header: string): Field | null {
  const t = words(header);
  if (!t) return null;
  // State tax boxes (5–7) and anything for a state program: Augustan doesn't fill these.
  if (/\bbox ?[567]\b|state tax withheld|state income|state no\b|state number|state id|state identification|combined federal|cfsf|cf sf/.test(t)) return null;
  if (/\bbox ?1\b|nonemployee comp/.test(t)) return "box1";
  if (/\bbox ?2\b|direct sales/.test(t)) return "box2";
  if (/\bbox ?3\b|golden parachute/.test(t)) return null;
  if (/\bbox ?4\b|federal income tax withheld|federal tax withheld/.test(t)) return "box4";
  if (/second tin|2nd tin/.test(t)) return "secondTin";
  if (/fatca/.test(t)) return "fatca";
  if (/corrected|void|foreign|province|postal code foreign|ein status|tin status/.test(t)) return null;
  if (/account number|account no\b/.test(t)) return "accountNumber";
  if (/\btax year\b|^year$|form year/.test(t)) return "taxYear";
  if (/^form( type)?$|form type/.test(t)) return "formType";

  const role = /\b(payer|issuer|filer)\b/.test(t) ? "payer" : /\b(recipient|payee)\b/.test(t) ? "recipient" : null;
  if (!role) return null;
  const f = (name: string) => `${role}${name}` as Field;
  if (/tin type|type of tin|tin kind|identification number type|tax id type/.test(t)) return f("TinType");
  if (/\btin\b|taxpayer identification|\bssn\b|\bein\b|tax id/.test(t)) return f("Tin");
  if (/e ?mail/.test(t)) return role === "recipient" ? "recipientEmail" : null;
  if (/address line ?2|address 2|second address|apt|suite/.test(t)) return f("Address2");
  if (/address|street/.test(t)) return f("Address1");
  if (/\bcity\b|\btown\b/.test(t)) return f("City");
  if (/\bstate\b/.test(t)) return f("State");
  if (/\bzip\b|postal/.test(t)) return f("Zip");
  if (/country/.test(t)) return f("Country");
  if (/phone|telephone/.test(t)) return role === "payer" ? "payerPhone" : null;
  if (role === "recipient") {
    if (/first name|given name/.test(t)) return "recipientFirstName";
    if (/middle/.test(t)) return "recipientMiddleName";
    if (/last name|surname|family name/.test(t)) return "recipientLastName";
    if (/suffix/.test(t)) return "recipientSuffix";
    if (/business name|company name|entity name|organization name/.test(t)) return "recipientBusinessName";
  }
  if (/name line ?2|second name|name 2|dba|doing business|continuation/.test(t)) return f("Name2");
  if (/\bname\b/.test(t)) return f("Name");
  return null;
}

/** The header row as pasted: tab- or comma-separated (quoted cells allowed), first line only. */
export function readHeaderRow(text: string): string[] {
  const line = (text.replace(/^\uFEFF/, "").split(/\r?\n/).find((l) => l.trim()) ?? "").trim();
  if (!line) return [];
  const sep = line.includes("\t") ? "\t" : ",";
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

export type HeaderPlan = { header: string; field: Field | null; required: boolean };

/** Each header with what goes in it; a field already used by an earlier header isn't used twice. */
export function planHeaders(headers: readonly string[]): HeaderPlan[] {
  const used = new Set<Field>();
  return headers.map((header) => {
    let field = fieldFor(header);
    if (field && used.has(field)) field = null;
    if (field) used.add(field);
    return { header, field, required: isRequired(header) };
  });
}

/** Problems with a template: nothing matched, or required columns Augustan leaves blank. */
export function templateProblems(plan: readonly HeaderPlan[]): Problem[] {
  const out: Problem[] = [];
  if (plan.length === 0) return [{ level: "block", text: "Paste the header row of the 1099-NEC template from the IRIS portal." }];
  const fields = new Set(plan.map((p) => p.field));
  for (const need of ["box1", "recipientTin"] as const) {
    if (!fields.has(need)) out.push({ level: "block", text: `No column for ${FIELD_LABELS[need]}: is this the 1099-NEC template?` });
  }
  const recipientName = ["recipientName", "recipientBusinessName", "recipientLastName"].some((f) => fields.has(f as Field));
  if (!recipientName) out.push({ level: "block", text: "No column for the recipient's name: is this the 1099-NEC template?" });
  for (const p of plan) {
    if (p.required && !p.field) out.push({ level: "warn", text: `"${p.header}" is required in the template but Augustan leaves it blank: fill it in before uploading.` });
  }
  return out;
}

// ─── The file ───────────────────────────────────────────────────────────────

export type FileOptions = { year: number; dashes: boolean };

const dollars = (c: bigint) => `${c < 0n ? "-" : ""}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, "0")}`;
const formatTin = (digits: string, kind: "SSN" | "EIN" | "ITIN", dashes: boolean) =>
  !dashes ? digits : kind === "EIN" ? `${digits.slice(0, 2)}-${digits.slice(2)}` : `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}`;
/** One line, no commas or quotes the portal might choke on. */
const cell = (s: string) => s.replace(/[\r\n\t]+/g, " ").replace(/"/g, "'").trim();

/** One value for one field (recipients must have passed recipientProblems; the payer payerProblems). */
export function valueFor(field: Field, payer: Payer, r: Recipient, opts: FileOptions): string {
  const pa = parseUsAddress(payer.address);
  const ra = parseUsAddress(r.address);
  const rType = r.taxIdKind && r.taxId ? tinType(r.taxIdKind, r.taxId) : "SSN";
  const person = r.taxIdKind === "SSN";
  const split = splitName(r.name);
  switch (field) {
    case "taxYear":
      return String(opts.year);
    case "formType":
      return "1099-NEC";
    case "accountNumber":
      return r.contactId.replace(/-/g, "").slice(-12).toUpperCase();
    case "box1":
      return dollars(r.amount);
    case "box2":
    case "secondTin":
    case "fatca":
      return "N";
    case "box4":
    case "payerName2":
    case "recipientMiddleName":
    case "recipientSuffix":
    case "recipientName2":
      return "";
    case "payerTinType":
      return "EIN";
    case "payerTin":
      return payer.ein ? formatTin(payer.ein, "EIN", opts.dashes) : "";
    case "payerName":
      return cell(payer.name);
    case "payerAddress1":
      return cell(pa?.line1 ?? "");
    case "payerAddress2":
      return cell(pa?.line2 ?? "");
    case "payerCity":
      return cell(pa?.city ?? "");
    case "payerState":
      return pa?.state ?? "";
    case "payerZip":
      return pa?.zip ?? "";
    case "payerCountry":
    case "recipientCountry":
      return "US";
    case "payerPhone":
      return (payer.phone ?? "").replace(/\D/g, "");
    case "recipientTinType":
      return rType;
    case "recipientTin":
      return r.taxId ? formatTin(r.taxId, rType, opts.dashes) : "";
    case "recipientName":
      return cell(r.name);
    case "recipientBusinessName":
      return person ? "" : cell(r.name);
    case "recipientFirstName":
      return person ? cell(split.first) : "";
    case "recipientLastName":
      return person ? cell(split.last) : "";
    case "recipientAddress1":
      return cell(ra?.line1 ?? "");
    case "recipientAddress2":
      return cell(ra?.line2 ?? "");
    case "recipientCity":
      return cell(ra?.city ?? "");
    case "recipientState":
      return ra?.state ?? "";
    case "recipientZip":
      return ra?.zip ?? "";
    case "recipientEmail":
      return cell(r.email ?? "");
  }
}

/** The rows for the upload: the template's headers as pasted, then one row per vendor ready to file. */
export function irisRows(plan: readonly HeaderPlan[], payer: Payer, recipients: readonly Recipient[], opts: FileOptions): string[][] {
  const ready = recipients.filter((r) => !hasBlocker(recipientProblems(r)));
  return [plan.map((p) => p.header), ...ready.map((r) => plan.map((p) => (p.field ? valueFor(p.field, payer, r, opts) : "")))];
}


/** Reads the "filed in IRIS" form: date (not in the future, not before the year ended) and the receipt ID. */
export function readFiling(input: { filedOn: string; receiptId: string; note: string }, year: number, today: string): { filedOn: string; receiptId: string; note: string } | { error: string } {
  const filedOn = input.filedOn.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(filedOn) || Number.isNaN(Date.parse(filedOn))) return { error: "Choose the date it was filed." };
  if (filedOn > today) return { error: "The filing date can't be in the future." };
  if (filedOn < `${year + 1}-01-01`) return { error: `${year} forms are filed after the year ends, from January ${year + 1}.` };
  const receiptId = input.receiptId.trim();
  if (!/^[A-Za-z0-9-]{4,60}$/.test(receiptId)) return { error: "Type the receipt ID IRIS showed (letters, digits and dashes)." };
  return { filedOn, receiptId, note: input.note.trim().slice(0, 300) };
}
