/**
 * Encrypts small secrets (e.g. Toast credentials typed in on a screen) before they are saved
 * in the database, so a database copy or a backup file alone doesn't reveal them.
 *
 * AES-256-GCM (Node's built-in crypto, no package). The key is derived from the app's own
 * BETTER_AUTH_SECRET with HKDF, one key per purpose. `context` (e.g. the organization's id)
 * is bound into each sealed value: it can't be opened for another organization. Changing
 * BETTER_AUTH_SECRET makes saved secrets unreadable; they then have to be entered again.
 *
 * Pure functions take the key as an argument (tested in tests/secret-box.test.ts).
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";

/** A 32-byte key for one purpose, derived from a long app secret. */
export function deriveKey(appSecret: string, purpose: string): Buffer {
  if (appSecret.length < 32) throw new Error("The app secret must be at least 32 characters.");
  return Buffer.from(hkdfSync("sha256", appSecret, "augustan-secret-box", purpose, 32));
}

/** The key for `purpose` from BETTER_AUTH_SECRET (server only). */
export function appKey(purpose: string): Buffer {
  return deriveKey(process.env.BETTER_AUTH_SECRET ?? "", purpose);
}

/** Encrypts `plain`; the result is text that's safe to store ("v1.<base64url>"). */
export function seal(plain: string, key: Buffer, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url")}`;
}

/** Decrypts a value from `seal`, or null if the key, the context or the value is wrong. */
export function open(sealed: string, key: Buffer, context: string): string | null {
  const [version, data] = sealed.split(".");
  if (version !== VERSION || !data) return null;
  const raw = Buffer.from(data, "base64url");
  if (raw.length < 28) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
