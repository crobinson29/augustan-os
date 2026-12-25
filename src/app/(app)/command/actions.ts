"use server";

import { redirect } from "next/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { askAi } from "@/modules/finance/ai-assistant";
import { aiFor, recordAiUsage } from "@/modules/finance/ai-usage-data";
import { interpretCommand } from "@/modules/finance/command";
import { loadScope } from "@/modules/finance/report-data";
import { isToolName, runTool, type ToolInput } from "@/modules/finance/tools";
import { divisionCards } from "@/modules/billing/billing-data";
import { isDefinitionQuestion, isFinanceTopic, matchBasic, OFF_TOPIC } from "@/modules/os/finance-basics";

/** How many earlier questions and answers the AI sees, for follow-ups. */
const AI_HISTORY = 6;

/**
 * Answers a question in Ask Augustan and keeps it in the person's history. Anyone in the
 * organization can ask (viewers too): questions only read the books, and each person's
 * history is their own.
 *
 * "Ask" uses the free rules (command mode). When AI mode is on, "Ask AI" uses Claude,
 * and so does "Ask" when the rules can't place a question. If the AI fails, the free
 * answer is given instead.
 */
export async function ask(form: FormData): Promise<void> {
  const { user, organization } = await requireMember();
  const question = String(form.get("q") ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  // The OS home chat posts here too and comes back to itself.
  const back = form.get("from") === "os" ? "/os" : "/command";
  if (!question) redirect(back);
  // Questions about the books need the Finance division open (asked from the OS home, it may not be).
  const financeOpen = (await divisionCards(organization.id)).cards.find((c) => c.slug === "finance")?.access.state === "open";

  const mine = { userId: user.id, organizationId: organization.id };
  const today = new Date();
  const [scope, last] = await Promise.all([
    loadScope(organization.id, "all"),
    db.chatMessage.findFirst({ where: { ...mine, conversationId: null, tool: { not: null } }, orderBy: { createdAt: "desc" } }),
  ]);
  const shops = scope?.locations ?? [];
  const previous = last?.tool && isToolName(last.tool) ? { tool: last.tool, input: (last.input ?? {}) as ToolInput } : undefined;
  const command = interpretCommand(question, shops, today, previous);
  // General finance terms get a built-in explanation (free): always for "what is prime cost?"-style
  // questions (user choice 2026-12-22), otherwise only when the rules found no question about the
  // books. Anything not about finance or the business is declined.
  const wantsDefinition = isDefinitionQuestion(question, shops.map((s) => s.name));
  const basic = "tool" in command && financeOpen && !wantsDefinition ? null : matchBasic(question);
  if (basic && form.get("mode") !== "ai") {
    await db.chatMessage.create({ data: { ...mine, question, mode: "basics", understood: basic.title, answer: basic.answer } });
    redirect(back);
  }
  if (!("tool" in command) && !isFinanceTopic(question)) {
    await db.chatMessage.create({ data: { ...mine, question, mode: "basics", answer: OFF_TOPIC } });
    redirect(back);
  }
  if (!financeOpen) {
    await db.chatMessage.create({ data: { ...mine, question, answer: "Questions about your books need Augustan Finance: open it from Divisions in the sidebar." } });
    redirect(back);
  }

  let aiProblem: string | null = null;
  const ai = await aiFor(organization);
  if (ai.on && (form.get("mode") === "ai" || !("tool" in command))) {
    const earlier = await db.chatMessage.findMany({ where: { ...mine, conversationId: null }, orderBy: { createdAt: "desc" }, take: AI_HISTORY });
    const reply = await askAi({ model: ai.model, orgName: organization.name, shops, history: earlier.reverse(), question, today });
    const lastOk = reply.calls.findLast((c) => c.ok);
    const usage = { model: ai.model, inputTokens: reply.usage.inputTokens, outputTokens: reply.usage.outputTokens };
    await recordAiUsage(organization.id, "chat", ai.model, usage.inputTokens, usage.outputTokens, user.id);
    if (!("error" in reply)) {
      await db.chatMessage.create({
        data: {
          ...mine,
          question,
          mode: "ai",
          answer: reply.answer,
          // The last tool it used, so a free follow-up ("and in August?") can build on it.
          tool: lastOk?.tool ?? null,
          input: lastOk ? (lastOk.input as Prisma.InputJsonObject) : undefined,
          toolCalls: reply.calls as unknown as Prisma.InputJsonArray,
          ...usage,
        },
      });
      redirect(back);
    }
    aiProblem = reply.error;
    if (usage.inputTokens > 0) console.warn(`AI mode spent ${usage.inputTokens} input / ${usage.outputTokens} output tokens without an answer.`);
  }

  const note = aiProblem ? `AI mode didn't answer (${aiProblem}) This answer comes from the free rules. ` : "";
  if ("tool" in command) {
    const result = await runTool(command.tool, command.input);
    await db.chatMessage.create({
      data: {
        ...mine,
        question,
        tool: command.tool,
        input: command.input as Prisma.InputJsonObject,
        understood: command.understood,
        answer: note + ("error" in result ? result.error : result.answer),
      },
    });
  } else {
    await db.chatMessage.create({ data: { ...mine, question, answer: note + command.help } });
  }
  redirect(back);
}

/** Deletes the signed-in person's current chat in this organization (nobody else's). */
export async function clearHistory(form?: FormData): Promise<void> {
  const { user, organization } = await requireMember();
  // The current chat only: previous conversations are deleted one by one from the OS home.
  await db.chatMessage.deleteMany({ where: { userId: user.id, organizationId: organization.id, conversationId: null } });
  redirect(form?.get("from") === "os" ? "/os" : "/command");
}
