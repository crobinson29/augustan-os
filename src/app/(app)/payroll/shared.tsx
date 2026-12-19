import Link from "next/link";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { hasRole } from "@/lib/roles";
import type { MemberContext } from "@/lib/session";

/** Payroll shows wages and tax details, so only admins and owners see it. */
export function canSeePayroll(role: MemberContext["role"]): boolean {
  return hasRole(role, "ADMIN");
}

export function PayrollNotAllowed() {
  return (
    <p className="mt-6 rounded-[10px] border border-line bg-panel p-6 text-sm text-muted">
      Payroll shows wages and tax details, so only admins and owners can open it.{" "}
      <Link href="/" className="text-accent hover:underline">
        Back to the dashboard
      </Link>
    </p>
  );
}

/** The organization's companies with their open shops; the asked-for one or the first. */
export async function payrollCompany(organizationId: string, askedId: string) {
  const entities = await db.entity.findMany({
    where: { organizationId, archivedAt: null },
    orderBy: { name: "asc" },
    include: {
      locations: { where: { archivedAt: null }, orderBy: [{ code: "asc" }, { name: "asc" }], select: { id: true, name: true, code: true } },
    },
  });
  const entity = entities.find((e) => e.id === askedId) ?? entities[0] ?? null;
  return { entities, entity };
}

export const usd = (cents: bigint) => formatMoney(money(cents, "USD"));
/** "$7.25" with no thousands needed, for rates. */
export const perHour = (cents: bigint) => `${usd(cents)}/hr`;
/** Cents as typed text for a form ("" for 0). */
export const amountText = (cents: bigint | null) => (!cents ? "" : `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`);
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
export const longDate = (s: string) =>
  new Date(`${s}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Pay run status badges. */
export const statusBadge = {
  DRAFT: "rounded bg-warn-soft px-2 py-0.5 text-xs text-warn",
  APPROVED: "rounded bg-good-soft px-2 py-0.5 text-xs text-good",
  VOID: "rounded bg-page px-2 py-0.5 text-xs text-muted line-through",
} as const;
export const statusLabel = { DRAFT: "Draft", APPROVED: "Approved", VOID: "Void" } as const;
