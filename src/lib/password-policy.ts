/**
 * What counts as a strong enough password, checked by the server whenever a password is set
 * (sign-up, change password, reset) and by the forms for a quick hint. Pure: no database,
 * safe to use in the browser.
 *
 * The rule: at least 12 characters, and either 16 or more (a passphrase) or a mix of at least
 * three of lowercase, uppercase, numbers and symbols. Not a well-known password, not your
 * email or name, and not one character over and over.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
const PASSPHRASE_LENGTH = 16;

export const PASSWORD_RULE =
  "At least 12 characters, with three of: lowercase, uppercase, numbers, symbols (or 16+ characters). Not your email or name.";

/** Passwords people pick first; a strong password never contains one of these whole. */
const COMMON = [
  "password",
  "passw0rd",
  "123456",
  "12345678",
  "qwerty",
  "letmein",
  "welcome",
  "iloveyou",
  "admin",
  "monkey",
  "dragon",
  "football",
  "baseball",
  "sunshine",
  "princess",
  "augustan",
  "icecream",
  "creamery",
  "changeme",
];

/** Why the password isn't strong enough, or null when it's fine. */
export function passwordProblem(password: string, who: { email?: string | null; name?: string | null } = {}): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (password.length < PASSPHRASE_LENGTH && kinds < 3) {
    return "Mix at least three of: lowercase, uppercase, numbers and symbols, or use 16 or more characters.";
  }
  if (/(.)\1{3,}/.test(password)) return "Don't repeat one character four or more times in a row.";
  if (new Set(password.toLowerCase()).size < 6) return "Use more different characters.";
  const lower = password.toLowerCase();
  if (COMMON.some((c) => lower.includes(c))) return "That contains a well-known password. Pick something less common.";
  const emailName = (who.email ?? "").toLowerCase().split("@")[0];
  if (emailName.length >= 4 && lower.includes(emailName)) return "Don't use your email address in your password.";
  for (const part of (who.name ?? "").toLowerCase().split(/\s+/)) {
    if (part.length >= 4 && lower.includes(part)) return "Don't use your name in your password.";
  }
  return null;
}
