"use server";

import { redirect } from "next/navigation";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { requireMember } from "@/lib/session";
import { interpretCommand } from "@/modules/finance/command";
import { loadScope } from "@/modules/finance/report-data";
import { isToolName, runTool, type ToolInput } from "@/modules/finance/tools";

/**
 * Answers a question in Ask ATLAS and keeps it in the person's history. Anyone in the
 * organization can ask (viewers too): questions only read the books, and each person's
 * history is their own.
 */
export async function ask(form: FormData): Promise<void> {
  const { user, organization } = await requireMember();
  const question = String(form.get("q") ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!question) redirect("/command");

  const mine = { userId: user.id, organizationId: organization.id };
  const [scope, last] = await Promise.all([
    loadScope(organization.id, "all"),
    db.chatMessage.findFirst({ where: { ...mine, tool: { not: null } }, orderBy: { createdAt: "desc" } }),
  ]);
  const previous = last?.tool && isToolName(last.tool) ? { tool: last.tool, input: (last.input ?? {}) as ToolInput } : undefined;
  const command = interpretCommand(question, scope?.locations ?? [], new Date(), previous);

  if ("tool" in command) {
    const result = await runTool(command.tool, command.input);
    await db.chatMessage.create({
      data: {
        ...mine,
        question,
        tool: command.tool,
        input: command.input as Prisma.InputJsonObject,
        understood: command.understood,
        answer: "error" in result ? result.error : result.answer,
      },
    });
  } else {
    await db.chatMessage.create({ data: { ...mine, question, answer: command.help } });
  }
  redirect("/command");
}

/** Deletes the signed-in person's Ask ATLAS history in this organization (nobody else's). */
export async function clearHistory(): Promise<void> {
  const { user, organization } = await requireMember();
  await db.chatMessage.deleteMany({ where: { userId: user.id, organizationId: organization.id } });
  redirect("/command");
}
