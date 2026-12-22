// The Augustan OS home: what the business's agents and workflows are doing, across divisions.
// Every query is limited to the signed-in organization.
import "server-only";
import { db } from "@/lib/db";

export type OsHome = {
  companies: number;
  review: { waiting: number };
  approvals: { entries: number; bills: number };
  recurring: { active: number; nextDate: Date | null };
  pos: { connected: boolean; lastSuccessAt: Date | null; lastErrorAt: Date | null; lastError: string | null };
  monthClose: { closedThrough: Date | null };
};

export async function loadOsHome(organizationId: string): Promise<OsHome> {
  const inOrg = { entity: { organizationId } };
  const [companies, waiting, entries, bills, recurring, nextRecurring, connection, sync, closed] = await Promise.all([
    db.entity.count({ where: { organizationId, archivedAt: null } }),
    db.importedLine.count({ where: { ...inOrg, status: "PENDING" } }),
    db.entryDraft.count({ where: { ...inOrg, status: "PENDING" } }),
    db.invoice.count({ where: { ...inOrg, kind: "BILL", status: "DRAFT", submittedAt: { not: null } } }),
    db.recurringBill.count({ where: { ...inOrg, pausedAt: null } }),
    db.recurringBill.findFirst({ where: { ...inOrg, pausedAt: null }, orderBy: { nextDate: "asc" }, select: { nextDate: true } }),
    db.toastConnection.findUnique({ where: { organizationId }, select: { id: true } }),
    db.posSyncStatus.findMany({ where: inOrg, select: { lastSuccessAt: true, lastErrorAt: true, lastError: true } }),
    db.entity.findFirst({ where: { organizationId, archivedAt: null, monthsClosedThrough: { not: null } }, orderBy: { monthsClosedThrough: "desc" }, select: { monthsClosedThrough: true } }),
  ]);
  const newest = (dates: (Date | null)[]) => dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);
  const lastSuccessAt = newest(sync.map((s) => s.lastSuccessAt));
  const lastErrorAt = newest(sync.map((s) => s.lastErrorAt));
  return {
    companies,
    review: { waiting },
    approvals: { entries, bills },
    recurring: { active: recurring, nextDate: nextRecurring?.nextDate ?? null },
    pos: { connected: Boolean(connection), lastSuccessAt, lastErrorAt, lastError: lastErrorAt ? (sync.find((s) => s.lastErrorAt?.getTime() === lastErrorAt.getTime())?.lastError ?? null) : null },
    monthClose: { closedThrough: closed?.monthsClosedThrough ?? null },
  };
}
