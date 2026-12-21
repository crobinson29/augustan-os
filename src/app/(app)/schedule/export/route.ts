import { recordAudit } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { isDay, weekStart } from "@/modules/finance/flash";
import { staffScheduleRows } from "@/modules/scheduling/schedule";
import { loadWeek } from "@/modules/scheduling/schedule-data";

/** One shop's week for staff as CSV (times and hours, no pay): ?entity=&shop=&week=. Audited. */
export async function GET(request: Request) {
  const { organization, user } = await requireMember();
  const params = new URL(request.url).searchParams;
  const shop = await db.location.findFirst({
    where: { id: params.get("shop") ?? "", entity: { id: params.get("entity") ?? "", organizationId: organization.id } },
    select: { id: true, entityId: true, name: true },
  });
  const asked = params.get("week") ?? "";
  if (!shop || !isDay(asked)) return new Response("Not found", { status: 404 });
  const first = weekStart(asked);
  const week = await loadWeek(shop.entityId, shop.id, first);
  const csv = toCsv(staffScheduleRows(week.people, week.days, week.shifts));
  await recordAudit(db, {
    organizationId: organization.id,
    actorId: user.id,
    action: "export",
    objectType: "ScheduleWeek",
    objectId: shop.id,
    after: { weekStart: first, shifts: week.shifts.length },
  });
  const safeName = shop.name.replace(/[^A-Za-z0-9 .-]/g, "").trim() || "Shop";
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="Schedule ${safeName} ${first}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
