/**
 * Who is a platform admin (pure; tested in tests/pricing.test.ts): only the emails in the
 * PLATFORM_ADMIN_EMAILS environment variable (comma-separated; Vercel settings online, .env
 * locally), never named in code. src/lib/platform-admin.ts uses it to guard pages and actions.
 */
export function platformAdminEmails(env: Record<string, string | undefined> = process.env): string[] {
  return (env.PLATFORM_ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
}

export function isPlatformAdmin(email: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(email) && platformAdminEmails(env).includes(email!.trim().toLowerCase());
}
