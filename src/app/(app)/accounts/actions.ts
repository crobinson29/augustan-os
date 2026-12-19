"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@/generated/prisma/client";
import type { AccountGroup } from "@/generated/prisma/enums";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { validateAccount } from "@/modules/finance/accounts";

export type AccountFormValues = {
  code: string;
  name: string;
  group: AccountGroup;
  description: string;
};

/** After an error, `values` holds what the user typed so the form can show it again. */
export type AccountFormState = { error?: string; saved?: boolean; values?: AccountFormValues };

function readAccountForm(form: FormData): AccountFormValues {
  return {
    code: String(form.get("code") ?? ""),
    name: String(form.get("name") ?? ""),
    group: String(form.get("group") ?? "") as AccountGroup,
    description: String(form.get("description") ?? ""),
  };
}

function isDuplicateCode(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/** Adds an account to one of the organization's companies. Admins and owners only. */
export async function createAccount(
  _previous: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const ctx = await requireRole("ADMIN");
  const entityId = String(form.get("entityId") ?? "");

  // The company must belong to the signed-in user's organization.
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId: ctx.organization.id },
  });
  if (!entity) return { error: "Company not found." };

  const values = readAccountForm(form);
  const result = validateAccount(values);
  if (!result.ok) return { error: result.error, values };

  try {
    await db.$transaction(async (tx) => {
      const account = await tx.ledgerAccount.create({
        data: { entityId: entity.id, ...result.account },
      });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "create",
        objectType: "LedgerAccount",
        objectId: account.id,
        after: JSON.parse(JSON.stringify(account)),
      });
    });
  } catch (error) {
    if (isDuplicateCode(error)) {
      return { error: `Account code ${result.account.code} is already used in this company.`, values };
    }
    throw error;
  }

  refresh();
  return { saved: true };
}

/** Loads an account only if it belongs to the signed-in user's organization. */
async function findOwnAccount(accountId: string, organizationId: string) {
  return db.ledgerAccount.findFirst({
    where: { id: accountId, entity: { organizationId } },
  });
}

/** Changes an account's code, name, group or description. Admins and owners only. */
export async function updateAccount(
  _previous: AccountFormState,
  form: FormData,
): Promise<AccountFormState> {
  const ctx = await requireRole("ADMIN");
  const before = await findOwnAccount(String(form.get("accountId") ?? ""), ctx.organization.id);
  if (!before) return { error: "Account not found." };

  const values = readAccountForm(form);
  const result = validateAccount(values);
  if (!result.ok) return { error: result.error, values };

  if (before.isSystem && (result.account.code !== before.code || result.account.type !== before.type)) {
    return { error: "This account is used by Augustan itself, so its code and type can't change.", values };
  }
  // Changing the type would silently change every report it appears in.
  if (result.account.type !== before.type) {
    const used = await db.journalLine.count({ where: { accountId: before.id } });
    if (used > 0) {
      return {
        error: "This account already has transactions, so its type can't change. Create a new account instead.",
        values,
      };
    }
  }

  try {
    await db.$transaction(async (tx) => {
      const after = await tx.ledgerAccount.update({
        where: { id: before.id },
        data: result.account,
      });
      await recordAudit(tx, {
        organizationId: ctx.organization.id,
        actorId: ctx.user.id,
        action: "update",
        objectType: "LedgerAccount",
        objectId: before.id,
        before: JSON.parse(JSON.stringify(before)),
        after: JSON.parse(JSON.stringify(after)),
      });
    });
  } catch (error) {
    if (isDuplicateCode(error)) {
      return { error: `Account code ${result.account.code} is already used in this company.`, values };
    }
    throw error;
  }

  redirect(`/accounts?entity=${before.entityId}`);
}

/**
 * Archives or restores an account. Archived accounts disappear from forms but keep
 * their history. Admins and owners only.
 */
export async function setAccountArchived(form: FormData): Promise<void> {
  const ctx = await requireRole("ADMIN");
  const before = await findOwnAccount(String(form.get("accountId") ?? ""), ctx.organization.id);
  if (!before) throw new Error("Account not found.");
  const archive = form.get("archive") === "true";
  if (archive && before.isSystem) {
    throw new Error("This account is used by Augustan itself and can't be archived.");
  }

  await db.$transaction(async (tx) => {
    const after = await tx.ledgerAccount.update({
      where: { id: before.id },
      data: { archivedAt: archive ? new Date() : null },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: archive ? "archive" : "restore",
      objectType: "LedgerAccount",
      objectId: before.id,
      before: JSON.parse(JSON.stringify(before)),
      after: JSON.parse(JSON.stringify(after)),
    });
  });

  refresh();
}
