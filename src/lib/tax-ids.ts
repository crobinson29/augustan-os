/**
 * Social Security numbers and employer identification numbers (EINs): checking what was typed,
 * and showing them masked. Pure functions (tests in tests/tax-ids.test.ts). Saving them
 * encrypted is in sensitive.ts; screens only ever show the last 4 digits.
 */

export type TaxIdKind = "SSN" | "EIN";

const digitsOf = (text: string) => text.replace(/[\s-]/g, "");

/**
 * A Social Security number (or ITIN, which has the same shape) typed as 123-45-6789 or
 * 123456789. Refuses numbers the SSA never issues: area 000, 666 or 900–999 (except ITINs,
 * which start with 9 and have a group of 50–65, 70–88, 90–92 or 94–99), group 00, serial 0000.
 */
export function readSsn(text: string): { digits: string } | { error: string } {
  const d = digitsOf(text);
  if (!/^\d{9}$/.test(d)) return { error: "A Social Security number has 9 digits, like 123-45-6789." };
  const area = d.slice(0, 3);
  const group = Number(d.slice(3, 5));
  const serial = d.slice(5);
  const itin = area.startsWith("9") && ((group >= 50 && group <= 65) || (group >= 70 && group <= 88) || (group >= 90 && group <= 92) || group >= 94);
  if (area === "000" || area === "666" || (area.startsWith("9") && !itin) || group === 0 || serial === "0000") {
    return { error: "That isn't a valid Social Security number. Check it against their card or W-4." };
  }
  return { digits: d };
}

/** An EIN typed as 12-3456789 or 123456789 (the IRS never uses the prefixes 00, 07–09, 17–19, 28–29, 49, 69–70, 78–79 or 89). */
export function readEin(text: string): { digits: string } | { error: string } {
  const d = digitsOf(text);
  if (!/^\d{9}$/.test(d)) return { error: "An EIN has 9 digits, like 12-3456789." };
  const unused = ["00", "07", "08", "09", "17", "18", "19", "28", "29", "49", "69", "70", "78", "79", "89"];
  if (unused.includes(d.slice(0, 2))) return { error: "That isn't a valid EIN. Check it against their W-9." };
  return { digits: d };
}

export function readTaxId(kind: TaxIdKind, text: string) {
  return kind === "SSN" ? readSsn(text) : readEin(text);
}

/** 123-45-6789 or 12-3456789, for tax files only. */
export function formatTaxId(kind: TaxIdKind, digits: string): string {
  return kind === "SSN" ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}` : `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

/** What screens show: •••-••-6789 or ••-•••6789. */
export function maskedTaxId(kind: TaxIdKind, last4: string): string {
  return kind === "SSN" ? `•••-••-${last4}` : `••-•••${last4}`;
}

/**
 * What a form's tax ID box asks for: nothing typed keeps the saved number, "remove" (the
 * box ticked) deletes it, anything else must be a valid number.
 */
export function readTaxIdChange(
  kind: TaxIdKind,
  typed: string,
  remove: boolean,
): { keep: true } | { remove: true } | { digits: string; last4: string } | { error: string } {
  if (remove) return { remove: true };
  if (!typed.trim()) return { keep: true };
  const read = readTaxId(kind, typed);
  if ("error" in read) return read;
  return { digits: read.digits, last4: read.digits.slice(5) };
}
