import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { openSensitive, sealContext, sealSensitive } from "@/lib/sensitive";

/**
 * Saving and reading the encrypted Social Security numbers and tax IDs (table sensitive_ids).
 * Only these functions touch that table. Nothing here logs or audits a number: callers record
 * "set" / "changed" / "removed" and the last 4 digits at most.
 */

type Owner = { organizationId: string } & ({ employeeId: string; contactId?: never } | { contactId: string; employeeId?: never });

const keys = () => ({ DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET });

const contextOf = (o: Owner) => sealContext(o.organizationId, o.employeeId ? "employee" : "contact", (o.employeeId ?? o.contactId)!);
const whereOf = (o: Owner) => (o.employeeId ? { employeeId: o.employeeId } : { contactId: o.contactId! });

/** Saves (or replaces) the number for an employee or a contact, encrypted. */
export async function saveSensitive(tx: Prisma.TransactionClient, owner: Owner, digits: string): Promise<void> {
  const sealed = sealSensitive(digits, contextOf(owner), keys());
  await tx.sensitiveId.upsert({
    where: whereOf(owner),
    create: { organizationId: owner.organizationId, ...whereOf(owner), sealed },
    update: { sealed },
  });
}

export async function removeSensitive(tx: Prisma.TransactionClient, owner: Owner): Promise<void> {
  await tx.sensitiveId.deleteMany({ where: { organizationId: owner.organizationId, ...whereOf(owner) } });
}

/**
 * The numbers of some employees, for a W-2 file: employee id → 9 digits. One that can't be
 * opened (key changed) is left out, so the file says it's missing.
 */
export async function employeeSsns(organizationId: string, employeeIds: readonly string[]): Promise<Map<string, string>> {
  const rows = await db.sensitiveId.findMany({ where: { organizationId, employeeId: { in: [...employeeIds] } } });
  const out = new Map<string, string>();
  for (const r of rows) {
    const digits = openSensitive(r.sealed, sealContext(organizationId, "employee", r.employeeId!), keys());
    if (digits) out.set(r.employeeId!, digits);
  }
  return out;
}

/** The same for vendors' tax IDs, for the 1099 file. */
export async function contactTaxIds(organizationId: string, contactIds: readonly string[]): Promise<Map<string, string>> {
  const rows = await db.sensitiveId.findMany({ where: { organizationId, contactId: { in: [...contactIds] } } });
  const out = new Map<string, string>();
  for (const r of rows) {
    const digits = openSensitive(r.sealed, sealContext(organizationId, "contact", r.contactId!), keys());
    if (digits) out.set(r.contactId!, digits);
  }
  return out;
}
