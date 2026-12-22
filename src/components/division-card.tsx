// One division on Select a division and Choose plan: icon, name, description and what to do.
import Link from "next/link";

function DivisionIcon({ slug }: { slug: string }) {
  return (
    <span className="grid size-11 shrink-0 place-items-center rounded-[10px] bg-accent-soft">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1e6bff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {slug === "finance" ? (
          <>
            <path d="M3 3v18h18" />
            <path d="M7 15l4-4 3 3 6-7" />
          </>
        ) : (
          <>
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </>
        )}
      </svg>
    </span>
  );
}

const shell = "mt-3 flex items-center gap-4 rounded-[10px] border border-line bg-panel p-5 text-ink";

/** A card. `href` makes the whole card a link (an open division); otherwise `action` sits on the right. */
export function DivisionCard({ slug, name, description, note, href, action, dim }: { slug: string; name: string; description: string; note?: React.ReactNode; href?: string; action?: React.ReactNode; dim?: boolean }) {
  const body = (
    <>
      <DivisionIcon slug={slug} />
      <span className="min-w-0">
        <span className="block text-[17px] font-bold">{name}</span>
        <span className="block text-sm text-muted">{description}</span>
        {note ? <span className="mt-1 block text-[13px]">{note}</span> : null}
      </span>
    </>
  );
  if (href) {
    return (
      <Link href={href} className={`${shell} hover:border-accent hover:ring-3 hover:ring-accent-soft`}>
        {body}
        <span aria-hidden="true" className="ml-auto text-[22px] text-muted">›</span>
      </Link>
    );
  }
  return (
    <div className={`${shell} ${dim ? "opacity-70" : ""}`}>
      {body}
      <span className="ml-auto shrink-0">{action}</span>
    </div>
  );
}

export const smallButton = "inline-flex min-h-9 items-center rounded-md bg-accent px-3.5 text-sm font-medium text-white hover:opacity-90";
export const smallLink = "inline-flex min-h-9 items-center rounded-md border border-line px-3.5 text-sm hover:border-accent";
export const tag = "inline-flex min-h-7 items-center rounded-full bg-zinc-100 px-3 text-[13px] text-muted dark:bg-zinc-800";
