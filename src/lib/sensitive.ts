/**
 * Encrypts Social Security numbers and tax IDs before they are saved (AES-256-GCM through
 * secret-box.ts), each bound to its organization and record so it can't be opened anywhere else.
 *
 * The key comes from DATA_ENCRYPTION_KEY when it is set, otherwise from BETTER_AUTH_SECRET.
 * Each saved value starts with which one sealed it ("d:" or "a:"), so setting
 * DATA_ENCRYPTION_KEY later keeps older values readable, and with it set, changing
 * BETTER_AUTH_SECRET never makes saved numbers unreadable. Losing the key does.
 *
 * Pure: the environment is passed in (tests in tests/tax-ids.test.ts).
 */
import { deriveKey, open, seal } from "@/lib/secret-box";

type Env = { DATA_ENCRYPTION_KEY?: string; BETTER_AUTH_SECRET?: string };

const PURPOSE = "sensitive-ids";

function keyFor(tag: "d" | "a", env: Env): Buffer | null {
  const secret = tag === "d" ? env.DATA_ENCRYPTION_KEY : env.BETTER_AUTH_SECRET;
  return secret && secret.length >= 32 ? deriveKey(secret, PURPOSE) : null;
}

/** What a sealed value is tied to: the organization, the kind of record and its id. */
export const sealContext = (organizationId: string, record: string, id: string) => `${organizationId}:${record}:${id}`;

export function sealSensitive(plain: string, context: string, env: Env): string {
  const tag = keyFor("d", env) ? "d" : "a";
  const key = keyFor(tag, env);
  if (!key) throw new Error("Set DATA_ENCRYPTION_KEY (or BETTER_AUTH_SECRET), at least 32 characters, to save tax IDs.");
  return `${tag}:${seal(plain, key, context)}`;
}

/** The saved number, or null when the key or the context is wrong (or the value damaged). */
export function openSensitive(sealed: string, context: string, env: Env): string | null {
  const tag = sealed.slice(0, 2);
  if (tag !== "d:" && tag !== "a:") return null;
  const key = keyFor(tag[0] as "d" | "a", env);
  return key ? open(sealed.slice(2), key, context) : null;
}
