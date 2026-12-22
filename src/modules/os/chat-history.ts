import "server-only";
import { db } from "@/lib/db";
import { conversationTitle } from "./finance-basics";

/**
 * Moves a person's current chat (messages with no conversation) into a previous conversation, one
 * per organization. Called when they sign out, and again when they sign in (sessions also end
 * without the button, e.g. when a deploy signs everyone out). Nothing is deleted.
 */
export async function archiveCurrentChats(userId: string): Promise<void> {
  const current = await db.chatMessage.findMany({
    where: { userId, conversationId: null },
    select: { id: true, organizationId: true, question: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (current.length === 0) return;
  const byOrg = new Map<string, typeof current>();
  for (const m of current) byOrg.set(m.organizationId, [...(byOrg.get(m.organizationId) ?? []), m]);
  await db.$transaction(async (tx) => {
    for (const [organizationId, messages] of byOrg) {
      const conversation = await tx.chatConversation.create({
        data: { userId, organizationId, title: conversationTitle(messages[0].question), startedAt: messages[0].createdAt, endedAt: messages.at(-1)!.createdAt },
      });
      // Only the messages read above, so a question asked meanwhile in another tab stays current.
      await tx.chatMessage.updateMany({ where: { id: { in: messages.map((m) => m.id) }, conversationId: null }, data: { conversationId: conversation.id } });
    }
  });
}

/** The person's previous conversations in an organization, newest first. */
export async function previousConversations(userId: string, organizationId: string, take = 20) {
  return db.chatConversation.findMany({ where: { userId, organizationId }, orderBy: { endedAt: "desc" }, take, select: { id: true, title: true, endedAt: true } });
}
