import Link from "next/link";

/** Shown with a 404 for any address that doesn't exist, or a record that isn't in your organization. */
export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-md rounded-[10px] border border-line bg-panel p-8 text-center">
        <h1 className="text-lg font-semibold">Not found</h1>
        <p className="mt-2 text-sm text-muted">
          This page doesn&apos;t exist, or what it shows isn&apos;t in your organization.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm font-medium text-accent hover:underline">
          Go to the dashboard
        </Link>
      </div>
    </main>
  );
}
