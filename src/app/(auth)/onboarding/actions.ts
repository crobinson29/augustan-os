"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { minorDigits } from "@/lib/money";
import { isChartTemplateId } from "@/modules/finance/chart-templates";
import { createDefaultChart } from "@/modules/finance/default-chart";
import { requireUser } from "@/lib/session";
import { billingOn } from "@/modules/billing/stripe-client";

export type OnboardingState = { error?: string };

const MAX_LOCATIONS = 50;

/** Creates the new user's organization, first company and locations, with audit entries. */
export async function createOrganization(
  _previous: OnboardingState,
  form: FormData,
): Promise<OnboardingState> {
  // Never trust the browser: check who is asking, on the server, every time.
  const user = await requireUser();
  if (await db.membership.findFirst({ where: { userId: user.id } })) redirect("/divisions");

  const organizationName = String(form.get("organizationName") ?? "").trim();
  const companyName = String(form.get("companyName") ?? "").trim() || organizationName;
  const currency = String(form.get("currency") ?? "USD").trim().toUpperCase();
  const chartTemplate = String(form.get("chartTemplate") ?? "general");
  const locations = [
    ...new Set(
      String(form.get("locations") ?? "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];

  if (organizationName.length < 2 || organizationName.length > 100) {
    return { error: "Organization name must be between 2 and 100 characters." };
  }
  if (companyName.length > 100) {
    return { error: "Company name must be 100 characters or fewer." };
  }
  try {
    minorDigits(currency);
  } catch {
    return { error: "Choose a valid currency." };
  }
  if (!isChartTemplateId(chartTemplate)) {
    return { error: "Choose a type of business." };
  }
  if (locations.length > MAX_LOCATIONS || locations.some((l) => l.length > 100)) {
    return { error: `Add up to ${MAX_LOCATIONS} locations, each 100 characters or fewer.` };
  }

  await db.$transaction(async (tx) => {
    const org = await tx.organization.create({
      data: { name: organizationName, slug: makeSlug(organizationName), baseCurrency: currency },
    });
    await tx.membership.create({
      data: { userId: user.id, organizationId: org.id, role: "OWNER" },
    });
    const entity = await tx.entity.create({
      data: { organizationId: org.id, name: companyName, currency },
    });

    const audit = (objectType: string, objectId: string, after: object) =>
      recordAudit(tx, {
        organizationId: org.id,
        actorId: user.id,
        action: "create",
        objectType,
        objectId,
        after: auditJson(after),
      });

    await audit("Organization", org.id, org);
    await audit("Entity", entity.id, entity);
    for (const name of locations) {
      const location = await tx.location.create({ data: { entityId: entity.id, name } });
      await audit("Location", location.id, location);
    }
    await createDefaultChart(tx, {
      organizationId: org.id,
      entityId: entity.id,
      templateId: chartTemplate,
      actorId: user.id,
    });
  });

  // With billing on, a new organization chooses its plan first (src/app/plans).
  redirect(billingOn() ? "/plans" : "/accounts");
}

/** "Sunny Scoops Group" → "sunny-scoops-group-x7k2qa" (unique, URL-friendly). */
function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "org"}-${randomBytes(4).toString("hex")}`;
}
