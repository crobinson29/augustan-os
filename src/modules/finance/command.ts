/**
 * Command mode for the chat: reads a typed question such as "labor at Lakeside in July"
 * and works out which financial tool to run, for which period and shop. Simple rules,
 * no AI service, so it costs nothing and always behaves the same way.
 *
 * It never guesses silently: the result says what was understood ("Cost ratios ·
 * Lakeside · July 2026"), and a question it can't place gets example questions back.
 *
 * Pure functions (no database), tested in tests/command.test.ts.
 */
import { formatBps } from "./calculators";
import { isInputError, parsePeriod, parseShop, parseShops, type ShopOption } from "./tool-inputs";
import type { ToolInput, ToolName } from "./tools";

export type Command = {
  tool: ToolName;
  input: ToolInput;
  /** What was understood, to show next to the answer, e.g. "Cost ratios · Lakeside · July 2026". */
  understood: string;
};
export type NotUnderstood = { help: string };

const toolTitles: Record<ToolName, string> = {
  profit_and_loss: "Profit & loss",
  cost_ratios: "Cost ratios",
  break_even: "Break-even",
  what_if: "What if",
  cash_runway: "Cash runway",
  sales_forecast: "Sales forecast",
  franchise_fees: "Franchise fee check",
  budget_vs_actual: "Budget vs actual",
  compare_shops: "Compare shops",
  needs_attention: "Needs attention",
  trends: "Trends",
  daily_sales: "Daily sales",
  bills_due: "Bills to pay",
  cash_forecast: "Cash forecast, 13 weeks",
  scheduled_labor: "Scheduled labor",
  menu_costs: "Menu food cost",
  purchase_orders: "Open purchase orders",
  expiring_documents: "Expiring documents",
  vendor_1099: "1099 list",
  loans: "Loans",
  sales_tax: "Sales tax",
  fixed_assets: "Fixed assets",
  expense_review: "Expenses to review",
  payroll_hours: "Payroll hours check",
  data_sources: "What's connected",
};

/** Tools that always look at today's state for the whole business: no period or shop. */
const asOfTodayTools: ToolName[] = ["data_sources", "cash_runway", "sales_forecast", "bills_due", "cash_forecast", "menu_costs", "purchase_orders", "expiring_documents", "loans", "sales_tax", "fixed_assets"];
/** Tools that look at every shop together and read their own period ("next week", a day, a year). */
const ownPeriodTools: ToolName[] = ["daily_sales", "scheduled_labor", "vendor_1099", "expense_review", "payroll_hours"];
const weekWords = /\b(?:this|next|last|previous|current) week\b/;

/** Tools that look at one shop or all shops together, so they can't compare named shops. */
const oneShopTools: ToolName[] = ["payroll_hours", "data_sources", "what_if", "break_even", "cash_runway", "sales_forecast", "franchise_fees", "daily_sales", "bills_due", "cash_forecast", "scheduled_labor", "menu_costs", "purchase_orders", "expiring_documents", "vendor_1099", "loans", "sales_tax", "fixed_assets", "expense_review"];
const compareWords = /\bcompar(?:e|ed|ing|ison)\b|\bside by side\b|\bshop by shop\b|\beach shop\b|\bevery shop\b/;

/** Example questions, one or two per tool, shown when a question isn't understood. */
export const exampleQuestions = [
  "What needs attention?",
  "What trends are worth addressing?",
  "How did we do last month?",
  "Labor at Lakeside in July",
  "Food cost % in August",
  "Break-even for the Mall in January",
  "What if prices go up 5%?",
  "What if we had 10% fewer customers in July?",
  "Did we pay all the royalties in July?",
  "How long will our cash last?",
  "Forecast sales",
  "Are we over budget on labor this year?",
  "Compare Lakeside and the Mall in July",
  "How did we do yesterday?",
  "What bills are due?",
  "Will we run out of cash?",
  "Is next week's schedule over the labor target?",
  "Which menu items cost too much to make?",
  "Any late deliveries?",
  "Is any insurance expiring?",
  "Who needs a 1099 this year?",
  "Pull last week's payroll hours from the POS",
  "What's connected?",
];

// Which tool a question is about, checked in this order (the first match wins), so that
// "what if food costs rise 8%" is a what-if, not a cost ratio question.
const toolRules: [ToolName, RegExp][] = [
  // What Augustan is connected to, and the payroll hours check (POS time entries), first: "pull payroll data
  // from the POS" asks for source data to be fetched and checked, not the payroll % of sales.
  ["data_sources", /\bwhat(?:'s| is| are)? (?:connected|linked|integrated|set up)\b|\bwhat data (?:do you|does augustan|can you) (?:have|see|access)\b|\bintegrations?\b|\bdata sources?\b|\bis (?:the |my |our )?(?:pos|toast|square|bank feed|bank) (?:connected|linked|working|set up)\b|\bconnections?\b/],
  [
    "payroll_hours",
    /^(?!.*(?:budget|target|percent|ratio|%|schedul|next week)).*(?:\btime ?(?:entries|entry|cards?|sheets?)\b|\bclock(?:ed|ing|s)? (?:in|out)\b|\bclock-?ins?\b|\bpunch(?:es|ed)?\b|\bhours worked\b|\bworked hours\b|\b(?:pull|get|fetch|grab|bring in|import|download|retrieve|show me)\b.*\b(?:payroll|hours)\b|\bpayroll\b.*\b(?:from|in|out of) (?:the |our )?(?:pos|toast|square|registers?|tills?)\b|\b(?:reconcile|reconciling|reconciliation|check|verify|match)\b.*\b(?:payroll|hours|timecards?)\b|\bpayroll\b.*\b(?:this|last|previous|past) (?:week|pay ?period)\b|\b(?:this|last|previous) (?:week|pay ?period)'?s? payroll\b|\bpay ?period\b|\bweekly payroll\b|\bpayroll (?:data|hours|prep(?:aration)?)\b)/,
  ],
  // Module 9 tools with words of their own, before the general ones.
  ["expense_review", /\b(?:log|categori[sz]e|code|book|enter|record)\b.*\b(?:expenses?|charges?|transactions?|spending)\b|\breview queue\b|\buncategori[sz]ed\b|\bunposted\b/],
  ["fixed_assets", /\bfixed assets?\b|\bdepreciat(?:e|ed|ion|ing)\b|\bequipment\b.*\b(?:worth|value)\b|\bassets? register\b/],
  ["sales_tax", /\bsales tax(?:es)?\b|\btax returns?\b|\bst-?1\b/],
  ["loans", /\bloans?\b|\bdebts?\b|\bsba\b|\bmortgages?\b|\bline of credit\b|\b(?:how much|what) do we owe (?:the )?bank\b/],
  ["vendor_1099", /\b1099s?\b|\bw-?9s?\b|\bcontractors?\b/],
  ["cash_forecast", /\brun(?:ning)? out of (?:cash|money)\b|\bcash (?:flow )?forecast\b|\b13[- ]weeks?\b|\bcash\b.*\b(?:next|coming) (?:\d+ )?(?:weeks?|months?)\b|\bweeks? of cash\b/],
  ["what_if", /\bwhat if\b|\bif (?:we|prices?|customers?|food|rent|costs?)\b|\b(?:raise|raised|raising|cut|lower) (?:our |the )?prices?\b/],
  ["break_even", /\bbreak[- ]?even\b/],
  ["scheduled_labor", /\bschedul(?:e|ed|es|ing)\b|\bshifts?\b|\brota\b|\b(?:labou?r|hours|staff(?:ing)?)\b.*\b(?:this|next|last) week\b|\b(?:this|next|last) week\b.*\b(?:labou?r|hours|staff(?:ing)?)\b/],
  // Before cost ratios and profit: "is labor trending up?" and "sales vs last year" ask for trends.
  ["trends", /\btrend(?:s|ing|ed)?\b|\bover time\b|\byear over year\b|\byoy\b|\b(?:than|vs\.?|versus|against|compared (?:to|with)) (?:the same (?:months? |time |period )?)?last year\b|\bgetting (?:worse|better)\b|\bcreeping\b|\bpatterns?\b/],
  // Before cost ratios and profit: "over budget on labor" is a budget question.
  ["budget_vs_actual", /\bbudget(?:s|ed)?\b|\bon track\b|\b(?:against|vs\.?|versus|over|under|behind|ahead of) (?:the )?plan\b|\btargets?\b/],
  ["franchise_fees", /\broyalt(?:y|ies)\b|\bfranchise\b|\bbrand fund\b|\bfee check\b/],
  ["expiring_documents", /\bexpir(?:e|es|ed|ing|y|ation)\b|\brenew(?:al|als|ing)?\b|\binsurance (?:certificates?|polic(?:y|ies)|cover(?:age)?)\b|\blicen[cs]es?\b|\bpermits?\b|\bcertificates?\b|\bdocuments?\b/],
  ["purchase_orders", /\bpurchase orders?\b|\bpo-?\d+\b|\bdeliver(?:y|ies|ed)\b|\bon order\b|\border(?:s|ed)? (?:coming|arriving|due|placed)\b|\bwhat(?:'s| is| are) (?:coming|on order)\b/],
  ["bills_due", /\bbills?\b|\bpayables?\b|\b(?:who|what) do we owe\b|\bowe (?:to )?(?:vendors|suppliers)\b|\bpay (?:the |our )?(?:vendors|suppliers)\b/],
  ["daily_sales", /\byesterday\b|\btoday\b|\bdaily (?:sales|flash)\b|\bflash\b|\blast night\b/],
  ["menu_costs", /\bmenu items?\b|\brecipes?\b|\bper (?:portion|serving|scoop|cone)\b|\bcosts? to make\b|\bplate cost\b|\bportion cost\b/],
  ["cash_runway", /\brunway\b|\bburn\b|\bcash (?:last|run out|left)\b|\bhow long\b.*\bcash\b|\bcash\b.*\blast\b/],
  ["sales_forecast", /\bforecast\b|\bpredict|\bprojection\b|\bnext (?:month|quarter|few months)\b|\bwill (?:sales|we sell)\b/],
  ["cost_ratios", /\bfood cost|\blabou?r\b|\bprime cost\b|\bratios?\b|\bwages?\b|\bpayroll\b|\bstaff(?:ing)? cost/],
  ["profit_and_loss", /\bprofit|\bloss(?:es)?\b|\bsales\b|\brevenue\b|\bmargin\b|\bp ?& ?l\b|\bhow did\b|\bhow (?:are|were|is|was) (?:we|things|it|business)\b|\bmak(?:e|ing) money\b|\blos(?:e|ing|t) money\b|\bearn/],
  // Last, so a question naming something specific ("problems with labor") goes to that tool.
  ["needs_attention", /\bneeds? (?:my |our |your |any )?attention\b|\bwhat(?:'s| is) wrong\b|\banything wrong\b|\bproblems?\b|\bissues?\b|\balerts?\b|\bred flags?\b|\bworr(?:y|ied|ying)\b|\bwatch out\b|\bconcerns?\b/],
];

const monthWords = "january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";

// Period phrases, longest and most specific first. The text found is read by parsePeriod.
const periodPatterns: RegExp[] = [
  /\b(?:from )?\d{4}-\d{2}-\d{2}\s*(?:to|until|through|–|-)\s*\d{4}-\d{2}-\d{2}\b/,
  /\b\d{4}-\d{2}-\d{2}\b/,
  /\b\d{4}-\d{2}\b/,
  /\b(?:last|past|previous) \d{1,2} months\b/,
  /\b(?:last|previous|this) (?:month|year)\b|\bmonth to date\b|\byear to date\b|\bytd\b/,
  /\bq[1-4](?: \d{4})?\b/,
  new RegExp(`\\b(?:${monthWords})(?: (?:of )?\\d{4})?\\b`),
  // "may" is also an everyday word, so only as a month after in/for/during/of or before a year.
  /\b(?:in|for|during|of) may(?: \d{4})?\b|\bmay \d{4}\b/,
  /\b20\d{2}\b/,
  /\btoday\b|\byesterday\b/,
];

/** Finds a period in the question, e.g. "in July" → July. Null if there is none. */
function findPeriod(text: string, today: Date) {
  for (const pattern of periodPatterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const phrase = match[0].replace(/^(?:in|for|during|of) (?=may)/, "");
    return parsePeriod(phrase, today);
  }
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Finds the shops named in the question, by full name or code ("Lakeside", "S4"), in the
 * order the question names them.
 */
function findShops<T extends ShopOption>(text: string, shops: readonly T[]): T[] {
  const firstMention = (s: T) => {
    const names = [s.name, s.code].filter((n): n is string => Boolean(n));
    const spots = names.map((n) => text.search(new RegExp(`\\b${escape(n.toLowerCase())}\\b`))).filter((i) => i >= 0);
    return spots.length > 0 ? Math.min(...spots) : -1;
  };
  return shops
    .map((s) => ({ s, at: firstMention(s) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.s);
}

type Change = "price" | "volume" | "cost" | "fixed";
const changeWords: [Change, RegExp][] = [
  ["price", /\bprices?\b|\bpricing\b|\bmenu\b/],
  ["volume", /\bcustomers?\b|\bvisits?\b|\btraffic\b|\bvolume\b|\bfootfall\b|\bguests?\b/],
  ["cost", /\bfood\b|\bingredients?\b|\bdairy\b|\bsupplies\b|\bcost of sales\b|\bpackaging\b/],
  ["fixed", /\brent\b|\bfixed\b|\bsalar(?:y|ies)\b|\boverheads?\b|\binsurance\b/],
];
const downWords = /\b(?:down|fall|falls|fell|drop|drops|dropped|cut|cuts|fewer|less|lower|decrease|decreases|reduce|reduced|shrink|lose|lost|losing)\b/;

/**
 * Reads changes like "prices up 5%", "10% fewer customers", "food costs rise 8% and rent
 * up 3%" into the what-if tool's inputs. Each part of the sentence (split at commas,
 * "and", "but") gives at most one change.
 */
function findChanges(text: string): Partial<Record<Change, string>> {
  const found: Partial<Record<Change, string>> = {};
  for (const part of text.split(/,|;|\band\b|\bbut\b|\bwhile\b/)) {
    const pct = /([+-]?)\s*(\d{1,4}(?:\.\d{1,2})?)\s*(?:%|percent\b|per cent\b)/.exec(part);
    if (!pct) continue;
    const subject = changeWords.find(([, words]) => words.test(part))?.[0];
    if (!subject) continue;
    const down = pct[1] === "-" || downWords.test(part);
    found[subject] = `${down ? "-" : "+"}${pct[2]}%`;
  }
  return found;
}

/**
 * Works out what a question asks. `shops` are the company's shops; `today` decides what
 * "last month" means.
 */
export function interpretCommand<T extends ShopOption>(
  question: string,
  shops: readonly T[],
  today: Date,
  /** The previous question's tool and inputs, so "and in August?" can follow it up. */
  previous?: Pick<Command, "tool" | "input">,
): Command | NotUnderstood {
  const text = question.toLowerCase().replace(/[’']/g, "'").replace(/[?!]/g, " ").replace(/\s+/g, " ").trim();
  if (text === "") return { help: "Ask a question about the business, for example:" };

  // What the question itself says.
  const ownTool = toolRules.find(([, rule]) => rule.test(text))?.[0];
  const period = findPeriod(text, today);
  if (isInputError(period)) return { help: period.error };
  const named = findShops(text, shops);
  // Two or more shops named, or "compare", means a side-by-side comparison.
  const comparing = named.length > 1 || compareWords.test(text);
  if (comparing && ownTool && oneShopTools.includes(ownTool)) {
    return { help: `${toolTitles[ownTool]} looks at one shop at a time, or all shops together: try asking about each shop on its own.` };
  }
  const allShops = /\ball (?:the )?shops\b|\boverall\b|\bwhole business\b|\beverywhere\b/.test(text);
  const changes = findChanges(text);
  const saysSomething = Boolean(period) || named.length > 0 || allShops || comparing || Object.keys(changes).length > 0;

  // A follow-up ("and in August?", "what about the Mall?", "and labor?") reuses whatever
  // it leaves out from the previous question.
  const followUpWords = /^(?:and|what about|how about|same(?: for)?|also|now|ok|okay|then)\b/.test(text);
  // "Compare …" asks for a tool of its own, so it starts a new question.
  const asksForTool = Boolean(ownTool) || compareWords.test(text);
  const followUp = previous && (followUpWords || (!asksForTool && saysSomething)) ? previous : undefined;
  let tool = ownTool ?? followUp?.tool;
  if (comparing) tool = "compare_shops";
  // After a comparison, naming one shop ("what about Riverside?") looks at that shop alone.
  else if (tool === "compare_shops" && named.length === 1) tool = "profit_and_loss";
  // One day's profit means little (costs are booked monthly): a one-day question gets the daily sales.
  if (tool === "profit_and_loss" && period && period.from === period.to && !comparing) tool = "daily_sales";
  if (!tool) return { help: `I didn't recognise "${question.trim()}". I can answer questions like these:` };

  const input: ToolInput = {};
  if (followUp) {
    if (followUp.input.period) input.period = followUp.input.period;
    if (followUp.input.shop) input.shop = followUp.input.shop;
    if (tool === "compare_shops" && followUp.tool === "compare_shops" && followUp.input.shops) input.shops = followUp.input.shops;
    // What-if changes carry over only to another what-if question.
    if (tool === "what_if" && followUp.tool === "what_if") {
      for (const key of ["price", "volume", "cost", "fixed"] as const) if (followUp.input[key]) input[key] = followUp.input[key];
    }
  }

  // Cash runway, the forecasts, bills, menu costs, orders and documents look at today; no period or shop.
  if (asOfTodayTools.includes(tool)) {
    if (!ownTool && saysSomething) return { help: `${toolTitles[tool]} always looks at the latest months, for the whole business. Try another question.` };
    return { tool, input: {}, understood: toolTitles[tool] };
  }
  // The daily sales, the schedule and the 1099 list cover every shop and read their own period.
  if (ownPeriodTools.includes(tool)) {
    const own: ToolInput = {};
    const week = weekWords.exec(text)?.[0];
    if (tool === "payroll_hours") {
      if (week) own.period = week.replace(/^(?:previous|current)/, (w) => (w === "previous" ? "last" : "this"));
      else if (period) own.period = period.from === period.to ? period.from : `${period.from} to ${period.to}`;
      else if (followUp?.tool === tool && followUp.input.period) own.period = followUp.input.period;
    } else if (tool === "scheduled_labor" && week) own.period = week;
    else if (tool === "scheduled_labor" && period) own.period = `week of ${period.from}`;
    else if (period) own.period = tool === "daily_sales" && period.from === period.to ? period.from : `${period.from} to ${period.to}`;
    else if (followUp?.tool === tool && followUp.input.period) own.period = followUp.input.period;
    return { tool, input: own, understood: (followUp ? "Follow-up: " : "") + describeToolCall(tool, own, shops, today) };
  }

  if (period) input.period = `${period.from} to ${period.to}`;
  if (tool === "compare_shops") {
    delete input.shop;
    if (named.length > 1) input.shops = named.map((s) => s.code ?? s.name).join(", ");
    else if (allShops || compareWords.test(text)) delete input.shops; // every shop
  } else if (tool === "franchise_fees" || tool === "needs_attention") delete input.shop;
  else if (named.length === 1) input.shop = named[0].code ?? named[0].name;
  else if (allShops) delete input.shop;

  if (tool === "what_if") {
    Object.assign(input, changes);
    if (!changeKeys.some((k) => input[k])) {
      return { help: 'What should change? Say it with a percentage, for example "what if prices go up 5%" or "what if we had 10% fewer customers".' };
    }
  }

  return { tool, input, understood: (followUp ? "Follow-up: " : "") + describeToolCall(tool, input, shops, today) };
}

const changeKeys = ["price", "volume", "cost", "fixed"] as const;

/**
 * Describes a tool call in a few words, e.g. "Cost ratios · Lakeside · July 2026" or
 * "What if · All shops · last month (no period given) · prices +5.0%". Used for
 * "Understood as" and for the tools an AI answer was based on.
 */
export function describeToolCall(tool: ToolName, input: ToolInput, shops: readonly ShopOption[], today: Date): string {
  const parts: string[] = [toolTitles[tool]];
  if (asOfTodayTools.includes(tool)) return parts[0];
  if (ownPeriodTools.includes(tool)) {
    const text = input.period?.trim() ?? "";
    if (tool === "scheduled_labor") return `${parts[0]} · ${text || "this week"}`;
    if (tool === "payroll_hours") return `${parts[0]} · ${text || "last completed week (no week given)"} · all shops`;
    const read = text ? parsePeriod(text, today) : null;
    const fallback = tool === "daily_sales" ? "latest day" : tool === "expense_review" ? "everything waiting" : "this year";
    const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    return `${parts[0]} · ${read && !isInputError(read) ? (tool === "vendor_1099" ? read.to.slice(0, 4) : read.from === read.to ? day(read.from) : read.label) : text ? `"${text}"` : fallback}`;
  }
  if (tool === "compare_shops") {
    const list = parseShops(input.shops ?? "", shops);
    parts.push(isInputError(list) ? `"${input.shops}"` : list.length === shops.length ? "All shops" : list.map((s) => s.name).join(", "));
  } else if (tool !== "franchise_fees" && tool !== "needs_attention") {
    const shop = input.shop ? parseShop(input.shop, shops) : null;
    parts.push(shop && !isInputError(shop) ? shop.name : input.shop?.trim() ? `"${input.shop}"` : "All shops");
  }
  const periodRead = input.period?.trim() ? parsePeriod(input.period, today) : null;
  const noPeriod = tool === "needs_attention" || tool === "trends" ? "last 12 months" : "last month (no period given)";
  parts.push(periodRead && !isInputError(periodRead) ? periodRead.label : input.period?.trim() ? `"${input.period}"` : noPeriod);

  if (tool === "what_if") {
    const names: Record<Change, string> = { price: "prices", volume: "customers", cost: "food costs", fixed: "fixed costs" };
    for (const key of changeKeys.filter((k) => input[k])) {
      const bps = Math.round(Number(input[key]!.replace("%", "").trim()) * 100);
      parts.push(Number.isFinite(bps) ? `${names[key]} ${bps > 0 ? "+" : ""}${formatBps(bps)}` : `${names[key]} "${input[key]}"`);
    }
  }
  return parts.join(" · ");
}
