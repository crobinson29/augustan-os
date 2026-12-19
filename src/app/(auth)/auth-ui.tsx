import Link from "next/link";

/** The "Sign in | Create account" switch at the top of both pages. */
export function AuthTabs({ active }: { active: "sign-in" | "sign-up" }) {
  const tab = (key: "sign-in" | "sign-up", label: string) => (
    <Link
      href={`/${key}`}
      aria-current={active === key ? "page" : undefined}
      className={`flex min-h-9.5 flex-1 items-center justify-center rounded-md text-sm font-medium ${
        active === key ? "bg-panel text-ink shadow-[0_1px_2px_#1018281a]" : "text-muted hover:text-ink"
      }`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Sign in or create an account" className="mb-2 flex gap-1 rounded-lg border border-line bg-page p-1">
      {tab("sign-in", "Sign in")}
      {tab("sign-up", "Create account")}
    </nav>
  );
}

/** The white card the forms sit in. */
export function AuthCard({ children }: { children: React.ReactNode }) {
  return <div className="rounded-[10px] border border-line bg-panel p-4.5">{children}</div>;
}
