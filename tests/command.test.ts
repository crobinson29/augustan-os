import { describe, expect, test } from "vitest";
import { describeToolCall, exampleQuestions, interpretCommand } from "@/modules/finance/command";

const today = new Date(Date.UTC(2026, 11, 18)); // Dec 18, 2026
const shops = [
  { id: "1", name: "Downtown", code: "S1" },
  { id: "2", name: "Riverside", code: "S2" },
  { id: "3", name: "Mall", code: "S3" },
  { id: "4", name: "Lakeside", code: "S4" },
];
const ask = (q: string) => interpretCommand(q, shops, today);

describe("Module 9: questions about the rest of the business", () => {
  test("each new tool is picked by its own words", () => {
    expect(ask("How did we do yesterday?")).toEqual({ tool: "daily_sales", input: { period: "2026-12-17" }, understood: "Daily sales · December 17, 2026" });
    expect(ask("What bills are due?")).toEqual({ tool: "bills_due", input: {}, understood: "Bills to pay" });
    expect(ask("Will we run out of cash?")).toMatchObject({ tool: "cash_forecast", input: {} });
    expect(ask("cash over the next 3 months")).toMatchObject({ tool: "cash_forecast" });
    expect(ask("Is next week's schedule over the labor target?")).toEqual({ tool: "scheduled_labor", input: { period: "next week" }, understood: "Scheduled labor · next week" });
    expect(ask("how many hours are scheduled")).toMatchObject({ tool: "scheduled_labor", input: {} });
    expect(ask("Which menu items cost too much to make?")).toMatchObject({ tool: "menu_costs" });
    expect(ask("Any late deliveries?")).toMatchObject({ tool: "purchase_orders" });
    expect(ask("Is any insurance expiring?")).toMatchObject({ tool: "expiring_documents" });
    expect(ask("which licenses need renewing")).toMatchObject({ tool: "expiring_documents" });
    expect(ask("sales on 2026-11-28")).toEqual({ tool: "daily_sales", input: { period: "2026-11-28" }, understood: "Daily sales · November 28, 2026" });
    expect(ask("hours scheduled the week of 2026-12-14")).toMatchObject({ tool: "scheduled_labor", input: { period: "week of 2026-12-14" } });
    expect(ask("Who needs a 1099 this year?")).toMatchObject({ tool: "vendor_1099", input: { period: "2026-01-01 to 2026-12-18" }, understood: "1099 list · 2026" });
  });

  test("asking to log or categorize expenses opens the review queue summary (it never records anything)", () => {
    expect(ask("log my December card expenses")).toEqual({ tool: "expense_review", input: { period: "2026-12-01 to 2026-12-31" }, understood: "Expenses to review · December 2026" });
    expect(ask("what's waiting in the review queue")).toEqual({ tool: "expense_review", input: {}, understood: "Expenses to review · everything waiting" });
    expect(ask("categorize last month's bank transactions")).toMatchObject({ tool: "expense_review", input: { period: "2026-11-01 to 2026-11-30" } });
    expect(ask("any uncategorized transactions?")).toMatchObject({ tool: "expense_review" });
  });

  test("fixed asset questions go to the fixed assets tool", () => {
    expect(ask("Is depreciation up to date?")).toEqual({ tool: "fixed_assets", input: {}, understood: "Fixed assets" });
    expect(ask("what is our equipment worth")).toMatchObject({ tool: "fixed_assets" });
  });

  test("sales tax questions go to the sales tax tool", () => {
    expect(ask("When is the sales tax due?")).toEqual({ tool: "sales_tax", input: {}, understood: "Sales tax" });
    expect(ask("how much sales tax do we owe")).toMatchObject({ tool: "sales_tax" });
    expect(ask("sales last month")).toMatchObject({ tool: "profit_and_loss" });
  });

  test("loan questions go to the loans tool", () => {
    expect(ask("How much do we owe on loans?")).toEqual({ tool: "loans", input: {}, understood: "Loans" });
    expect(ask("when is the next SBA payment")).toMatchObject({ tool: "loans" });
    expect(ask("what is our total debt")).toMatchObject({ tool: "loans" });
    expect(ask("what do we owe vendors")).toMatchObject({ tool: "bills_due" });
  });

  test("the older questions still go where they did", () => {
    expect(ask("Labor at Lakeside in July")).toMatchObject({ tool: "cost_ratios" });
    expect(ask("How long will our cash last?")).toMatchObject({ tool: "cash_runway" });
    expect(ask("Forecast sales")).toMatchObject({ tool: "sales_forecast" });
    expect(ask("what if insurance goes up 5%")).toMatchObject({ tool: "what_if", input: { fixed: "+5%" } });
    expect(ask("Did we pay all the royalties in July?")).toMatchObject({ tool: "franchise_fees" });
  });

  test("tools for the whole business refuse a shop comparison", () => {
    expect(ask("compare bills for Lakeside and the Mall")).toHaveProperty("help");
  });

  test("every example question is understood", () => {
    for (const q of exampleQuestions) expect(ask(q)).toHaveProperty("tool");
  });
});

describe("picking the tool, period and shop", () => {
  test("profit questions", () => {
    expect(ask("How did we do last month?")).toEqual({
      tool: "profit_and_loss",
      input: { period: "2026-11-01 to 2026-11-30" },
      understood: "Profit & loss · All shops · November 2026",
    });
    expect(ask("sales at the Mall this year")).toMatchObject({
      tool: "profit_and_loss",
      input: { shop: "S3", period: "2026-01-01 to 2026-12-18" },
    });
  });

  test("cost ratio questions, with shop names or codes", () => {
    expect(ask("Labor at Lakeside in July")).toEqual({
      tool: "cost_ratios",
      input: { shop: "S4", period: "2026-07-01 to 2026-07-31" },
      understood: "Cost ratios · Lakeside · July 2026",
    });
    expect(ask("food cost % for s2 in Q3")).toMatchObject({ tool: "cost_ratios", input: { shop: "S2", period: "2026-07-01 to 2026-09-30" } });
    expect(ask("what's our prime cost over the last 3 months")).toMatchObject({ input: { period: "2026-09-01 to 2026-11-30" } });
  });

  test("break-even, franchise fees, cash and forecast", () => {
    expect(ask("Break-even for the Mall in January")).toMatchObject({ tool: "break_even", input: { shop: "S3", period: "2026-01-01 to 2026-01-31" } });
    expect(ask("Did we pay all the royalties in July?")).toEqual({
      tool: "franchise_fees",
      input: { period: "2026-07-01 to 2026-07-31" },
      understood: "Franchise fee check · July 2026",
    });
    expect(ask("How long will our cash last?")).toEqual({ tool: "cash_runway", input: {}, understood: "Cash runway" });
    expect(ask("forecast sales")).toEqual({ tool: "sales_forecast", input: {}, understood: "Sales forecast" });
  });

  test("no period means last month, and says so", () => {
    expect(ask("labor at Riverside")).toMatchObject({ input: { shop: "S2" }, understood: "Cost ratios · Riverside · last month (no period given)" });
  });

  test("months are only read as whole words", () => {
    // "dec" inside "decrease", "mar" inside "margin", "may" as an everyday word.
    expect(ask("what if prices decrease 5%")).toMatchObject({ input: { price: "-5%" } });
    expect(ask("margin at the mall")).not.toHaveProperty("input.period");
    expect(ask("profit in may")).toMatchObject({ input: { period: "2026-05-01 to 2026-05-31" } });
    expect(ask("which shop may be losing money")).toEqual({
      tool: "profit_and_loss",
      input: {},
      understood: "Profit & loss · All shops · last month (no period given)",
    });
  });
});

describe("what-if questions", () => {
  test("reads each change and its direction", () => {
    expect(ask("What if prices go up 5%?")).toMatchObject({ tool: "what_if", input: { price: "+5%" } });
    expect(ask("What if we had 10% fewer customers in July?")).toMatchObject({
      input: { volume: "-10%", period: "2026-07-01 to 2026-07-31" },
      understood: "What if · All shops · July 2026 · customers -10.0%",
    });
    expect(ask("what if food costs rise 8% and rent goes up 3% at Lakeside")).toMatchObject({
      input: { cost: "+8%", fixed: "+3%", shop: "S4" },
    });
    expect(ask("what if we raise prices by 5% but lose 10 percent of customers")).toMatchObject({
      input: { price: "+5%", volume: "-10%" },
    });
  });

  test("asks for a percentage when the change is missing", () => {
    expect(ask("what if prices go up")).toMatchObject({ help: expect.stringContaining("percentage") });
  });

  test("a what-if about food costs is not mistaken for a cost ratio question", () => {
    expect(ask("what if food costs rise 8%")).toMatchObject({ tool: "what_if" });
  });
});

describe("follow-up questions", () => {
  const labor = { tool: "cost_ratios" as const, input: { shop: "S4", period: "2026-07-01 to 2026-07-31" } };
  const follow = (q: string, previous: Parameters<typeof interpretCommand>[3] = labor) => interpretCommand(q, shops, today, previous);

  test("a new period keeps the tool and shop", () => {
    expect(follow("and in August?")).toEqual({
      tool: "cost_ratios",
      input: { shop: "S4", period: "2026-08-01 to 2026-08-31" },
      understood: "Follow-up: Cost ratios · Lakeside · August 2026",
    });
  });

  test("a new shop keeps the tool and period", () => {
    expect(follow("what about the Mall?")).toMatchObject({ input: { shop: "S3", period: "2026-07-01 to 2026-07-31" } });
    expect(follow("Riverside")).toMatchObject({ tool: "cost_ratios", input: { shop: "S2" } }); // just a name
  });

  test("'all shops' drops the shop", () => {
    expect(follow("and for all shops")).toEqual({
      tool: "cost_ratios",
      input: { period: "2026-07-01 to 2026-07-31" },
      understood: "Follow-up: Cost ratios · All shops · July 2026",
    });
  });

  test("a new topic keeps the period and shop when it starts like a follow-up", () => {
    expect(follow("and break-even?")).toMatchObject({ tool: "break_even", input: { shop: "S4", period: "2026-07-01 to 2026-07-31" } });
    expect(follow("how about profit")).toMatchObject({ tool: "profit_and_loss", input: { shop: "S4" } });
  });

  test("a complete new question starts fresh", () => {
    expect(follow("How did we do last month?")).toEqual({
      tool: "profit_and_loss",
      input: { period: "2026-11-01 to 2026-11-30" },
      understood: "Profit & loss · All shops · November 2026",
    });
  });

  test("what-if changes carry over to the next what-if, and can be added to", () => {
    const whatIf = { tool: "what_if" as const, input: { price: "+5%" } };
    expect(follow("and if we also had 10% fewer customers", whatIf)).toMatchObject({ tool: "what_if", input: { price: "+5%", volume: "-10%" } });
    expect(follow("what about in July", whatIf)).toMatchObject({ input: { price: "+5%", period: "2026-07-01 to 2026-07-31" } });
  });

  test("nothing to follow up, or a follow-up that makes no sense, gets help", () => {
    expect(interpretCommand("and in August?", shops, today)).toMatchObject({ help: expect.stringContaining("didn't recognise") });
    expect(follow("and in August?", { tool: "cash_runway", input: {} })).toMatchObject({ help: expect.stringContaining("latest months") });
    expect(follow("tell me a joke")).toMatchObject({ help: expect.any(String) });
  });
});

describe("questions it can't answer", () => {
  test("unrecognised questions get help instead of a guess", () => {
    expect(ask("what's the weather like")).toMatchObject({ help: expect.stringContaining("didn't recognise") });
    expect(ask("   ")).toMatchObject({ help: expect.any(String) });
  });

  test("tools that need one shop say so when two are named", () => {
    expect(ask("break-even for Lakeside and the Mall")).toMatchObject({ help: expect.stringContaining("one shop at a time") });
    expect(ask("what if prices go up 5% at Downtown and Riverside")).toMatchObject({ help: expect.stringContaining("one shop at a time") });
  });

  test("a period that isn't real is explained", () => {
    expect(ask("profit for 2026-02-30")).toMatchObject({ help: expect.stringContaining("real date") });
  });

  test("every example question is understood", () => {
    for (const q of exampleQuestions) expect(ask(q), q).toHaveProperty("tool");
  });
});

describe("describeToolCall", () => {
  test("names the tool, shop, period and changes", () => {
    expect(describeToolCall("cost_ratios", { shop: "lakeside", period: "July 2026" }, shops, today)).toBe("Cost ratios · Lakeside · July 2026");
    expect(describeToolCall("what_if", { price: "+5%" }, shops, today)).toBe("What if · All shops · last month (no period given) · prices +5.0%");
    expect(describeToolCall("cash_runway", { period: "July" }, shops, today)).toBe("Cash runway");
  });
  test("shows inputs it can't read in quotes instead of guessing", () => {
    expect(describeToolCall("profit_and_loss", { shop: "Nowhere", period: "someday" }, shops, today)).toBe('Profit & loss · "Nowhere" · "someday"');
    expect(describeToolCall("what_if", { cost: "a lot" }, shops, today)).toContain('food costs "a lot"');
  });
});

describe("budget questions", () => {
  test("budget words pick budget vs actual, even when labor or sales are named", () => {
    expect(ask("Are we over budget on labor this year?")).toEqual({
      tool: "budget_vs_actual",
      input: { period: "2026-01-01 to 2026-12-18" },
      understood: "Budget vs actual · All shops · 2026-01-01 to 2026-12-18",
    });
    expect(ask("Lakeside vs budget in July")).toMatchObject({ tool: "budget_vs_actual", input: { shop: "S4", period: "2026-07-01 to 2026-07-31" } });
    expect(ask("how are sales against plan in August")).toMatchObject({ tool: "budget_vs_actual", input: { period: "2026-08-01 to 2026-08-31" } });
    expect(ask("are we on track")).toMatchObject({ tool: "budget_vs_actual", understood: "Budget vs actual · All shops · last month (no period given)" });
    expect(ask("did the Mall hit its targets in Q3")).toMatchObject({ tool: "budget_vs_actual", input: { shop: "S3" } });
  });

  test("questions without budget words still go where they did", () => {
    expect(ask("labor at Lakeside in July")).toMatchObject({ tool: "cost_ratios" });
    expect(ask("profit in July")).toMatchObject({ tool: "profit_and_loss" });
    expect(ask("what if prices go up 5%")).toMatchObject({ tool: "what_if" });
  });

  test("follow-ups keep asking about the budget", () => {
    const first = ask("are we on budget in July");
    if (!("tool" in first)) throw new Error("not understood");
    expect(interpretCommand("and Lakeside?", shops, today, first)).toEqual({
      tool: "budget_vs_actual",
      input: { period: "2026-07-01 to 2026-07-31", shop: "S4" },
      understood: "Follow-up: Budget vs actual · Lakeside · July 2026",
    });
  });

  test("an example budget question is offered", () => {
    expect(exampleQuestions.some((q) => /budget/i.test(q))).toBe(true);
  });
});

describe("comparing shops", () => {
  test("two or more shops named means a comparison", () => {
    expect(ask("compare labor at Lakeside and Mall")).toEqual({
      tool: "compare_shops",
      input: { shops: "S4, S3" },
      understood: "Compare shops · Lakeside, Mall · last month (no period given)",
    });
    expect(ask("Lakeside vs Downtown in July")).toMatchObject({ tool: "compare_shops", input: { shops: "S4, S1", period: "2026-07-01 to 2026-07-31" } });
    expect(ask("how did S1, S2 and S3 do this year")).toMatchObject({ tool: "compare_shops", input: { shops: "S1, S2, S3" } });
    expect(ask("Lakeside and the Mall against budget in August")).toMatchObject({ tool: "compare_shops", input: { shops: "S4, S3" } });
  });

  test('"compare" without names, or with one, compares every shop', () => {
    expect(ask("compare all shops this year")).toEqual({
      tool: "compare_shops",
      input: { period: "2026-01-01 to 2026-12-18" },
      understood: "Compare shops · All shops · 2026-01-01 to 2026-12-18",
    });
    expect(ask("shop by shop profit in Q3")).toMatchObject({ tool: "compare_shops", input: { period: "2026-07-01 to 2026-09-30" } });
    expect(ask("compare Lakeside")).toMatchObject({ tool: "compare_shops", input: {} });
  });

  test("follow-ups keep the same shops, or switch to one shop", () => {
    const first = ask("compare Lakeside and the Mall in July");
    if (!("tool" in first)) throw new Error("not understood");
    expect(interpretCommand("and in August?", shops, today, first)).toEqual({
      tool: "compare_shops",
      input: { period: "2026-08-01 to 2026-08-31", shops: "S4, S3" },
      understood: "Follow-up: Compare shops · Lakeside, Mall · August 2026",
    });
    expect(interpretCommand("what about Riverside?", shops, today, first)).toEqual({
      tool: "profit_and_loss",
      input: { period: "2026-07-01 to 2026-07-31", shop: "S2" },
      understood: "Follow-up: Profit & loss · Riverside · July 2026",
    });
    expect(interpretCommand("and Downtown and Riverside?", shops, today, first)).toMatchObject({ tool: "compare_shops", input: { shops: "S1, S2" } });
    // "Compare …" is a new question, not a follow-up, even right after a comparison.
    expect(interpretCommand("compare all shops in July", shops, today, first)).toEqual({
      tool: "compare_shops",
      input: { period: "2026-07-01 to 2026-07-31" },
      understood: "Compare shops · All shops · July 2026",
    });
  });

  test("describeToolCall names the shops being compared", () => {
    expect(describeToolCall("compare_shops", { shops: "lakeside, mall", period: "July 2026" }, shops, today)).toBe("Compare shops · Lakeside, Mall · July 2026");
    expect(describeToolCall("compare_shops", {}, shops, today)).toBe("Compare shops · All shops · last month (no period given)");
    expect(describeToolCall("compare_shops", { shops: "Nowhere, Mall" }, shops, today)).toContain('"Nowhere, Mall"');
  });
});

describe("trends", () => {
  test("trend and last-year questions pick it, over the last 12 months by default", () => {
    expect(ask("What trends are worth addressing?")).toEqual({ tool: "trends", input: {}, understood: "Trends · All shops · last 12 months" });
    for (const q of ["are we doing better than last year", "sales vs last year", "is anything getting worse", "year over year", "how are costs trending"]) {
      expect(ask(q)).toMatchObject({ tool: "trends" });
    }
  });

  test("a shop and a period are kept", () => {
    expect(ask("labor trend at Lakeside this year")).toEqual({
      tool: "trends",
      input: { shop: "S4", period: "2026-01-01 to 2026-12-18" },
      understood: "Trends · Lakeside · 2026-01-01 to 2026-12-18",
    });
  });

  test("last year's own numbers are still a profit question", () => {
    expect(ask("profit last year")).toMatchObject({ tool: "profit_and_loss" });
  });
});

describe("what needs attention", () => {
  test("general worry questions pick it, over the last 12 months by default", () => {
    expect(ask("What needs attention?")).toEqual({ tool: "needs_attention", input: {}, understood: "Needs attention · last 12 months" });
    for (const q of ["any problems?", "what's wrong", "anything I should worry about", "red flags", "any issues this year"]) {
      expect(ask(q)).toMatchObject({ tool: "needs_attention" });
    }
    expect(ask("any problems this year")).toEqual({
      tool: "needs_attention",
      input: { period: "2026-01-01 to 2026-12-18" },
      understood: "Needs attention · 2026-01-01 to 2026-12-18",
    });
  });

  test("a shop name is ignored: it always looks at every shop", () => {
    expect(ask("what needs attention at Lakeside")).toEqual({ tool: "needs_attention", input: {}, understood: "Needs attention · last 12 months" });
  });

  test("something specific goes to its own tool", () => {
    expect(ask("any problems with labor at Lakeside")).toMatchObject({ tool: "cost_ratios", input: { shop: "S4" } });
    expect(ask("any issues with the royalties in July")).toMatchObject({ tool: "franchise_fees" });
  });

  test("the design's example questions are understood", () => {
    expect(ask("Which shop has high labor?")).toMatchObject({ tool: "cost_ratios" });
    expect(ask("Why did food cost jump in August?")).toMatchObject({ tool: "cost_ratios", input: { period: "2026-08-01 to 2026-08-31" } });
    expect(ask("Did we pay all the royalties?")).toMatchObject({ tool: "franchise_fees" });
    expect(ask("How long will our cash last?")).toMatchObject({ tool: "cash_runway" });
    expect(ask("What if prices go up 3%?")).toMatchObject({ tool: "what_if", input: { price: "+3%" } });
    expect(exampleQuestions[0]).toBe("What needs attention?");
  });
});

describe("payroll hours and what's connected", () => {
  test("\"pull payroll data\" asks for source data, not the payroll % of sales", () => {
    expect(ask("can you pull payroll data from Toast?")).toMatchObject({ tool: "payroll_hours", input: {}, understood: "Payroll hours check · last completed week (no week given) · all shops" });
    expect(ask("pull last week's payroll hours from the POS")).toMatchObject({ tool: "payroll_hours", input: { period: "last week" } });
    expect(ask("check the hours worked against the timecards for 2026-11-29 to 2026-12-12")).toMatchObject({ tool: "payroll_hours", input: { period: "2026-11-29 to 2026-12-12" } });
    expect(ask("who clocked in this week?")).toMatchObject({ tool: "payroll_hours", input: { period: "this week" } });
    expect(ask("reconcile weekly payroll")).toMatchObject({ tool: "payroll_hours" });
  });
  test("other payroll and labor questions keep their tools", () => {
    expect(ask("payroll % in July")).toMatchObject({ tool: "cost_ratios" });
    expect(ask("are we over budget on payroll this year?")).toMatchObject({ tool: "budget_vs_actual" });
    expect(ask("is next week's schedule over the labor target?")).toMatchObject({ tool: "scheduled_labor" });
    expect(ask("how many hours are scheduled next week")).toMatchObject({ tool: "scheduled_labor" });
  });
  test("what's connected", () => {
    expect(ask("what's connected?")).toMatchObject({ tool: "data_sources", input: {} });
    expect(ask("what data do you have?")).toMatchObject({ tool: "data_sources" });
    expect(ask("is the POS connected?")).toMatchObject({ tool: "data_sources" });
  });
});
