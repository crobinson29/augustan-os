import type { Role } from "@/generated/prisma/enums";
import { hasRole } from "@/lib/roles";

/**
 * Rules for Settings → Organization: renaming the organization, companies and shops, and
 * changing or removing members. Pure (no database), so they can be tested.
 */

/** A trimmed name with single spaces, 1–100 characters, or an error. */
export function readName(value: unknown, label: string): { value: string } | { error: string } {
  const v = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!v) return { error: `Enter the ${label}.` };
  if (v.length > 100) return { error: `The ${label} must be 100 characters or fewer.` };
  return { value: v };
}

/** An optional legal name: blank means none. */
export function readOptionalName(value: unknown, label: string): { value: string | null } | { error: string } {
  const v = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!v) return { value: null };
  return readName(v, label);
}

/** A shop's short code ("S1"): optional, up to 10 letters, digits or dashes, kept in capitals. */
export function readShopCode(value: unknown): { value: string | null } | { error: string } {
  const v = String(value ?? "").trim().toUpperCase();
  if (!v) return { value: null };
  if (!/^[A-Z0-9-]{1,10}$/.test(v)) return { error: "A shop code is up to 10 letters, numbers or dashes (e.g. S1)." };
  return { value: v };
}

/** True when another shop of the same company already uses the code (case ignored). */
export function codeTaken(code: string | null, others: { id: string; code: string | null }[], selfId?: string): boolean {
  if (!code) return false;
  return others.some((o) => o.id !== selfId && (o.code ?? "").toUpperCase() === code);
}

export type MemberTarget = { userId: string; role: Role };

/**
 * Why the actor may not change this member's role to `newRole` (or remove them when
 * `newRole` is null); null when allowed. Admins and owners only; owners only for owners;
 * never yourself; never the last owner.
 */
export function memberChangeProblem(input: {
  actorRole: Role;
  actorUserId: string;
  target: MemberTarget;
  newRole: Role | null;
  ownerCount: number;
}): string | null {
  const { actorRole, actorUserId, target, newRole, ownerCount } = input;
  if (!hasRole(actorRole, "ADMIN")) return "Only admins and owners can change members.";
  if (target.userId === actorUserId) {
    return newRole === null ? "You can't remove yourself. Ask another owner or admin." : "You can't change your own role. Ask another owner.";
  }
  if ((target.role === "OWNER" || newRole === "OWNER") && !hasRole(actorRole, "OWNER")) {
    return "Only owners can change an owner, or make someone an owner.";
  }
  if (target.role === "OWNER" && newRole !== "OWNER" && ownerCount <= 1) return "The organization needs at least one owner.";
  if (newRole !== null && newRole === target.role) return "They already have that role.";
  return null;
}

/** Why a shop can't be archived now; null when it can. */
export function archiveShopProblem(input: { workingEmployees: number; activeShops: number; activeClocks: number }): string | null {
  if (input.activeShops <= 1) return "A company needs at least one shop.";
  if (input.workingEmployees > 0) {
    return `${input.workingEmployees} ${input.workingEmployees === 1 ? "person works" : "people work"} at this shop. Move or terminate them on Payroll first.`;
  }
  if (input.activeClocks > 0) return "Turn off this shop's time clock first (Schedule → Time clock).";
  return null;
}
