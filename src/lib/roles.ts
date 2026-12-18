import type { Role } from "@/generated/prisma/enums";

/**
 * What each role may do. Higher roles can do everything lower roles can.
 *
 *   VIEWER  read only
 *   MEMBER  + create and edit financial data
 *   ADMIN   + manage settings, companies, locations and members
 *   OWNER   + billing, transferring ownership, deleting the organization
 */
const rank: Record<Role, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };

/** True if `role` is at least as powerful as `required`. */
export function hasRole(role: Role, required: Role): boolean {
  return rank[role] >= rank[required];
}

export const roleLabels: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  MEMBER: "Member",
  VIEWER: "Viewer",
};
