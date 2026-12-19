// Small building blocks for forms, so every form in Augustan looks the same.

export const inputClass =
  "mt-1 block w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-60";

/** Taller fields with larger text, for the sign-in pages (easier to tap on a phone). */
export const largeInputClass = `${inputClass} min-h-11 text-base`;

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className="text-[13.5px] font-medium text-ink">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

/** The form's main button: blue, the full width of the form. `large` for the sign-in pages. */
export function SubmitButton({
  pending,
  large = false,
  children,
}: {
  pending: boolean;
  large?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={pending}
      className={`w-full rounded-lg bg-accent px-4 font-semibold text-white hover:brightness-110 disabled:opacity-50 ${
        large ? "min-h-11 text-[15px]" : "py-2 text-sm"
      }`}
    >
      {children}
    </button>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
      {message}
    </p>
  );
}
