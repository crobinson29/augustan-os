"use server";

import { redirect } from "next/navigation";
import { requireRole } from "@/lib/session";
import { approvableInBulk, readDecision, readRule, readSplit, type RuleInput } from "@/modules/bookkeeping/expense-agent";
import { parseMoney } from "@/lib/money";
import { suggestWithAi } from "@/modules/bookkeeping/expense-ai";
import { approveLines, deleteRule, ignoreLines, loadQueue, queueChoices, queueFile, restoreLine, saveRule, undoLine, type Approval } from "@/modules/bookkeeping/review-data";
import { PostingError } from "@/modules/finance/post-entry";

// The review queue: members and above import statements, approve or ignore lines and save
// rules (like the bank import); admins and owners delete rules. Nothing is recorded until a
// person approves a line, and the AI only ever suggests.

const text = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const today = () => new Date().toISOString().slice(0, 10);
const MAX_FILE = 3 * 1024 * 1024;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

type Path = "/bookkeeping/review" | "/bookkeeping/rules";
function back(path: Path, form: FormData, key: "error" | "done", message: string, extra: Record<string, string> = {}): never {
  const keep: Record<string, string> = { entity: text(form, "entity") };
  for (const k of ["status", "account", "month"]) if (text(form, `keep_${k}`)) keep[k] = text(form, `keep_${k}`);
  redirect(`${path}?${new URLSearchParams({ ...keep, ...extra, [key]: message })}`);
}

export async function uploadStatementAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) back("/bookkeeping/review", form, "error", "Choose a bank or card statement file (CSV, OFX, QFX or QBO).");
  if (file.size > MAX_FILE) back("/bookkeeping/review", form, "error", "That file is over 3 MB. Split it into smaller date ranges.");
  const r = await queueFile(ctx, text(form, "entity"), text(form, "statementAccount"), await file.text(), file.name);
  if ("error" in r) back("/bookkeeping/review", form, "error", r.error);
  const parts = [`${plural(r.added, "line")} added to the queue.`];
  if (r.skipped) parts.push(`${plural(r.skipped, "line")} were already queued or in the books.`);
  if (r.problems.length) parts.push(`${plural(r.problems.length, "row")} couldn't be read: ${r.problems.slice(0, 3).join("; ")}`);
  back("/bookkeeping/review", form, "done", parts.join(" "));
}

export async function suggestWithAiAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const r = await suggestWithAi(ctx, text(form, "entity"));
  if ("error" in r) back("/bookkeeping/review", form, "error", r.error);
  if (r.asked === 0) back("/bookkeeping/review", form, "done", "Every waiting line already has a rule, a transfer match or an AI suggestion.");
  back("/bookkeeping/review", form, "done", `The AI suggested ${r.suggested} of ${plural(r.asked, "line")}${r.cost ? ` (about ${r.cost})` : ""}. Check each before approving.`);
}

/** Approve selected / Approve all / Ignore selected, from the review table. */
export async function reviewAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const intent = text(form, "intent");
  const queue = await loadQueue(ctx.organization.id, entity, { status: "PENDING" });
  if (!queue) back("/bookkeeping/review", form, "error", "Company not found.");
  const shown = new Set(form.getAll("shown").map(String));
  const lines = queue.lines.filter((l) => shown.has(l.id));
  const picked = new Set(form.getAll("pick").map(String));

  if (intent === "ignore") {
    const ids = lines.filter((l) => picked.has(l.id)).map((l) => l.id);
    if (ids.length === 0) back("/bookkeeping/review", form, "error", "Tick the lines to ignore.");
    const n = await ignoreLines(ctx, entity, ids);
    back("/bookkeeping/review", form, "done", `${plural(n, "line")} ignored: nothing was recorded. Find them under Ignored.`);
  }

  const chosen = intent === "all" ? lines.filter((l) => approvableInBulk(l.suggestion)) : lines.filter((l) => picked.has(l.id));
  if (chosen.length === 0) back("/bookkeeping/review", form, "error", intent === "all" ? "No line is ready for Approve all: give each an account, and approve flagged lines one by one." : "Tick the lines to approve.");
  const get = (name: string) => (form.has(name) ? String(form.get(name)) : null);
  const approvals: Approval[] = [];
  const rules: RuleInput[] = [];
  const problems: string[] = [];
  const cents = (t: string) => {
    try {
      return parseMoney(t, queue.entity.currency).amount;
    } catch {
      return null;
    }
  };
  for (const l of chosen) {
    if (get(`split_${l.id}`) === "on") {
      const parts = readSplit(get, l, queue.accounts, queue.shops, cents);
      if ("error" in parts) {
        problems.push(`${l.date} ${l.description}: ${parts.error}`);
        continue;
      }
      // The split's first part stands in for the single account the row would otherwise need.
      const d = readDecision((n) => (n === `account_${l.id}` ? parts[0].accountId : n === `shop_${l.id}` ? (parts[0].locationId ?? "") : get(n)), l, queue.accounts, queue.shops);
      if ("error" in d) problems.push(`${l.date} ${l.description}: ${d.error}`);
      else approvals.push({ ...d, parts });
      continue;
    }
    const d = readDecision(get, l, queue.accounts, queue.shops);
    if ("error" in d) {
      problems.push(`${l.date} ${l.description}: ${d.error}`);
      continue;
    }
    const s = l.suggestion;
    approvals.push({ ...d, ruleId: s.source === "rule" && s.accountId === d.accountId ? s.ruleId : null });
    if (get(`rule_${l.id}`) === "on") {
      const r = readRule((n) => ({ contains: get(`rulecontains_${l.id}`), direction: l.amount > 0n ? "IN" : "OUT", account: d.accountId, shop: d.locationId ?? "", vendor: d.vendor, memo: null })[n] ?? null, queue.accounts, queue.shops);
      if ("error" in r) problems.push(`Rule for ${l.description}: ${r.error}`);
      else rules.push(r);
    }
  }
  const result = await approveLines(ctx, entity, approvals, rules);
  const all = [...problems, ...result.errors];
  const message = [`${plural(result.posted, "line")} recorded.`, result.rules ? `${plural(result.rules, "rule")} saved.` : "", all.length ? `Not recorded: ${all.slice(0, 5).join(" · ")}${all.length > 5 ? ` and ${all.length - 5} more` : ""}` : ""].filter(Boolean).join(" ");
  back("/bookkeeping/review", form, result.posted === 0 && all.length ? "error" : "done", message);
}

export async function undoLineAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  try {
    await undoLine(ctx, text(form, "entity"), text(form, "line"), today());
  } catch (e) {
    if (e instanceof PostingError) back("/bookkeeping/review", form, "error", e.message);
    throw e;
  }
  back("/bookkeeping/review", form, "done", "Undone: the entry was reversed and the line is waiting again.");
}

export async function restoreLineAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const ok = await restoreLine(ctx, text(form, "entity"), text(form, "line"));
  back("/bookkeeping/review", form, ok ? "done" : "error", ok ? "The line is waiting again." : "That line isn't ignored.");
}

// ─── Rules ───────────────────────────────────────────────────────────────────

export async function saveRuleAction(form: FormData) {
  const ctx = await requireRole("MEMBER");
  const entity = text(form, "entity");
  const choices = await queueChoices(ctx.organization.id, entity);
  if (!choices) back("/bookkeeping/rules", form, "error", "Company not found.");
  const r = readRule((n) => (form.has(n) ? String(form.get(n)) : null), choices.accounts, choices.shops);
  if ("error" in r) back("/bookkeeping/rules", form, "error", r.error);
  try {
    const saved = await saveRule(ctx, entity, r, text(form, "id") || undefined);
    if (!saved) back("/bookkeeping/rules", form, "error", "That rule wasn't found.");
  } catch (e) {
    if (e instanceof PostingError) back("/bookkeeping/rules", form, "error", e.message);
    throw e;
  }
  back("/bookkeeping/rules", form, "done", `Rule saved: descriptions containing "${r.contains}".`);
}

export async function deleteRuleAction(form: FormData) {
  const ctx = await requireRole("ADMIN");
  const ok = await deleteRule(ctx, text(form, "entity"), text(form, "id"));
  back("/bookkeeping/rules", form, ok ? "done" : "error", ok ? "Rule deleted." : "That rule wasn't found.");
}
