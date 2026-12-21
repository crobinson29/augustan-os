import type { Metadata } from "next";
import { Suspense } from "react";
import { clockForToken } from "@/modules/scheduling/time-clock-data";
import { ClockPad } from "./clock-pad";

// The time clock tablet (Schedule → Time clock makes the link). Not signed in: the link's code
// opens it, and only for its own shop. Kept out of search engines, and the code is never sent
// on to other sites.
export const metadata: Metadata = {
  title: "Time clock",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page({ params }: PageProps<"/clock/[token]">) {
  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center p-6">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Clock params={params} />
      </Suspense>
    </main>
  );
}

async function Clock({ params }: { params: PageProps<"/clock/[token]">["params"] }) {
  const { token } = await params;
  const clock = await clockForToken(token);
  if (!clock) {
    return (
      <div className="max-w-sm text-center">
        <h1 className="text-xl font-semibold">This time clock link doesn&apos;t work</h1>
        <p className="mt-2 text-muted">It may have been turned off. A manager can make a new one under Schedule → Time clock.</p>
      </div>
    );
  }
  return (
    <>
      <h1 className="text-center text-lg text-muted">
        {clock.location.name} · {clock.entity.name}
      </h1>
      <div className="mt-4 flex w-full justify-center">
        <ClockPad token={token} />
      </div>
    </>
  );
}
