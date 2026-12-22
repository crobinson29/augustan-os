"use server";

import { refresh } from "next/cache";
import type { Role } from "@/generated/prisma/enums";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { roleLabels } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { isChartTemplateId } from "@/modules/finance/chart-templates";
import { createDefaultChart } from "@/modules/finance/default-chart";
import {
  archiveShopProblem,
  codeTaken,
  memberChangeProblem,
  readName,
  readOptionalName,
  readShopCode,
} from "@/modules/org/org-settings";

/** What every Organization form shows after saving: an error, or a short confirmation. */
export type OrgFormState = { error?: string; done?: string };

const roles = Object.keys(roleLabels) as Role[];

/** Renames the organization. Owners only. */
export async function renameOrganization(_prev: OrgFormState, form: FormData): Promise<OrgFormState> {
  const ctx = await requireRole("OWNER");
  const name = readName(form.get("name"), "organization name");
  if ("error" in name) return { error: name.error };
  if (name.value === ctx.organization.name) return { error: "That's already its name." };
  await db.$transaction(async (tx) => {
    await tx.organization.update({ where: { id: ctx.organization.id }, data: { name: name.value } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Organization",
      objectId: ctx.organization.id,
      before: { name: ctx.organization.name },
      after: { name: name.value },
    });
  });
  refresh();
  return { done: "Organization renamed." };
}

/** Adds a company (with a starter chart of accounts) or renames one. Admins and owners. */
export async function saveCompany(_prev: OrgFormState, form: FormData): Promise<OrgFormState> {
  const ctx = await requireRole("ADMIN");
  const name = readName(form.get("name"), "company name");
  if ("error" in name) return { error: name.error };
  const legal = readOptionalName(form.get("legalName"), "legal name");
  if ("error" in legal) return { error: legal.error };
  const id = String(form.get("id") ?? "");

  if (id) {
    const entity = await db.entity.findFirst({
      where: { id, organizationId: ctx.organization.id, archivedAt: null },
      select: { id: true, name: true, legalName: true },
    });
    if (!entity) return { error: "That company isn't in your organization." };
    if (entity.name === name.value && entity.legalName === legal.value) return { error: "Nothing changed." };
    await db.$transaction(async (tx) => {
      await tx.entity.update({ where: { id }, data: { name: name.value, legalName: legal.value } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "update",
        objectType: "Entity",
        objectId: id,
        before: { name: entity.name, legalName: entity.legalName },
        after: { name: name.value, legalName: legal.value },
      });
    });
    refresh();
    return { done: "Company saved." };
  }

  const template = String(form.get("template") ?? "");
  if (!isChartTemplateId(template)) return { error: "Choose a type of business for its chart of accounts." };
  const shop = readName(form.get("shop"), "first shop's name");
  if ("error" in shop) return { error: shop.error };
  const count = await db.entity.count({ where: { organizationId: ctx.organization.id, archivedAt: null } });
  if (count >= 20) return { error: "An organization can have up to 20 companies." };

  await db.$transaction(async (tx) => {
    const entity = await tx.entity.create({
      data: {
        organizationId: ctx.organization.id,
        name: name.value,
        legalName: legal.value,
        currency: ctx.organization.baseCurrency,
      },
    });
    const location = await tx.location.create({ data: { entityId: entity.id, name: shop.value } });
    for (const [objectType, row] of [["Entity", entity], ["Location", location]] as const) {
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "create",
        objectType,
        objectId: row.id,
        after: auditJson(row),
      });
    }
    await createDefaultChart(tx, {
      organizationId: ctx.organization.id,
      entityId: entity.id,
      templateId: template,
      actorId: ctx.user.id,
    });
  });
  refresh();
  return { done: `Added ${name.value}.` };
}

/** Adds a shop to a company, or renames one / changes its code. Admins and owners. */
export async function saveShop(_prev: OrgFormState, form: FormData): Promise<OrgFormState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id, archivedAt: null },
    select: { id: true, locations: { where: { archivedAt: null }, select: { id: true, name: true, code: true } } },
  });
  if (!entity) return { error: "That company isn't in your organization." };
  const name = readName(form.get("name"), "shop name");
  if ("error" in name) return { error: name.error };
  const code = readShopCode(form.get("code"));
  if ("error" in code) return { error: code.error };
  const id = String(form.get("id") ?? "");
  if (codeTaken(code.value, entity.locations, id || undefined)) return { error: `Another shop already uses the code ${code.value}.` };
  if (entity.locations.some((l) => l.id !== id && l.name.toLowerCase() === name.value.toLowerCase())) {
    return { error: "Another shop of this company already has that name." };
  }

  if (id) {
    const shop = entity.locations.find((l) => l.id === id);
    if (!shop) return { error: "That shop isn't in this company." };
    if (shop.name === name.value && shop.code === code.value) return { error: "Nothing changed." };
    await db.$transaction(async (tx) => {
      await tx.location.update({ where: { id }, data: { name: name.value, code: code.value } });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "update",
        objectType: "Location",
        objectId: id,
        before: { name: shop.name, code: shop.code },
        after: { name: name.value, code: code.value },
      });
    });
    refresh();
    return { done: "Shop saved." };
  }

  if (entity.locations.length >= 200) return { error: "A company can have up to 200 shops." };
  await db.$transaction(async (tx) => {
    const location = await tx.location.create({ data: { entityId: entity.id, name: name.value, code: code.value } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "Location",
      objectId: location.id,
      after: auditJson(location),
    });
  });
  refresh();
  return { done: `Added ${name.value}.` };
}

/**
 * Archives a shop (hidden from pickers, reports keep its history) or brings it back.
 * Refused while people work there or its time clock is on. Admins and owners.
 */
export async function setShopArchived(_prev: OrgFormState, form: FormData): Promise<OrgFormState> {
  const ctx = await requireRole("ADMIN");
  const shop = await db.location.findFirst({
    where: { id: String(form.get("id") ?? ""), entity: { organizationId: ctx.organization.id, archivedAt: null } },
    select: { id: true, name: true, entityId: true, archivedAt: true },
  });
  if (!shop) return { error: "That shop isn't in your organization." };
  const archive = form.get("archive") === "1";
  if (archive === Boolean(shop.archivedAt)) return { error: archive ? "It's already archived." : "It isn't archived." };

  if (archive) {
    const [workingEmployees, activeShops, activeClocks] = await Promise.all([
      db.employee.count({ where: { locationId: shop.id, terminatedOn: null } }),
      db.location.count({ where: { entityId: shop.entityId, archivedAt: null } }),
      db.timeClock.count({ where: { locationId: shop.id, revokedAt: null } }),
    ]);
    const problem = archiveShopProblem({ workingEmployees, activeShops, activeClocks });
    if (problem) return { error: problem };
  }
  await db.$transaction(async (tx) => {
    await tx.location.update({ where: { id: shop.id }, data: { archivedAt: archive ? new Date() : null } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: archive ? "archive" : "restore",
      objectType: "Location",
      objectId: shop.id,
    });
  });
  refresh();
  return { done: archive ? `${shop.name} archived.` : `${shop.name} is back.` };
}

/**
 * Changes a member's role, or removes them from the organization (role "remove"). A removed
 * person's email subscriptions here go, and if they belong to no other organization they are
 * signed out everywhere. Their past work (entries, audits, chats) stays.
 */
export async function changeMember(_prev: OrgFormState, form: FormData): Promise<OrgFormState> {
  const ctx = await requireRole("ADMIN");
  const membership = await db.membership.findFirst({
    where: { id: String(form.get("membershipId") ?? ""), organizationId: ctx.organization.id },
    select: { id: true, role: true, userId: true, user: { select: { name: true } } },
  });
  if (!membership) return { error: "That person isn't a member." };
  const choice = String(form.get("role") ?? "");
  const newRole = choice === "remove" ? null : roles.find((r) => r === choice);
  if (newRole === undefined) return { error: "Choose a role." };
  const ownerCount = await db.membership.count({ where: { organizationId: ctx.organization.id, role: "OWNER" } });
  const problem = memberChangeProblem({
    actorRole: ctx.role,
    actorUserId: ctx.user.id,
    target: { userId: membership.userId, role: membership.role },
    newRole,
    ownerCount,
  });
  if (problem) return { error: problem };

  await db.$transaction(async (tx) => {
    if (newRole === null) {
      await tx.membership.delete({ where: { id: membership.id } });
      await tx.emailSubscription.deleteMany({ where: { userId: membership.userId, organizationId: ctx.organization.id } });
      const others = await tx.membership.count({ where: { userId: membership.userId } });
      if (others === 0) await tx.session.deleteMany({ where: { userId: membership.userId } });
    } else {
      await tx.membership.update({ where: { id: membership.id }, data: { role: newRole } });
    }
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: newRole === null ? "delete" : "update",
      objectType: "Membership",
      objectId: membership.id,
      before: { role: membership.role },
      after: newRole === null ? undefined : { role: newRole },
    });
  });
  refresh();
  return { done: newRole === null ? `${membership.user.name} was removed.` : `${membership.user.name} is now ${roleLabels[newRole].toLowerCase()}.` };
}
