import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { maskPhone, textsChange } from "@/lib/sms-format";

/** Saves someone's schedule-text number and choice. `actor` is the manager, or null for the person themselves. Audited (last 4 only). */
export async function saveTexts(
  where: { employeeId: string; organizationId: string },
  input: { phone: string; on: boolean },
  by: "staff" | "manager",
  actorId: string | null,
): Promise<{ error: string } | { on: boolean }> {
  const e = await db.employee.findFirst({
    where: { id: where.employeeId, entity: { organizationId: where.organizationId } },
    select: { id: true, phone: true, textsOptInAt: true, textsOptInBy: true, textsOptOutAt: true },
  });
  if (!e) return { error: "Employee not found." };
  const change = textsChange(e, input, by, new Date());
  if ("error" in change) return change;
  await db.$transaction(async (tx) => {
    await tx.employee.update({ where: { id: e.id }, data: change.data });
    await recordAudit(tx, {
      organizationId: where.organizationId,
      actorId,
      action: "update",
      objectType: "EmployeeTexts",
      objectId: e.id,
      before: { phone: e.phone ? maskPhone(e.phone) : "", on: Boolean(e.textsOptInAt && !e.textsOptOutAt) },
      after: { phone: change.data.phone ? maskPhone(change.data.phone) : "", on: Boolean(change.data.textsOptInAt), by },
    });
  });
  return { on: Boolean(change.data.textsOptInAt) };
}

export const saveTextsAsManager = (ctx: MemberContext, employeeId: string, input: { phone: string; on: boolean }) =>
  saveTexts({ employeeId, organizationId: ctx.organization.id }, input, "manager", ctx.user.id);
