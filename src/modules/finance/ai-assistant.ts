/**
 * Connects AI mode (./ai-chat.ts) to the real Claude API and our real tools.
 * Only used when aiSettings() says AI mode is on: ANTHROPIC_API_KEY is set and the
 * organization is allowed to send its data to an AI service.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { describeToolCall } from "./command";
import { aiHistory, aiSystemPrompt, runAiChat, type AiAnswer, type AiFailure, type HistoryItem } from "./ai-chat";
import type { ShopOption } from "./tool-inputs";
import { runTool, toolList } from "./tools";

let client: Anthropic | undefined;

/** One shared client; it reads ANTHROPIC_API_KEY from the environment (.env). */
function claude(): Anthropic {
  client ??= new Anthropic({ maxRetries: 2, timeout: 60_000 });
  return client;
}

export async function askAi(args: {
  model: string;
  orgName: string;
  shops: readonly ShopOption[];
  history: readonly HistoryItem[];
  question: string;
  today: Date;
}): Promise<AiAnswer | AiFailure> {
  const noUsage = { calls: [], usage: { inputTokens: 0, outputTokens: 0 } };
  try {
    return await runAiChat(
      {
        create: (params) => claude().messages.create(params),
        runTool: (name, input) => runTool(name, input),
        describe: (name, input) => describeToolCall(name, input, args.shops, args.today),
      },
      {
        model: args.model,
        system: aiSystemPrompt(args.orgName, args.shops),
        tools: toolList,
        history: aiHistory(args.history),
        question: args.question,
        today: args.today.toISOString().slice(0, 10),
      },
    );
  } catch (error) {
    // Plain-English reasons; the details go to the server log only.
    console.error("AI mode request failed:", error);
    if (error instanceof Anthropic.AuthenticationError) return { error: "The Claude API key was refused. Check ANTHROPIC_API_KEY in .env.", ...noUsage };
    if (error instanceof Anthropic.RateLimitError) return { error: "The Claude API is busy or the spending limit was reached. Try again later.", ...noUsage };
    if (error instanceof Anthropic.APIError) return { error: `The Claude API returned an error (${error.status ?? "no connection"}).`, ...noUsage };
    return { error: "The AI couldn't be reached.", ...noUsage };
  }
}
