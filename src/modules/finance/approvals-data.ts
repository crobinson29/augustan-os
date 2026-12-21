import "server-only";
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import type { MemberContext } from "@/lib/session";
import type { EntryKind } from "@/generated/prisma/enums";
import type { LineDraft } from "./journal";
import { correctEntry, PostingError, postEntry } from "./post-entry";
import {
  entryAmount,
  linesFromJson,
  linesToJson,
  needsApproval,
  whyNotDecide,
  whyNotRequireApproval,
  whyNotWithdraw,
} from "./approvals";

/** Journal entries with approval: the database side. Rules in approvals.ts. */

export async function approvalSetting(entityId: string) {
  const e = await db.entity.findUnique({
    where: { id: entityId },
    select: { approvalRequired: true, approvalMinAmount: true },
  });
  return { required: e?.approvalRequired ?? false, minAmount: e?.approvalMinAmount ?? 0n };
}

/**
 * If the company wants approval for these lines, saves them as a draft and returns its id;
 * otherwise returns null and the caller posts as usual. A quick check that the date isn't
 * in closed books happens here too, so the author hears about it now and not on approval.
 */
export async function draftIfNeeded(
  ctx: MemberContext,
  input: { entityId: string; kind: EntryKind; date: Date; memo: string; lines: LineDraft[]; correctsId?: string },
): Promise<string | null> {
  const entity = await db.entity.findFirst({
    where: { id: input.entityId, organizationId: ctx.organization.id },
    select: { approvalRequired: true, approvalMinAmount: true, booksClosedThrough: true, monthsClosedThrough: true },
  });
  if (!entity) throw new PostingError("Company not found.");
  if (!needsApproval({ required: entity.approvalRequired, minAmount: entity.approvalMinAmount }, input.lines)) return null;
  for (const through of [entity.booksClosedThrough, entity.monthsClosedThrough]) {
    if (through && input.date <= through) {
      throw new PostingError(`The books are closed through ${through.toISOString().slice(0, 10)}. Choose a later date.`);
    }
  }
  const debits = entryAmount(input.lines);
  const credits = input.lines.reduce((s, l) => s + l.credit, 0n);
  if (debits !== credits || debits <= 0n) throw new PostingError("The entry doesn't balance.");

  return db.$transaction(async (tx) => {
    const draft = await tx.entryDraft.create({
      data: {
        organizationId: ctx.organization.id,
        entityId: input.entityId,
        kind: input.kind,
        date: input.date,
        memo: input.memo,
        lines: linesToJson(input.lines),
        amount: debits,
        correctsId: input.correctsId ?? null,
        createdById: ctx.user.id,
      },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "EntryDraft",
      objectId: draft.id,
      after: { date: input.date.toISOString().slice(0, 10), memo: input.memo, amount: debits.toString(), edit: Boolean(input.correctsId) },
    });
    return draft.id;
  });
}

async function draftFor(ctx: MemberContext, draftId: string) {
  const draft = await db.entryDraft.findFirst({ where: { id: draftId, organizationId: ctx.organization.id } });
  if (!draft) throw new PostingError("Entry not found.");
  return draft;
}

/** Approves a draft: posts it (or the edit) and links the result. Returns the new entry's id. */
export async function approveDraft(ctx: MemberContext, draftId: string): Promise<string> {
  const draft = await draftFor(ctx, draftId);
  const why = whyNotDecide(draft, ctx.user.id, ctx.role);
  if (why) throw new PostingError(why);
  const lines = linesFromJson(draft.lines);

  return db.$transaction(async (tx) => {
    // Claim it first, so two people approving at once can't post it twice.
    const claimed = await tx.entryDraft.updateMany({
      where: { id: draft.id, status: "PENDING" },
      data: { status: "APPROVED", decidedById: ctx.user.id, decidedAt: new Date() },
    });
    if (claimed.count !== 1) throw new PostingError("This entry was already dealt with.");

    let entryId: string;
    if (draft.correctsId) {
      const { replacement } = await correctEntry(tx, {
        organizationId: ctx.organization.id,
        entryId: draft.correctsId,
        date: draft.date,
        memo: draft.memo,
        lines,
        actorId: draft.createdById,
      });
      entryId = replacement.id;
    } else {
      const entry = await postEntry(tx, {
        organizationId: ctx.organization.id,
        entityId: draft.entityId,
        date: draft.date,
        memo: draft.memo,
        kind: draft.kind,
        lines,
        actorId: draft.createdById,
      });
      entryId = entry.id;
    }
    await tx.entryDraft.update({ where: { id: draft.id }, data: { journalEntryId: entryId } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "approve",
      objectType: "EntryDraft",
      objectId: draft.id,
      after: { journalEntryId: entryId },
    });
    return entryId;
  });
}

export async function rejectDraft(ctx: MemberContext, draftId: string, note: string): Promise<void> {
  const draft = await draftFor(ctx, draftId);
  const why = whyNotDecide(draft, ctx.user.id, ctx.role);
  if (why) throw new PostingError(why);
  await db.$transaction(async (tx) => {
    const done = await tx.entryDraft.updateMany({
      where: { id: draft.id, status: "PENDING" },
      data: { status: "REJECTED", decidedById: ctx.user.id, decidedAt: new Date(), note },
    });
    if (done.count !== 1) throw new PostingError("This entry was already dealt with.");
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "reject",
      objectType: "EntryDraft",
      objectId: draft.id,
      after: { note },
    });
  });
}

export async function withdrawDraft(ctx: MemberContext, draftId: string): Promise<void> {
  const draft = await draftFor(ctx, draftId);
  const why = whyNotWithdraw(draft, ctx.user.id);
  if (why) throw new PostingError(why);
  await db.$transaction(async (tx) => {
    const done = await tx.entryDraft.updateMany({
      where: { id: draft.id, status: "PENDING" },
      data: { status: "WITHDRAWN", decidedById: ctx.user.id, decidedAt: new Date() },
    });
    if (done.count !== 1) throw new PostingError("This entry was already dealt with.");
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "delete",
      objectType: "EntryDraft",
      objectId: draft.id,
    });
  });
}

/** Turns approval on or off for a company. Admins and owners (checked by the caller). */
export async function setApproval(
  ctx: MemberContext,
  entityId: string,
  required: boolean,
  minAmount: bigint,
  billsRequired = false,
): Promise<void> {
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId: ctx.organization.id },
    select: { id: true, approvalRequired: true, approvalMinAmount: true, billApprovalRequired: true },
  });
  if (!entity) throw new PostingError("Company not found.");
  if (required || billsRequired) {
    const approvers = await db.membership.count({
      where: { organizationId: ctx.organization.id, role: { in: ["OWNER", "ADMIN"] } },
    });
    const why = whyNotRequireApproval(approvers);
    if (why) throw new PostingError(why);
  }
  await db.$transaction(async (tx) => {
    await tx.entity.update({
      where: { id: entity.id },
      data: { approvalRequired: required, approvalMinAmount: minAmount, billApprovalRequired: billsRequired },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Entity",
      objectId: entity.id,
      before: { approvalRequired: entity.approvalRequired, approvalMinAmount: entity.approvalMinAmount.toString(), billApprovalRequired: entity.billApprovalRequired },
      after: { approvalRequired: required, approvalMinAmount: minAmount.toString(), billApprovalRequired: billsRequired },
    });
  });
}

/** Drafts for the Waiting for approval page: waiting ones, then the last 30 decided. */
export async function loadDrafts(organizationId: string) {
  const [pending, recent] = await Promise.all([
    db.entryDraft.findMany({ where: { organizationId, status: "PENDING" }, orderBy: { createdAt: "asc" } }),
    db.entryDraft.findMany({
      where: { organizationId, status: { not: "PENDING" } },
      orderBy: { decidedAt: "desc" },
      take: 30,
    }),
  ]);
  const all = [...pending, ...recent];
  const accountIds = new Set<string>();
  const locationIds = new Set<string>();
  const lines = new Map(all.map((d) => [d.id, linesFromJson(d.lines)]));
  for (const ls of lines.values()) {
    for (const l of ls) {
      accountIds.add(l.accountId);
      if (l.locationId) locationIds.add(l.locationId);
    }
  }
  const userIds = new Set(all.flatMap((d) => [d.createdById, d.decidedById].filter((x): x is string => !!x)));
  const correctsIds = all.map((d) => d.correctsId).filter((x): x is string => !!x);
  const [accounts, locations, users, entities, corrected] = await Promise.all([
    db.ledgerAccount.findMany({ where: { id: { in: [...accountIds] } }, select: { id: true, code: true, name: true } }),
    db.location.findMany({ where: { id: { in: [...locationIds] } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } }),
    db.entity.findMany({ where: { organizationId }, select: { id: true, name: true, currency: true } }),
    db.journalEntry.findMany({ where: { id: { in: correctsIds } }, select: { id: true, number: true } }),
  ]);
  const account = new Map(accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
  const location = new Map(locations.map((l) => [l.id, l.name]));
  const user = new Map(users.map((u) => [u.id, u.name]));
  const entity = new Map(entities.map((e) => [e.id, e]));
  const number = new Map(corrected.map((e) => [e.id, e.number]));
  const view = (d: (typeof all)[number]) => ({
    id: d.id,
    status: d.status,
    date: d.date,
    memo: d.memo,
    amount: d.amount,
    note: d.note,
    createdById: d.createdById,
    author: user.get(d.createdById) ?? "Someone",
    decider: d.decidedById ? (user.get(d.decidedById) ?? "Someone") : null,
    decidedAt: d.decidedAt,
    createdAt: d.createdAt,
    journalEntryId: d.journalEntryId,
    editOf: d.correctsId ? { id: d.correctsId, number: number.get(d.correctsId) ?? null } : null,
    company: entity.get(d.entityId)?.name ?? "",
    currency: entity.get(d.entityId)?.currency ?? "USD",
    lines: (lines.get(d.id) ?? []).map((l) => ({
      account: account.get(l.accountId) ?? "Unknown account",
      location: l.locationId ? (location.get(l.locationId) ?? "") : "",
      debit: l.debit,
      credit: l.credit,
    })),
  });
  return { pending: pending.map(view), recent: recent.map(view) };
}

export async function pendingCount(organizationId: string): Promise<number> {
  return db.entryDraft.count({ where: { organizationId, status: "PENDING" } });
}
