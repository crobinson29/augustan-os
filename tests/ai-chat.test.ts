import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, test } from "vitest";
import {
  aiCost,
  aiHistory,
  aiSettings,
  aiSystemPrompt,
  aiToolDefinitions,
  cleanToolInput,
  runAiChat,
  toolResultText,
  type AiChatDeps,
} from "@/modules/finance/ai-chat";
import type { ToolInfo, ToolResult } from "@/modules/finance/tools";

// A small stand-in for the real tool list (the real one needs the database).
const tools: ToolInfo[] = [
  {
    name: "cost_ratios",
    title: "Cost ratios",
    description: "Food, labor and prime cost as a share of sales.",
    examples: ["labor at Lakeside in July"],
    params: [
      { name: "period", label: "Period", placeholder: "" },
      { name: "shop", label: "Shop", placeholder: "" },
    ],
  },
  { name: "cash_runway", title: "Cash runway", description: "How long the cash lasts.", examples: ["runway"], params: [] },
];

const result = (answer: string): ToolResult => ({ title: "Cost ratios", answer, figures: [{ label: "Labor", value: "31.5%", href: "/x" }], method: "m", sources: [] });

function message(stop: Anthropic.StopReason, content: unknown[], tokens = { input_tokens: 1000, output_tokens: 100 }): Anthropic.Message {
  return { id: "msg", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: stop, content, usage: tokens } as unknown as Anthropic.Message;
}

/** A fake Claude that gives the prepared replies in order, and remembers each request. */
function fakeClaude(replies: Anthropic.Message[]) {
  const requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  const ran: { name: string; input: unknown }[] = [];
  const deps: AiChatDeps = {
    create: async (params) => {
      requests.push(structuredClone(params));
      const next = replies.shift();
      if (!next) throw new Error("no more replies");
      return next;
    },
    runTool: async (name, input) => {
      ran.push({ name, input });
      return input.shop === "Nowhere" ? { error: 'There\'s no shop called "Nowhere".' } : result(`${input.shop ?? "All shops"} labor 31.5%`);
    },
    describe: (name, input) => `${name} · ${input.shop ?? "All shops"} · ${input.period ?? "last month"}`,
  };
  return { deps, requests, ran };
}

const request = { model: "claude-haiku-5-5", system: "sys", tools, history: [], question: "Labor at Lakeside in July?", today: "2026-12-18" };

describe("aiSettings", () => {
  test("off without an API key", () => {
    expect(aiSettings({}, "demo-creamery")).toEqual({ on: false, why: "no_key" });
    expect(aiSettings({ ANTHROPIC_API_KEY: "  " }, "demo-creamery")).toEqual({ on: false, why: "no_key" });
  });
  test("on for the demo company, with Haiku by default", () => {
    expect(aiSettings({ ANTHROPIC_API_KEY: "k" }, "demo-creamery")).toEqual({ on: true, model: "claude-haiku-5-5" });
    expect(aiSettings({ ANTHROPIC_API_KEY: "k", AUGUSTAN_AI_MODEL: "claude-opus-5-5" }, "demo-creamery")).toEqual({ on: true, model: "claude-opus-5-5" });
  });
  test("other companies only when listed in AI_ALLOWED_ORGS", () => {
    expect(aiSettings({ ANTHROPIC_API_KEY: "k" }, "real-shop")).toEqual({ on: false, why: "not_allowed" });
    expect(aiSettings({ ANTHROPIC_API_KEY: "k", AI_ALLOWED_ORGS: "other, real-shop" }, "real-shop").on).toBe(true);
  });
});

describe("aiCost", () => {
  test("Haiku: $0.10 in and $0.50 out per million tokens, rounded up to $0.0001", () => {
    expect(aiCost("claude-haiku-5-5", 1_000_000, 0)).toBe("$0.1000");
    expect(aiCost("claude-haiku-5-5", 4000, 500)).toBe("$0.0007"); // 0.0004 + 0.00025
    expect(aiCost("claude-haiku-5-5", 1, 0)).toBe("$0.0001");
    expect(aiCost("claude-haiku-5-5", 0, 0)).toBe("$0.0000");
  });
  test("Opus is $4 / $20; unknown models give null", () => {
    expect(aiCost("claude-opus-5-5", 4000, 500)).toBe("$0.0260");
    expect(aiCost("some-other-model", 10, 10)).toBeNull();
  });
});

describe("what Claude is told", () => {
  test("each tool becomes a definition with only its own inputs", () => {
    const defs = aiToolDefinitions(tools);
    expect(defs.map((d) => d.name)).toEqual(["cost_ratios", "cash_runway"]);
    expect(Object.keys(defs[0].input_schema.properties ?? {})).toEqual(["period", "shop"]);
    expect(defs[0].description).toContain('"labor at Lakeside in July"');
    expect(defs[1].input_schema.properties).toEqual({});
  });
  test("the system prompt names the shops and the rules", () => {
    const s = aiSystemPrompt("Demo Creamery Group", [{ id: "1", name: "Lakeside", code: "S4" }]);
    expect(s).toContain("Lakeside (S4)");
    expect(s).toContain("must come from a tool result");
    expect(s).toContain("can only read");
  });
  test("history alternates question and answer, with what was understood", () => {
    expect(aiHistory([{ question: "Labor in July", answer: "31.5%", understood: "Cost ratios · July 2026" }])).toEqual([
      { role: "user", content: "Labor in July" },
      { role: "assistant", content: "[Cost ratios · July 2026] 31.5%" },
    ]);
  });
  test("tool inputs keep only known text fields", () => {
    expect(cleanToolInput(tools[0], { period: " July 2026 ", shop: 4, extra: "x", entity: "all" })).toEqual({ period: "July 2026", shop: "4" });
    expect(cleanToolInput(tools[0], "nonsense")).toEqual({});
    expect(cleanToolInput(tools[1], { period: "July" })).toEqual({});
  });
  test("tool results go back as text without links", () => {
    const text = toolResultText(result("Labor was 31.5%."));
    expect(JSON.parse(text)).toMatchObject({ answer: "Labor was 31.5%.", figures: ["Labor: 31.5%"] });
    expect(text).not.toContain("/x");
    expect(JSON.parse(toolResultText({ error: "bad period" }))).toEqual({ error: "bad period" });
  });
});

describe("runAiChat", () => {
  test("runs the tool Claude asks for, sends the result back, and returns the answer", async () => {
    const { deps, requests, ran } = fakeClaude([
      message("tool_use", [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "tool_use", id: "t1", name: "cost_ratios", input: { period: "July 2026", shop: "Lakeside" } },
      ]),
      message("end_turn", [{ type: "text", text: "Lakeside spent 31.5% of sales on labor in July 2026." }], { input_tokens: 1200, output_tokens: 40 }),
    ]);
    const reply = await runAiChat(deps, request);
    expect(reply).toEqual({
      answer: "Lakeside spent 31.5% of sales on labor in July 2026.",
      calls: [{ tool: "cost_ratios", input: { period: "July 2026", shop: "Lakeside" }, understood: "cost_ratios · Lakeside · July 2026", ok: true }],
      usage: { inputTokens: 2200, outputTokens: 140 },
    });
    expect(ran).toEqual([{ name: "cost_ratios", input: { period: "July 2026", shop: "Lakeside" } }]);
    // The second request repeats Claude's whole reply (thinking included) and adds the result.
    const second = requests[1].messages;
    expect(second).toHaveLength(3);
    expect((second[1].content as unknown[])[0]).toMatchObject({ type: "thinking", signature: "sig" });
    expect((second[2].content as Anthropic.ToolResultBlockParam[])[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1", is_error: false });
    // Cheap settings: low effort, and the unchanged start of each request is cached.
    expect(requests[0]).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" }, cache_control: { type: "ephemeral" } });
    expect(requests[0].messages.at(-1)).toEqual({ role: "user", content: "(Today is 2026-12-18.)\n\nLabor at Lakeside in July?" });
  });

  test("several tools in one turn (comparing shops), and a failed one is marked", async () => {
    const { deps, requests } = fakeClaude([
      message("tool_use", [
        { type: "tool_use", id: "a", name: "cost_ratios", input: { shop: "Lakeside" } },
        { type: "tool_use", id: "b", name: "cost_ratios", input: { shop: "Nowhere" } },
      ]),
      message("end_turn", [{ type: "text", text: "Lakeside: 31.5%. I couldn't find Nowhere." }]),
    ]);
    const reply = await runAiChat(deps, request);
    expect("answer" in reply && reply.calls.map((c) => c.ok)).toEqual([true, false]);
    const results = requests[1].messages[2].content as Anthropic.ToolResultBlockParam[];
    expect(results.map((r) => r.is_error)).toEqual([false, true]);
  });

  test("a tool that doesn't exist is reported back to Claude, not run", async () => {
    const { deps, ran, requests } = fakeClaude([
      message("tool_use", [{ type: "tool_use", id: "x", name: "delete_everything", input: {} }]),
      message("end_turn", [{ type: "text", text: "I can only read the books." }]),
    ]);
    const reply = await runAiChat(deps, request);
    expect(ran).toEqual([]);
    expect(reply).toMatchObject({ answer: "I can only read the books.", calls: [] });
    expect((requests[1].messages[2].content as Anthropic.ToolResultBlockParam[])[0]).toMatchObject({ is_error: true });
  });

  test("a refusal, an empty answer or too many rounds give an error, with the tokens used", async () => {
    const refused = await runAiChat(fakeClaude([message("refusal", [])]).deps, request);
    expect(refused).toMatchObject({ error: "The AI declined to answer this question.", usage: { inputTokens: 1000, outputTokens: 100 } });

    const empty = await runAiChat(fakeClaude([message("end_turn", [{ type: "thinking", thinking: "", signature: "s" }])]).deps, request);
    expect(empty).toMatchObject({ error: "The AI didn't give an answer." });

    const loop = () => message("tool_use", [{ type: "tool_use", id: "r", name: "cash_runway", input: {} }]);
    const tooMany = await runAiChat(fakeClaude([loop(), loop()]).deps, { ...request, maxRounds: 2 });
    expect(tooMany).toMatchObject({ error: "The AI needed too many steps for this question.", usage: { inputTokens: 2000 } });
    expect("error" in tooMany && tooMany.calls).toHaveLength(2);
  });

  test("history comes before the new question", async () => {
    const { deps, requests } = fakeClaude([message("end_turn", [{ type: "text", text: "ok" }])]);
    await runAiChat(deps, { ...request, history: aiHistory([{ question: "q1", answer: "a1" }]) });
    expect(requests[0].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });
});
