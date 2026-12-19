export function PageHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <header className="border-b border-line pb-4">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">
        {title}
      </h1>
      {description ? (
        <p className="mt-1 text-sm text-muted">{description}</p>
      ) : null}
    </header>
  );
}

/** Placeholder for a screen that a later milestone will build. */
export function ComingSoon({ milestone, children }: { milestone: string; children: React.ReactNode }) {
  return (
    <div className="mt-6 rounded-lg border border-dashed border-zinc-300 p-6 text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
      <p className="font-medium text-zinc-900 dark:text-zinc-100">Coming in {milestone}</p>
      <p className="mt-1">{children}</p>
    </div>
  );
}
