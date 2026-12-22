"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { budgetYears, readChange, readScenarioName, type Assumptions } from "@/modules/finance/forecast";
import { deleteScenario, saveScenario } from "@/modules/finance/forecast-scenarios-data";
import { saveForecastAsBudget } from "@/modules/finance/forecast-data";
import { loadScope } from "@/modules/finance/report-data";

// Budgets are entered by admins and owners (like the budget screen), so saving a forecast as one is too.

const text = (form: FormData, k: string) => String(form.get(k) ?? "");

export async function saveAsBudgetAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const back = new URLSearchParams();
  for (const k of ["entity", "shop", "sales", "food", "labor", "other"]) if (text(form, k)) back.set(k, text(form, k));
  const go = (key: "error" | "done", message: string): never => {
    back.set(key, message);
    redirect(`/forecast?${back}#budget`);
  };
  const scope = await loadScope(ctx.organization.id, text(form, "entity"));
  if (!scope || scope.key === "all" || scope.key !== text(form, "entity")) go("error", "Choose one company.");
  const shopId = text(form, "shop");
  const shop = shopId ? scope!.locations?.find((l) => l.id === shopId) ?? null : null;
  if (shopId && !shop) go("error", "Shop not found.");
  const year = Number(text(form, "year"));
  if (!budgetYears(new Date().toISOString().slice(0, 10)).includes(year)) go("error", "A forecast can only become next year's budget (or this year's in January), so months already over keep their budget.");
  if (text(form, "confirm") !== "yes") go("error", `Tick the box to confirm replacing the ${year} budget.`);
  const changes: Partial<Assumptions> = {};
  for (const [k, label] of [["sales", "Sales"], ["food", "Food cost"], ["labor", "Labor"], ["other", "Other costs"]] as const) {
    const read = readChange(text(form, k), label);
    if ("error" in read) go("error", read.error);
    else changes[`${k}Bps`] = read.bps;
  }
  const today = new Date().toISOString().slice(0, 10);
  const result = await saveForecastAsBudget(ctx, scope!, shop ? { id: shop.id, name: shop.name } : null, year, today, changes as Assumptions);
  if ("error" in result) go("error", result.error);
  else go("done", result.changed ? `Saved as the ${year} budget (${result.changed} accounts changed). See Reports → Budget.` : `The ${year} budget already matches this forecast.`);
}

function backTo(form: FormData) {
  const back = new URLSearchParams();
  for (const k of ["entity", "shop", "sales", "food", "labor", "other"]) if (text(form, k)) back.set(k, text(form, k));
  return (key: "error" | "done", message: string): never => {
    back.set(key, message);
    redirect(`/forecast?${back}`);
  };
}

/** Saves the What if boxes under a name (members; the organization shares its scenarios). */
export async function saveScenarioAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const go = backTo(form);
  const name = readScenarioName(text(form, "name"));
  if ("error" in name) go("error", name.error);
  const changes: Partial<Assumptions> = {};
  for (const [k, label] of [["sales", "Sales"], ["food", "Food cost"], ["labor", "Labor"], ["other", "Other costs"]] as const) {
    const read = readChange(text(form, k), label);
    if ("error" in read) go("error", read.error);
    else changes[`${k}Bps`] = read.bps;
  }
  if (Object.values(changes).every((v) => v === 0)) go("error", "Type at least one change in What if first.");
  const n = (name as { name: string }).name;
  const r = await saveScenario(ctx.organization.id, ctx.user.id, n, changes as Assumptions);
  go("done", r.replaced ? `Scenario “${n}” updated.` : `Scenario “${n}” saved.`);
}

export async function deleteScenarioAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const go = backTo(form);
  const ok = await deleteScenario(ctx.organization.id, ctx.user.id, text(form, "id"));
  go(ok ? "done" : "error", ok ? "Scenario deleted." : "Scenario not found.");
}
