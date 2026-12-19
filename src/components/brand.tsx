/** Augustan's logo mark: a blue globe with a rising line. Decorative, so screen readers skip it. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
      <circle cx="22" cy="26" r="13" fill="#1e6bff" />
      <ellipse cx="22" cy="26" rx="5.5" ry="13" fill="none" stroke="#fff" strokeOpacity=".45" />
      <path d="M9 26h26" stroke="#fff" strokeOpacity=".45" />
      <ellipse
        cx="22"
        cy="26"
        rx="20"
        ry="6.5"
        fill="none"
        stroke="#7aa7ff"
        strokeWidth="2"
        transform="rotate(-18 22 26)"
      />
      <path
        d="M15 33l9-9 5 4 11-14M34 13h7v7"
        fill="none"
        stroke="#fff"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The name "Augustan OS", with "OS" in blue. `onDark` is for the navy sidebar, where
 * the name is white and the blue is lighter so it stays readable.
 */
export function Wordmark({ onDark = false, className = "" }: { onDark?: boolean; className?: string }) {
  return (
    <span
      className={`whitespace-nowrap font-bold tracking-tight ${onDark ? "text-white" : "text-ink"} ${className}`}
    >
      Augustan <span className={onDark ? "text-[#5b93ff]" : "text-accent"}>OS</span>
    </span>
  );
}
