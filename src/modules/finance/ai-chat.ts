/**
 * AI mode for Ask Augustan: the optional, paid assistant that uses the Claude API.
 *
 * How it works: Claude gets the question and a description of our financial tools. It
 * picks which tools to run (and with which period, shop or changes); we run them, with
 * the usual access checks, and send the results back; Claude then answers in plain
 * English, using only numbers from those results. Claude never sees the database and
 * can't change anything: the tools only read.
 *
 * This file is the pure part (no database, no network), so it can be tested with a fake
 * Claude. ./ai-assistant.ts connects it to the real Claude API and the real tools.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { ShopOption } from "./tool-inputs";
import type { ToolInfo, ToolInput, ToolName, ToolParamName, ToolResult } from "./tools";

// ─── Settings ───────────────────────────────────────────────────────────────

/** The demo company: the only one whose data may go to an AI service by default. */
export const DEMO_ORG_SLUG = "demo-creamery";
export const DEFAULT_AI_MODEL = "claude-haiku-5-5";

export type AiSettings = { on: true; model: string } | { on: false; why: "no_key" | "not_allowed" | "over_cap" };

/** What an organization decided on Settings → AI: the owner's yes, and the monthly cap. */
export type AiChoice = { consented: boolean; capCents: bigint; spentNano: bigint };

/**
 * Whether AI mode is on for an organization. Off unless ANTHROPIC_API_KEY is set, and only
 * for the demo company, organizations whose owner turned it on in Settings → AI (`choice`),
 * or slugs in AI_ALLOWED_ORGS (comma separated). Off for the rest of the month once this
 * month's spending reaches the organization's cap. The model comes from AUGUSTAN_AI_MODEL
 * (default Haiku).
 */
export function aiSettings(env: Record<string, string | undefined>, orgSlug: string, choice?: AiChoice): AiSettings {
  if (!env.ANTHROPIC_API_KEY?.trim()) return { on: false, why: "no_key" };
  const allowed = (env.AI_ALLOWED_ORGS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (orgSlug !== DEMO_ORG_SLUG && !allowed.includes(orgSlug) && !choice?.consented) return { on: false, why: "not_allowed" };
  if (choice && overCap(choice.spentNano, choice.capCents)) return { on: false, why: "over_cap" };
  return { on: true, model: env.AUGUSTAN_AI_MODEL?.trim() || DEFAULT_AI_MODEL };
}

/** True once this month's spending (billionths of a dollar) reaches the cap (cents). A cap of 0 turns AI off. */
export function overCap(spentNano: bigint, capCents: bigint): boolean {
  return spentNano >= capCents * 10_000_000n;
}

/** Highest monthly cap that can be set on screen ($100), so a typo can't run up a bill. */
export const MAX_AI_CAP_CENTS = 10_000n;
export const DEFAULT_AI_CAP_CENTS = 500n;

/** Reads a cap typed in dollars ("5", "12.50"): whole cents, 0 to $100. */
export function readCap(text: string): bigint | { error: string } {
  const t = text.trim().replace(/^\$/, "");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return { error: "Type the monthly limit in dollars, e.g. 5 or 12.50." };
  const [whole, cents = ""] = t.split(".");
  const value = BigInt(whole) * 100n + BigInt(cents.padEnd(2, "0"));
  if (value > MAX_AI_CAP_CENTS) return { error: "The limit can be at most $100 a month." };
  return value;
}

/** What a call cost in billionths of a dollar, or null for a model we have no prices for. */
export function costNano(model: string, inputTokens: number, outputTokens: number): bigint | null {
  const price = prices[model];
  if (!price) return null;
  return BigInt(Math.max(0, inputTokens)) * price.input + BigInt(Math.max(0, outputTokens)) * price.output;
}

/** Billionths of a dollar as "$1.2345" (rounded up to $0.0001). */
export function formatNano(nano: bigint): string {
  const t = (nano + 99_999n) / 100_000n;
  const s = t.toString().padStart(5, "0");
  return `$${s.slice(0, -4)}.${s.slice(-4)}`;
}

/** Prices per token in billionths of a dollar (nano-dollars), from the Claude API price list. */
const prices: Record<string, { input: bigint; output: bigint }> = {
  "claude-haiku-5-5": { input: 100n, output: 500n }, // $0.10 / $0.50 per million tokens
  "claude-sonnet-5-5": { input: 2_000n, output: 10_000n }, // $2 / $10
  "claude-opus-5-5": { input: 4_000n, output: 20_000n }, // $4 / $20
};

/**
 * Roughly what one answer cost, e.g. "$0.0008", or null for a model we don't have prices
 * for. Ignores the prompt-cache discount, so the real cost is the same or lower.
 */
export function aiCost(model: string, inputTokens: number, outputTokens: number): string | null {
  const price = prices[model];
  if (!price) return null;
  const nano = BigInt(inputTokens) * price.input + BigInt(outputTokens) * price.output;
  const tenThousandths = (nano + 99_999n) / 100_000n; // round up to $0.0001
  if (tenThousandths === 0n) return "$0.0000";
  const s = tenThousandths.toString().padStart(5, "0");
  return `$${s.slice(0, -4)}.${s.slice(-4)}`;
}

// ─── What Claude is told ────────────────────────────────────────────────────

const paramHelp: Record<ToolParamName, string> = {
  period:
    'The time period in plain words, e.g. "last month", "July 2026", "Q3 2026", "last 3 months", "this year" or "2026-07-01 to 2026-07-31". Leave out for last month. For scheduled_labor: "this week", "next week", "last week" or a date in the week. For daily_sales: one day, e.g. "yesterday" or "2026-11-28". For vendor_1099: a year, e.g. "2025".',
  shop: 'One shop by name or code, e.g. "Lakeside" or "S4". Leave out for all shops together.',
  shops: 'Two or more shops to compare, by name or code, separated by commas, e.g. "Lakeside, Mall". Leave out to compare every shop.',
  price: 'Change in prices as a percentage, e.g. "+5%".',
  volume: 'Change in the number of customers (sales volume) as a percentage, e.g. "-10%".',
  cost: 'Change in food and packaging costs as a percentage, e.g. "+8%".',
  fixed: 'Change in fixed costs (rent, salaries, insurance…) as a percentage, e.g. "+3%".',
};

/** Our tools, described the way the Claude API expects them. */
export function aiToolDefinitions(tools: readonly ToolInfo[]): Anthropic.Tool[] {
  return tools.map((t) => ({
    name: t.name,
    description: `${t.title}: ${t.description} Call this when the question is about this, for example: ${t.examples.map((e) => `"${e}"`).join(", ")}.`,
    input_schema: {
      type: "object",
      properties: Object.fromEntries(t.params.map((p) => [p.name, { type: "string", description: paramHelp[p.name] }])),
      required: [],
    },
  }));
}

export function aiSystemPrompt(orgName: string, shops: readonly ShopOption[]): string {
  const shopList = shops.length ? shops.map((s) => (s.code ? `${s.name} (${s.code})` : s.name)).join(", ") : "none set up";
  return [
    `You are Augustan, the financial assistant in Augustan OS for ${orgName}. Its shops: ${shopList}.`,
    "Answer questions about this business's books by calling the tools. Rules:",
    "- Every number in your answer must come from a tool result in this conversation. Don't estimate, guess or work out new figures yourself.",
    "- Call as many tools as you need. To compare shops, use compare_shops. For \"what needs attention\" or problems in general, use needs_attention. For trends, or how things compare with last year, use trends.",
    "- Say which period and shop each number is for.",
    "- Work out what the person wants done, not just which report matches a word: \"pull payroll data from the POS\", time entries, hours worked or reconciling payroll means fetch and check the source data with payroll_hours (not the payroll % of sales). If a week or pay period is needed and none is given, let the tool use the last completed week and say that assumption.",
    "- Take several steps when a task needs them: call data_sources when you aren't sure what's connected or how fresh it is, then the tools that answer, then explain.",
    "- Data reliability: read each tool result's status and dataUsed before giving a figure. If a result is incomplete or unavailable, say so first and name what's missing (the source, the dates, the shops, any error). Never treat missing, stale, unreadable or incomplete data as zero, and never present a partial total as the full figure.",
    "- When data isn't available, explain why in a sentence, give the next step (the tool result's nextStep when there is one), and ask one specific question only when you can't go on without it. Never answer with just an empty table.",
    "- POS time entries help prepare payroll; they aren't the finished payroll records. Say so when it matters.",
    "- You can only read. You can't record, change or delete anything; if asked to, say a person has to do that in the app.",
    "- If no tool fits, say briefly what you can answer instead (profit, cost ratios, break-even, what-ifs, cash runway, sales forecast, franchise fees, budget vs actual, comparing shops, what needs attention, trends, daily sales, bills to pay, the 13-week cash forecast, the labor schedule, menu food cost, purchase orders, expiring documents, the 1099 list, loans, sales tax, fixed assets, expenses to review, the payroll hours check against POS time entries, and what's connected).",
    "- You may also explain general finance and accounting ideas (terms, ratios, how statements work) briefly without tools; say it's general information, not advice for their situation.",
    "- Politely decline anything that isn't about finance or this business.",
    "- Write for a small business owner: plain English, one to four sentences, no tables or headings.",
  ].join("\n");
}

export type HistoryItem = { question: string; answer: string; understood?: string | null };

/** Earlier questions and answers, oldest first, so follow-ups like "and in August?" work. */
export function aiHistory(items: readonly HistoryItem[]): Anthropic.MessageParam[] {
  return items.flatMap((m): Anthropic.MessageParam[] => [
    { role: "user", content: m.question },
    { role: "assistant", content: m.understood ? `[${m.understood}] ${m.answer}` : m.answer },
  ]);
}

/** Keeps only the inputs a tool takes, as text: Claude's input is never trusted as-is. */
export function cleanToolInput(tool: ToolInfo, raw: unknown): ToolInput {
  const input: ToolInput = {};
  if (!raw || typeof raw !== "object") return input;
  for (const p of tool.params) {
    const value = (raw as Record<string, unknown>)[p.name];
    if (typeof value === "string" && value.trim()) input[p.name] = value.trim().slice(0, 100);
    else if (typeof value === "number" && Number.isFinite(value)) input[p.name] = String(value);
  }
  return input;
}

/** What Claude gets back from a tool: the answer and figures, without links or styling. */
export function toolResultText(result: ToolResult | { error: string }): string {
  if ("error" in result) return JSON.stringify({ error: result.error });
  return JSON.stringify({
    title: result.title,
    answer: result.answer,
    figures: result.figures.map((f) => `${f.label}: ${f.value}`),
    method: result.method,
    notes: result.notes ?? [],
    ...(result.status && result.status !== "complete" ? { status: result.status } : {}),
    ...(result.dataUsed ? { dataUsed: result.dataUsed.map((d) => `${d.name} [${d.status}]: ${d.detail}`) } : {}),
    ...(result.nextStep ? { nextStep: result.nextStep } : {}),
    ...(result.question ? { question: result.question } : {}),
    ...(result.table
      ? { table: result.table.rows.map((r) => `${r.label}: ${r.cells.map((c, i) => `${result.table!.columns[i]} ${c.value}`).join(", ")}`) }
      : {}),
  });
}

// ─── The conversation loop ──────────────────────────────────────────────────

export type AiToolCall = { tool: ToolName; input: ToolInput; understood: string; ok: boolean };
export type AiUsage = { inputTokens: number; outputTokens: number };
export type AiAnswer = { answer: string; calls: AiToolCall[]; usage: AiUsage };
export type AiFailure = { error: string; calls: AiToolCall[]; usage: AiUsage };

export type AiChatDeps = {
  /** Sends one request to Claude (in the app: client.messages.create). */
  create: (params: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>;
  /** Runs one of our tools (in the app: runTool, which checks access first). */
  runTool: (name: ToolName, input: ToolInput) => Promise<ToolResult | { error: string }>;
  /** Describes a call in a few words, e.g. "Cost ratios · Lakeside · July 2026". */
  describe: (name: ToolName, input: ToolInput) => string;
};

export type AiChatRequest = {
  model: string;
  system: string;
  tools: readonly ToolInfo[];
  history: Anthropic.MessageParam[];
  question: string;
  today: string;
  /** Most rounds of tool calls before giving up (each round is one request to Claude). */
  maxRounds?: number;
};

/**
 * Asks Claude a question and runs the tools it asks for, until it answers. Returns the
 * answer, every tool call it made (so the answer can show what it was based on) and the
 * tokens used.
 */
export async function runAiChat(deps: AiChatDeps, req: AiChatRequest): Promise<AiAnswer | AiFailure> {
  const calls: AiToolCall[] = [];
  const usage: AiUsage = { inputTokens: 0, outputTokens: 0 };
  const definitions = aiToolDefinitions(req.tools);
  const messages: Anthropic.MessageParam[] = [...req.history, { role: "user", content: `(Today is ${req.today}.)\n\n${req.question}` }];

  for (let round = 0; round < (req.maxRounds ?? 5); round++) {
    const response = await deps.create({
      model: req.model,
      max_tokens: 4000, // room for the model's short thinking plus the answer
      system: req.system,
      tools: definitions,
      messages,
      output_config: { effort: "low" }, // simple questions: think briefly, cost less
      cache_control: { type: "ephemeral" }, // reuse the unchanged start of the request
    });
    usage.inputTokens += (response.usage.input_tokens ?? 0) + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
    usage.outputTokens += response.usage.output_tokens;

    if (response.stop_reason === "refusal") {
      return { error: "The AI declined to answer this question.", calls, usage };
    }

    if (response.stop_reason === "tool_use") {
      messages.push({ role: "assistant", content: response.content }); // keep every block, unchanged
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const tool = req.tools.find((t) => t.name === block.name);
        if (!tool) {
          results.push({ type: "tool_result", tool_use_id: block.id, content: `There's no tool called "${block.name}".`, is_error: true });
          continue;
        }
        const input = cleanToolInput(tool, block.input);
        const result = await deps.runTool(tool.name, input);
        const ok = !("error" in result);
        calls.push({ tool: tool.name, input, understood: deps.describe(tool.name, input), ok });
        results.push({ type: "tool_result", tool_use_id: block.id, content: toolResultText(result), is_error: !ok });
      }
      messages.push({ role: "user", content: results });
      continue;
    }

    const answer = response.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("\n")
      .trim();
    if (!answer) return { error: "The AI didn't give an answer.", calls, usage };
    return { answer, calls, usage };
  }
  return { error: "The AI needed too many steps for this question.", calls, usage };
}

/** Why AI mode is off, in plain words. */
export function aiOffReason(why: "no_key" | "not_allowed" | "over_cap"): string {
  if (why === "no_key") return "AI mode is off: no Claude API key is set on the server.";
  if (why === "over_cap") return "AI mode is paused until next month: this month's AI spending reached the limit set in Settings → AI.";
  return "AI mode is off for this organization: an owner can turn it on in Settings → AI.";
}

export type UsageRow = { feature: string; costNano: bigint; inputTokens: number; outputTokens: number; createdAt: Date };

/** AI spending per month (newest first, `months` months up to `now`'s) and per feature this month. */
export function usageSummary(rows: readonly UsageRow[], now: Date, months = 6) {
  const key = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const list: { month: string; costNano: bigint; calls: number }[] = [];
  for (let i = 0; i < months; i++) list.push({ month: key(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))), costNano: 0n, calls: 0 });
  const thisMonth = key(now);
  const features = new Map<string, { costNano: bigint; calls: number }>();
  for (const r of rows) {
    const m = list.find((x) => x.month === key(r.createdAt));
    if (!m) continue;
    m.costNano += r.costNano;
    m.calls++;
    if (m.month === thisMonth) {
      const f = features.get(r.feature) ?? { costNano: 0n, calls: 0 };
      f.costNano += r.costNano;
      f.calls++;
      features.set(r.feature, f);
    }
  }
  return { months: list, features: [...features.entries()].map(([feature, v]) => ({ feature, ...v })).sort((a, b) => (b.costNano > a.costNano ? 1 : b.costNano < a.costNano ? -1 : 0)), spentNano: list[0].costNano };
}
