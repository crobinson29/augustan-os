"use server";

import { refresh } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { checkFees } from "@/modules/finance/fee-check";
import { feeAccounts, monthRange, parseRate } from "@/modules/finance/franchise-fees";
import { PostingError, postEntry } from "@/modules/finance/post-entry";

export type RatesState = { error?: string; saved?: boolean };

/** Sets a company's royalty and brand fund percentages. Admins and owners. */
export async function saveFeeRates(_prev: RatesState, form: FormData): Promise<RatesState> {
  const ctx = await requireRole("ADMIN");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id },
  });
  if (!entity) return { error: "Company not found." };
  const royalty = parseRate(String(form.get("royalty") ?? ""));
  const brandFund = parseRate(String(form.get("brandFund") ?? ""));
  if (royalty === "invalid" || brandFund === "invalid") {
    return { error: "Enter percentages like 6 or 6.5 (up to two decimals, below 100)." };
  }
  await db.$transaction(async (tx) => {
    const after = await tx.entity.update({
      where: { id: entity.id },
      data: { royaltyRateBps: royalty, brandFundRateBps: brandFund },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "Entity",
      objectId: entity.id,
      before: { royaltyRateBps: entity.royaltyRateBps, brandFundRateBps: entity.brandFundRateBps },
      after: { royaltyRateBps: after.royaltyRateBps, brandFundRateBps: after.brandFundRateBps },
    });
  });
  refresh();
  return { saved: true };
}

/**
 * Records the fees a month still owes: for each shop, expected minus already recorded,
 * as an expense owed to the brand (Dr fee expense, Cr royalties & fund fees payable),
 * dated the month's last day. Paying the brand later clears what is owed.
 * Shops where more was recorded than expected are left alone: that needs a human look.
 */
export async function recordMissingFees(form: FormData): Promise<void> {
  const ctx = await requireRole("MEMBER");
  const entity = await db.entity.findFirst({
    where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id, organization: { franchiseFeesEnabled: true } },
    include: { accounts: { select: { id: true, code: true } } },
  });
  const range = monthRange(String(form.get("month") ?? ""));
  if (!entity || !range || !entity.royaltyRateBps && !entity.brandFundRateBps) return;
  const id = (code: string) => entity.accounts.find((a) => a.code === code)?.id;
  const royaltyId = id(feeAccounts.royalty);
  const brandFundId = id(feeAccounts.brandFund);
  const payableId = id(feeAccounts.payable);
  if (!royaltyId || !brandFundId || !payableId) {
    throw new PostingError("This company's chart needs accounts 6100, 6110 and 2500 for franchise fees.");
  }

  await db.$transaction(async (tx) => {
    const rows = await checkFees(tx, {
      entityId: entity.id,
      start: range.start,
      end: range.end,
      royaltyBps: entity.royaltyRateBps ?? 0,
      brandFundBps: entity.brandFundRateBps ?? 0,
    });
    const month = range.start.toISOString().slice(0, 7);
    for (const row of rows) {
      const royalty = row.royaltyExpected - row.royaltyRecorded;
      const brandFund = row.brandFundExpected - row.brandFundRecorded;
      const lines = [];
      if (royalty > 0n) lines.push({ accountId: royaltyId, locationId: row.locationId, debit: royalty, credit: 0n });
      if (brandFund > 0n) lines.push({ accountId: brandFundId, locationId: row.locationId, debit: brandFund, credit: 0n });
      const total = lines.reduce((t, l) => t + l.debit, 0n);
      if (total === 0n) continue;
      lines.push({ accountId: payableId, locationId: row.locationId, debit: 0n, credit: total });
      await postEntry(tx, {
        organizationId: ctx.organization.id,
        entityId: entity.id,
        date: range.lastDay,
        memo: `Franchise fees owed for ${month}, ${row.locationName}`,
        kind: "JOURNAL",
        lines,
        actorId: ctx.user.id,
      });
    }
  });
  refresh();
}
