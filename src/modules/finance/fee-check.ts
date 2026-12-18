/**
 * Compares the franchise fees each shop should owe for a month (rate × net sales)
 * with what has been recorded in the books.
 */
import type { Prisma } from "@/generated/prisma/client";
import { feeAccounts, feeOn } from "./franchise-fees";
import { notClosingEntry } from "./year-end";

export type FeeCheckRow = {
  locationId: string;
  locationName: string;
  netSales: bigint;
  royaltyExpected: bigint;
  royaltyRecorded: bigint;
  brandFundExpected: bigint;
  brandFundRecorded: bigint;
};

type Reader = Pick<Prisma.TransactionClient, "journalLine" | "ledgerAccount" | "location">;

export async function checkFees(
  db: Reader,
  input: { entityId: string; start: Date; end: Date; royaltyBps: number; brandFundBps: number },
): Promise<FeeCheckRow[]> {
  const [locations, accounts] = await Promise.all([
    db.location.findMany({
      where: { entityId: input.entityId, archivedAt: null },
      orderBy: [{ code: "asc" }, { name: "asc" }],
      select: { id: true, name: true },
    }),
    db.ledgerAccount.findMany({
      where: { entityId: input.entityId },
      select: { id: true, code: true, group: true },
    }),
  ]);
  const sums = await db.journalLine.groupBy({
    by: ["locationId", "accountId"],
    where: {
      entry: { entityId: input.entityId, date: { gte: input.start, lt: input.end }, ...notClosingEntry },
      locationId: { not: null },
    },
    _sum: { debit: true, credit: true },
  });

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  return locations.map((location) => {
    let netSales = 0n;
    let royaltyRecorded = 0n;
    let brandFundRecorded = 0n;
    for (const s of sums) {
      if (s.locationId !== location.id) continue;
      const account = accountById.get(s.accountId);
      const debitMinusCredit = (s._sum.debit ?? 0n) - (s._sum.credit ?? 0n);
      if (account?.group === "REVENUE" || account?.group === "CONTRA_REVENUE") netSales -= debitMinusCredit;
      if (account?.code === feeAccounts.royalty) royaltyRecorded += debitMinusCredit;
      if (account?.code === feeAccounts.brandFund) brandFundRecorded += debitMinusCredit;
    }
    return {
      locationId: location.id,
      locationName: location.name,
      netSales,
      royaltyExpected: feeOn(netSales, input.royaltyBps),
      royaltyRecorded,
      brandFundExpected: feeOn(netSales, input.brandFundBps),
      brandFundRecorded,
    };
  });
}
