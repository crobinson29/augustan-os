import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { Assumptions } from "./forecast";

/** The organization's saved what-ifs, by name. */
export function listScenarios(organizationId: string) {
  return db.forecastScenario.findMany({ where: { organizationId }, orderBy: { name: "asc" } });
}

/** Saves a what-if under a name (the same name replaces it). Audited. */
export async function saveScenario(organizationId: string, actorId: string, name: string, a: Assumptions) {
  const values = { salesBps: a.salesBps, foodBps: a.foodBps, laborBps: a.laborBps, otherBps: a.otherBps };
  const before = await db.forecastScenario.findUnique({ where: { organizationId_name: { organizationId, name } } });
  const row = await db.forecastScenario.upsert({
    where: { organizationId_name: { organizationId, name } },
    create: { organizationId, name, ...values, createdById: actorId },
    update: values,
  });
  await recordAudit(db, { organizationId, actorId, action: before ? "update" : "create", objectType: "ForecastScenario", objectId: row.id, before: before ? { name, salesBps: before.salesBps, foodBps: before.foodBps, laborBps: before.laborBps, otherBps: before.otherBps } : undefined, after: { name, ...values } });
  return { replaced: !!before };
}

/** Deletes one of the organization's scenarios. */
export async function deleteScenario(organizationId: string, actorId: string, id: string) {
  const row = await db.forecastScenario.findFirst({ where: { id, organizationId } });
  if (!row) return false;
  await db.forecastScenario.delete({ where: { id: row.id } });
  await recordAudit(db, { organizationId, actorId, action: "delete", objectType: "ForecastScenario", objectId: row.id, before: { name: row.name } });
  return true;
}
