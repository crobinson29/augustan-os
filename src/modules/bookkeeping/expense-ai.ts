/**
 * Optional: asks Claude for suggestions on queue lines no saved rule covers. Only when AI mode
 * is on for the organization (aiSettings: an API key, and the organization allowed to send its
 * data). The AI sees each line's date, amount and description plus the chart of accounts and
 * shop names, and only ever saves a suggestion: a person approves every line.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import type { MemberContext } from "@/lib/session";
import { aiCost, aiOffReason } from "@/modules/finance/ai-chat";
import { aiFor, recordAiUsage } from "@/modules/finance/ai-usage-data";
import { AI_BATCH, aiPrompt, aiSchema, pickRule, readAiReply, suggestAll, type QueueLine } from "./expense-agent";
import { queueChoices } from "./review-data";

let client: Anthropic | undefined;
const claude = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 90_000 }));

export type AiRun = { asked: number; suggested: number; cost: string | null } | { error: string };

export async function suggestWithAi(ctx: MemberContext, entityId: string): Promise<AiRun> {
  const settings = await aiFor(ctx.organization);
  if (!settings.on) return { error: aiOffReason(settings.why) };
  const choices = await queueChoices(ctx.organization.id, entityId);
  if (!choices) return { error: "Company not found." };

  const rows = await db.importedLine.findMany({ where: { entityId, status: "PENDING" }, orderBy: [{ date: "asc" }, { id: "asc" }], take: 2000 });
  const all: QueueLine[] = rows.map((r) => ({ id: r.id, accountId: r.accountId, date: r.date.toISOString().slice(0, 10), description: r.description, amount: r.amount }));
  const rules = await db.categoryRule.findMany({ where: { entityId }, select: { id: true, contains: true, direction: true, accountId: true, locationId: true, vendor: true, memo: true } });
  // Rules and transfers first: the AI is only asked about what they leave open, and never twice.
  const plain = suggestAll({ accounts: choices.accounts, shops: choices.shops, rules, lines: all, book: new Map() });
  const asked = new Set(rows.filter((r) => r.aiAt).map((r) => r.id));
  const todo = all.filter((l) => !asked.has(l.id) && !pickRule(rules, l) && plain.get(l.id)?.source !== "transfer").slice(0, AI_BATCH);
  if (todo.length === 0) return { asked: 0, suggested: 0, cost: null };

  const { system, user } = aiPrompt(todo, choices.accounts, choices.shops);
  let response: Anthropic.Message;
  try {
    response = await claude().messages.create({
      model: settings.model,
      max_tokens: 8000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort: "low", format: { type: "json_schema", schema: aiSchema(choices.accounts, choices.shops) as unknown as Record<string, unknown> } },
    });
  } catch (error) {
    console.error("AI expense suggestions failed:", error);
    if (error instanceof Anthropic.AuthenticationError) return { error: "The Claude API key was refused." };
    if (error instanceof Anthropic.RateLimitError) return { error: "The Claude API is busy or the spending limit was reached. Try again later." };
    if (error instanceof Anthropic.APIError) return { error: `The Claude API returned an error (${error.status ?? "no connection"}).` };
    return { error: "The AI couldn't be reached." };
  }
  const used = (response.usage.input_tokens ?? 0) + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
  await recordAiUsage(ctx.organization.id, "expense-review", settings.model, used, response.usage.output_tokens, ctx.user.id);
  if (response.stop_reason === "refusal") return { error: "The AI declined to suggest categories for these lines." };
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const guesses = readAiReply(text, todo, choices.accounts, choices.shops);
  const now = new Date();
  await db.$transaction(async (tx) => {
    for (const line of todo) {
      const g = guesses.get(line.id);
      // Marked as asked even without an answer, so the same line isn't paid for again.
      await tx.importedLine.updateMany({
        where: { id: line.id, entityId, status: "PENDING" },
        data: { aiAt: now, aiAccountId: g?.accountId ?? null, aiLocationId: g?.locationId ?? null, aiVendor: g?.vendor ?? null, aiMemo: g?.memo ?? null, aiConfidence: g?.confidence ?? null },
      });
    }
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "ImportedLine", objectId: entityId, after: { aiSuggested: guesses.size, asked: todo.length, model: settings.model } });
  });
  const input = (response.usage.input_tokens ?? 0) + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
  return { asked: todo.length, suggested: guesses.size, cost: aiCost(settings.model, input, response.usage.output_tokens) };
}
