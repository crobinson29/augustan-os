import type { Prisma } from "@/generated/prisma/client";
import { recordAudit } from "@/lib/audit";
import { typeOfGroup } from "./accounts";
import { chartTemplates, type ChartTemplateId } from "./chart-templates";

/**
 * Gives a new company its starting chart of accounts from a template, with one audit
 * entry for the whole set. Run inside the transaction that creates the company.
 */
export async function createDefaultChart(
  tx: Prisma.TransactionClient,
  options: {
    organizationId: string;
    entityId: string;
    templateId: ChartTemplateId;
    actorId: string | null;
  },
): Promise<number> {
  const template = chartTemplates[options.templateId];
  const { count } = await tx.ledgerAccount.createMany({
    data: template.accounts.map((a) => ({
      entityId: options.entityId,
      code: a.code,
      name: a.name,
      type: typeOfGroup(a.group),
      group: a.group,
      description: a.description ?? null,
      isSystem: a.system ?? false,
    })),
  });
  await recordAudit(tx, {
    organizationId: options.organizationId,
    actorId: options.actorId,
    action: "create",
    objectType: "ChartOfAccounts",
    objectId: options.entityId,
    after: { template: template.id, accounts: count },
  });
  return count;
}
