"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { closeYear, PostingError, reopenLatestClose } from "@/modules/finance/post-entry";
import { nextYearToClose } from "@/modules/finance/year-end";

export type YearEndState = { error?: string; done?: string };

/** Closes the next year that can be closed. Admins and owners. */
export async function closeYearAction(_prev: YearEndState, form: FormData): Promise<YearEndState> {
  const ctx = await requireRole("ADMIN");
  const entityId = String(form.get("entityId") ?? "");
  const year = Number(form.get("year"));
  if (form.get("confirm") !== "yes") return { error: "Tick the box to confirm." };
  const entity = await db.entity.findFirst({
    where: { id: entityId, organizationId: ctx.organization.id },
    select: { id: true, booksClosedThrough: true },
  });
  if (!entity) return { error: "Company not found." };
  const first = await db.journalEntry.findFirst({
    where: { entityId: entity.id },
    orderBy: { date: "asc" },
    select: { date: true },
  });
  // Only the next year in order, and only once it is over.
  const allowed = nextYearToClose({ closedThrough: entity.booksClosedThrough, firstEntryDate: first?.date ?? null, today: new Date() });
  if (allowed !== year) return { error: "That year can't be closed yet." };
  try {
    const result = await db.$transaction((tx) =>
      closeYear(tx, { organizationId: ctx.organization.id, entityId: entity.id, year, actorId: ctx.user.id }),
    );
    refresh();
    return { done: result.entry ? `Closed ${year}.` : `Closed ${year} (there was no profit or loss to move).` };
  } catch (error) {
    if (error instanceof PostingError) return { error: error.message };
    throw error;
  }
}

/** Reopens the most recent close. Owners only: it changes a finished year. */
export async function reopenAction(_prev: YearEndState, form: FormData): Promise<YearEndState> {
  const ctx = await requireRole("OWNER");
  if (form.get("confirm") !== "yes") return { error: "Tick the box to confirm." };
  try {
    const close = await db.$transaction((tx) =>
      reopenLatestClose(tx, {
        organizationId: ctx.organization.id,
        entityId: String(form.get("entityId") ?? ""),
        actorId: ctx.user.id,
      }),
    );
    refresh();
    return { done: `Reopened ${close.closedThrough.getUTCFullYear()}.` };
  } catch (error) {
    if (error instanceof PostingError) return { error: error.message };
    throw error;
  }
}
