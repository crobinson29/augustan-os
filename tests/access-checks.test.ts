/**
 * A safety net for the hard rule in CLAUDE.md: every server action, download route and
 * signed-in page checks who is signed in (requireMember / requireRole) before touching data,
 * and that check is what limits every query to the person's own organization. This reads the
 * source files, so a new action or page that forgets the check fails here instead of in production.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(process.cwd(), "src", "app");
const CHECK = /\b(requireMember|requireRole|requireUser|requirePlatformAdmin|requireStaff)\(/;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
const all = files(root);
const rel = (p: string) => relative(process.cwd(), p).replace(/\\/g, "/");
const read = (p: string) => readFileSync(p, "utf8");

/** Each top-level function's name and body (up to the next top-level function). */
function functions(source: string): { name: string; exported: boolean; body: string }[] {
  const re = /^(export\s+)?(?:default\s+)?async\s+function\s+(\w+)/gm;
  const marks = [...source.matchAll(re)];
  return marks.map((m, i) => ({
    name: m[2],
    exported: Boolean(m[1]),
    body: source.slice(m.index, marks[i + 1]?.index ?? source.length),
  }));
}

/** True when the function checks access itself or calls a function in the same file that does. */
function checks(fn: { body: string }, siblings: { name: string; body: string }[], helpers: RegExp[] = []): boolean {
  if (CHECK.test(fn.body) || helpers.some((h) => h.test(fn.body))) return true;
  return siblings.some((s) => s.body !== fn.body && CHECK.test(s.body) && new RegExp(`\\b${s.name}\\(`).test(fn.body));
}

/** Allowed exceptions, each with the reason. */
const EXEMPT: Record<string, string> = {
  "src/app/(auth)/sign-in/actions.ts#signInAsDemo": "Signs in the demo account; refused in production.",
  "src/app/clock/[token]/actions.ts#clockAction":
    "The time clock tablet: no one signs in there. It checks the clock link code (only its SHA-256 is stored) and the employee PIN at that clock company instead, and can only clock that person in or out.",
  "src/app/pay/[token]/actions.ts#payAction":
    "An invoice's pay link, for the customer: no one signs in. The link's 32-character random code finds one open invoice, and the action can only open Stripe's payment page for that invoice's balance due.",
  "src/app/staff/actions.ts#requestLinkAction":
    "The staff app's sign-in page: emails a one-time link to the address on an employee page. Same answer whether or not anyone matched; at most 3 links an hour per person.",
  "src/app/staff/actions.ts#redeemLinkAction":
    "Uses a one-time sign-in link (only its SHA-256 is stored, 30 minutes, claimed once) to start a staff session.",
};

describe("access checks", () => {
  it("every server action checks who is signed in", () => {
    const missing: string[] = [];
    for (const file of all.filter((f) => /^\s*["']use server["']/.test(read(f)))) {
      const fns = functions(read(file));
      for (const fn of fns.filter((f) => f.exported)) {
        const key = `${rel(file)}#${fn.name}`;
        if (!EXEMPT[key] && !checks(fn, fns)) missing.push(key);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every download route checks who is signed in (Better Auth's own route aside)", () => {
    const pdfHelper = read(join(root, "(app)", "invoices", "pdf-response.ts"));
    expect(CHECK.test(pdfHelper)).toBe(true);
    const missing: string[] = [];
    for (const file of all.filter((f) => /route\.ts$/.test(f) && !rel(f).startsWith("src/app/api/auth/"))) {
      // Nightly jobs have no signed-in person: they must check CRON_SECRET instead.
      if (rel(file).startsWith("src/app/api/cron/")) {
        if (!/process\.env\.CRON_SECRET/.test(read(file)) || !/status: 401/.test(read(file))) missing.push(rel(file));
        continue;
      }
      // Stripe's webhook has no signed-in person: it must check Stripe's signature instead.
      if (rel(file) === "src/app/api/stripe/webhook/route.ts") {
        const src = read(file);
        if (!/verifyStripeSignature\(/.test(src) || !/STRIPE_WEBHOOK_SECRET/.test(src) || !/status: 400/.test(src)) missing.push(rel(file));
        continue;
      }
      const fns = functions(read(file));
      for (const fn of fns.filter((f) => f.exported)) {
        if (!checks(fn, fns, [/\binvoicePdfResponse\(/])) missing.push(`${rel(file)}#${fn.name}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every signed-in page checks access, or only uses loaders that do", () => {
    // Shared loaders that start with requireMember themselves.
    const loaders = [
      { file: join(process.cwd(), "src", "components", "invoices", "invoice-pages.tsx"), from: "@/components/invoices/invoice-pages" },
      { file: join(process.cwd(), "src", "modules", "finance", "tools.ts"), from: "@/modules/finance/tools" },
    ];
    for (const l of loaders) {
      const exported = functions(read(l.file)).filter((f) => f.exported);
      expect(exported.length).toBeGreaterThan(0);
      for (const fn of exported.filter((f) => /^[A-Z]|^runTool$/.test(f.name))) expect(CHECK.test(fn.body), `${l.from}#${fn.name}`).toBe(true);
    }
    const missing: string[] = [];
    for (const file of all.filter((f) => /page\.tsx$/.test(f) && rel(f).startsWith("src/app/(app)/"))) {
      const source = read(file);
      if (CHECK.test(source)) continue;
      // Without its own check a page may not read the database or any data loader directly.
      const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      const risky = imports.filter((i) => i === "@/lib/db" || /-data$|\/report-data|\/session$/.test(i));
      const usesLoader = imports.some((i) => loaders.some((l) => l.from === i));
      const readsNothing = !/await\s+(db|loadScope|load\w+)\b/.test(source);
      if (risky.length > 0 || (!usesLoader && !readsNothing)) missing.push(rel(file));
    }
    expect(missing).toEqual([]);
  });

  it("staff app pages check the staff session and never use member sign-in or business loaders", () => {
    const staffFiles = all.filter((f) => rel(f).startsWith("src/app/staff/"));
    expect(staffFiles.length).toBeGreaterThan(0);
    const allowed = ["@/lib/staff-session", "@/modules/scheduling/staff-view-data", "@/modules/scheduling/staff-auth-data", "@/modules/scheduling/swap-data"];
    const problems: string[] = [];
    for (const file of staffFiles) {
      const source = read(file);
      const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
      for (const i of imports) if ((i === "@/lib/db" || i === "@/lib/session" || /-data$/.test(i)) && !allowed.includes(i)) problems.push(`${rel(file)} imports ${i}`);
      const open = /\/(sign-in|link\/\[token\])\/page\.tsx$|layout\.tsx$|staff-forms\.tsx$|actions\.ts$/.test(rel(file));
      if (/page\.tsx$/.test(file) && !open && !/\brequireStaff\(/.test(source)) problems.push(`${rel(file)} has no requireStaff()`);
    }
    expect(problems).toEqual([]);
  });
});
