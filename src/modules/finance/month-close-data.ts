import "server-only";
import { db } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import type { MemberContext } from "@/lib/session";
import { PostingError } from "./post-entry";
import { reconcilableAccounts } from "./reconcile-data";
import {
  closableMonths,
  closeChecks,
  monthEnd,
  monthOf,
  monthStart,
  readTaskTitle,
  STARTER_TASKS,
  whyNotClose,
  whyNotReopen,
} from "./month-close";

/** Month-end close: the database side. Rules in month-close.ts. */

async function entityFor(organizationId: string, entityId: string) {
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId },
    select: { id: true, name: true, monthsClosedThrough: true },
  });
  if (!entity) throw new PostingError("Company not found.");
  return entity;
}

/** The automatic checks for one month, worked out from the books. */
export async function monthChecks(organizationId: string, entityId: string, month: string) {
  const start = monthStart(month);
  const end = monthEnd(month);
  const [accounts, waitingApproval, draftPayRuns, shops, sales] = await Promise.all([
    reconcilableAccounts(organizationId, entityId),
    db.entryDraft.count({ where: { organizationId, entityId, status: "PENDING", date: { lte: end } } }),
    db.payRun.count({ where: { entityId, entity: { organizationId }, status: "DRAFT", periodStart: { lte: end } } }),
    db.location.findMany({
      where: { entityId, entity: { organizationId }, archivedAt: null },
      orderBy: [{ code: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
    db.$queryRaw<{ location_id: string; days: number }[]>`
      SELECT jl.location_id, COUNT(DISTINCT je.date)::int AS days
      FROM journal_lines jl
      JOIN journal_entries je ON je.id = jl.entry_id
      JOIN ledger_accounts la ON la.id = jl.account_id
      WHERE je.entity_id = ${entityId}::uuid AND la.type = 'INCOME'
        AND je.kind <> 'YEAR_END_CLOSE'
        AND je.date >= ${start} AND je.date <= ${end} AND jl.location_id IS NOT NULL
      GROUP BY jl.location_id`,
  ]);
  // Only accounts with something recorded by the month's end need reconciling.
  const used = await db.journalLine.groupBy({
    by: ["accountId"],
    where: { accountId: { in: accounts.map((a) => a.id) }, entry: { date: { lte: end } } },
  });
  const usedIds = new Set(used.map((u) => u.accountId));
  const days = new Map(sales.map((s) => [s.location_id, s.days]));
  return closeChecks({
    month,
    accounts: accounts
      .filter((a) => usedIds.has(a.id))
      .map((a) => ({ id: a.id, code: a.code, name: a.name, reconciledThrough: a.lastFinished ? new Date(`${a.lastFinished.date}T00:00:00Z`) : null })),
    waitingApproval,
    draftPayRuns,
    shops: shops.map((s) => ({ name: s.name, salesDays: days.get(s.id) ?? 0 })),
  });
}

/** Everything the Month-end close page shows for one company. */
export async function loadMonthClose(organizationId: string, entityId: string, askedMonth: string | null, today: Date) {
  const entity = await entityFor(organizationId, entityId);
  const first = await db.journalEntry.findFirst({ where: { entityId }, orderBy: { date: "asc" }, select: { date: true } });
  const months = closableMonths({ closedThrough: entity.monthsClosedThrough, firstEntryDate: first?.date ?? null, today });
  const month = askedMonth && months.includes(askedMonth) ? askedMonth : (entity.monthsClosedThrough ? months[months.length - 1] : months[0]) ?? null;
  const [close, templates, history] = await Promise.all([
    month
      ? db.monthClose.findUnique({
          where: { entityId_month: { entityId, month: monthStart(month) } },
          include: { tasks: { orderBy: { position: "asc" } } },
        })
      : null,
    db.closeTaskTemplate.findMany({ where: { entityId, archivedAt: null }, orderBy: { position: "asc" } }),
    db.monthClose.findMany({ where: { entityId, status: "CLOSED" }, orderBy: { month: "desc" }, take: 12 }),
  ]);
  const checks = month ? await monthChecks(organizationId, entityId, month) : [];
  const userIds = [
    ...new Set([...(close?.tasks.map((t) => t.doneById) ?? []), ...history.map((h) => h.closedById)].filter((x): x is string => !!x)),
  ];
  const users = await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  const tasks = close?.tasks.map((t) => ({ id: t.id, title: t.title, done: t.doneAt !== null, by: t.doneById ? (name.get(t.doneById) ?? "Someone") : null })) ?? [];
  return {
    entity,
    months,
    month,
    close: close ? { id: close.id } : null,
    checks,
    tasks,
    templates: templates.map((t) => ({ id: t.id, title: t.title })),
    blocked: month ? whyNotClose(checks, close ? tasks : [{ title: "start", done: false }]) : null,
    history: history.map((h) => ({ id: h.id, month: monthOf(h.month), closedAt: h.closedAt, by: h.closedById ? (name.get(h.closedById) ?? "Someone") : null })),
  };
}

/** Starts a month's checklist, copying the company's tasks (a starter list the first time). */
export async function startMonth(ctx: MemberContext, entityId: string, month: string): Promise<string> {
  const entity = await entityFor(ctx.organization.id, entityId);
  const first = await db.journalEntry.findFirst({ where: { entityId }, orderBy: { date: "asc" }, select: { date: true } });
  if (!closableMonths({ closedThrough: entity.monthsClosedThrough, firstEntryDate: first?.date ?? null, today: new Date() }).includes(month)) {
    throw new PostingError("That month can't be closed now: it isn't over yet, or it's already closed.");
  }
  return db.$transaction(async (tx) => {
    const existing = await tx.monthClose.findUnique({ where: { entityId_month: { entityId, month: monthStart(month) } }, select: { id: true } });
    if (existing) return existing.id;
    let templates = await tx.closeTaskTemplate.findMany({ where: { entityId, archivedAt: null }, orderBy: { position: "asc" } });
    const everHad = await tx.closeTaskTemplate.count({ where: { entityId } });
    if (everHad === 0) {
      await tx.closeTaskTemplate.createMany({ data: STARTER_TASKS.map((title, i) => ({ entityId, title, position: i })) });
      templates = await tx.closeTaskTemplate.findMany({ where: { entityId, archivedAt: null }, orderBy: { position: "asc" } });
    }
    const close = await tx.monthClose.create({
      data: {
        entityId,
        month: monthStart(month),
        startedById: ctx.user.id,
        tasks: { create: templates.map((t, i) => ({ title: t.title, position: i })) },
      },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "create",
      objectType: "MonthClose",
      objectId: close.id,
      after: { month },
    });
    return close.id;
  });
}

/** Ticks or unticks a task on an open month. */
export async function setTaskDone(ctx: MemberContext, taskId: string, done: boolean): Promise<void> {
  const task = await db.monthCloseTask.findFirst({
    where: { id: taskId, monthClose: { entity: { organizationId: ctx.organization.id } } },
    select: { id: true, title: true, monthClose: { select: { id: true, status: true } } },
  });
  if (!task) throw new PostingError("Task not found.");
  if (task.monthClose.status !== "OPEN") throw new PostingError("This month is closed.");
  await db.$transaction(async (tx) => {
    await tx.monthCloseTask.update({
      where: { id: task.id },
      data: done ? { doneById: ctx.user.id, doneAt: new Date() } : { doneById: null, doneAt: null },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "MonthCloseTask",
      objectId: task.id,
      after: { title: task.title, done },
    });
  });
}

/** Closes the month: checks again, then locks the books through its last day. Admins and owners. */
export async function closeMonth(ctx: MemberContext, closeId: string): Promise<string> {
  const close = await db.monthClose.findFirst({
    where: { id: closeId, entity: { organizationId: ctx.organization.id } },
    include: { tasks: true, entity: { select: { id: true, monthsClosedThrough: true } } },
  });
  if (!close) throw new PostingError("Month not found.");
  if (close.status !== "OPEN") throw new PostingError("This month is already closed.");
  const month = monthOf(close.month);
  const end = monthEnd(month);
  if (close.entity.monthsClosedThrough && close.entity.monthsClosedThrough >= end) throw new PostingError("This month is already closed.");
  if (end >= new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z")) throw new PostingError("The month isn't over yet.");
  const checks = await monthChecks(ctx.organization.id, close.entityId, month);
  const why = whyNotClose(checks, close.tasks.map((t) => ({ title: t.title, done: t.doneAt !== null })));
  if (why) throw new PostingError(why);

  await db.$transaction(async (tx) => {
    const locked = await tx.entity.updateMany({
      where: { id: close.entityId, OR: [{ monthsClosedThrough: null }, { monthsClosedThrough: { lt: end } }] },
      data: { monthsClosedThrough: end },
    });
    if (locked.count !== 1) throw new PostingError("This month is already closed.");
    await tx.monthClose.update({ where: { id: close.id }, data: { status: "CLOSED", closedById: ctx.user.id, closedAt: new Date() } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "close",
      objectType: "MonthClose",
      objectId: close.id,
      before: { monthsClosedThrough: close.entity.monthsClosedThrough?.toISOString().slice(0, 10) ?? null },
      after: { monthsClosedThrough: end.toISOString().slice(0, 10) },
    });
  });
  return month;
}

/** Reopens the newest closed month. Owners only. */
export async function reopenMonth(ctx: MemberContext, closeId: string): Promise<string> {
  const close = await db.monthClose.findFirst({
    where: { id: closeId, entity: { organizationId: ctx.organization.id } },
    include: { entity: { select: { id: true, monthsClosedThrough: true } } },
  });
  if (!close || close.status !== "CLOSED") throw new PostingError("Month not found.");
  const month = monthOf(close.month);
  const why = whyNotReopen(month, close.entity.monthsClosedThrough, ctx.role);
  if (why) throw new PostingError(why);
  const earlier = await db.monthClose.findFirst({
    where: { entityId: close.entityId, status: "CLOSED", month: { lt: close.month } },
    orderBy: { month: "desc" },
    select: { month: true },
  });
  const back = earlier ? monthEnd(monthOf(earlier.month)) : null;
  await db.$transaction(async (tx) => {
    await tx.entity.update({ where: { id: close.entityId }, data: { monthsClosedThrough: back } });
    await tx.monthClose.update({ where: { id: close.id }, data: { status: "OPEN", closedById: null, closedAt: null } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "reopen",
      objectType: "MonthClose",
      objectId: close.id,
      before: { monthsClosedThrough: close.entity.monthsClosedThrough?.toISOString().slice(0, 10) ?? null },
      after: { monthsClosedThrough: back?.toISOString().slice(0, 10) ?? null },
    });
  });
  return month;
}

/** Adds a task to the company's list (used for months started from now on). Admins and owners. */
export async function addTemplate(ctx: MemberContext, entityId: string, raw: string): Promise<void> {
  await entityFor(ctx.organization.id, entityId);
  const read = readTaskTitle(raw);
  if ("error" in read) throw new PostingError(read.error);
  await db.$transaction(async (tx) => {
    const last = await tx.closeTaskTemplate.findFirst({ where: { entityId }, orderBy: { position: "desc" }, select: { position: true } });
    const everHad = last !== null;
    if (!everHad) {
      await tx.closeTaskTemplate.createMany({ data: STARTER_TASKS.map((title, i) => ({ entityId, title, position: i })) });
    }
    const t = await tx.closeTaskTemplate.create({
      data: { entityId, title: read.title, position: everHad ? last.position + 1 : STARTER_TASKS.length },
    });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "CloseTaskTemplate", objectId: t.id, after: { title: t.title } });
  });
}

export async function removeTemplate(ctx: MemberContext, templateId: string): Promise<void> {
  const t = await db.closeTaskTemplate.findFirst({
    where: { id: templateId, entity: { organizationId: ctx.organization.id }, archivedAt: null },
    select: { id: true, title: true },
  });
  if (!t) throw new PostingError("Task not found.");
  await db.$transaction(async (tx) => {
    await tx.closeTaskTemplate.update({ where: { id: t.id }, data: { archivedAt: new Date() } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "archive", objectType: "CloseTaskTemplate", objectId: t.id, before: { title: t.title } });
  });
}
