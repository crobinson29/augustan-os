import type { Prisma } from "@/generated/prisma/client";

/** The database client, or a transaction, that the audit entry is written with. */
type Writer = Pick<Prisma.TransactionClient, "auditLog">;

export type AuditEntry = {
  organizationId: string;
  /** The user who made the change, or null for changes made by the system. */
  actorId: string | null;
  action: "create" | "update" | "archive" | "restore" | "delete" | "close" | "reopen" | "void" | "correct" | "export" | "approve" | "reject";
  objectType: string;
  objectId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
};

/**
 * A database record as plain JSON for an audit entry: bigints (money in cents) become
 * strings and dates ISO text, so any record can be stored whole.
 */
export function auditJson(record: object): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(record, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

/**
 * Record a change in the audit trail.
 *
 * Call this inside the same database transaction as the change itself, so either both
 * are saved or neither is: a change can never happen without its audit entry.
 */
export async function recordAudit(writer: Writer, entry: AuditEntry): Promise<void> {
  await writer.auditLog.create({ data: entry });
}
