import { Suspense } from "react";
import { StaffRedeemForm } from "../../staff-forms";

// The link in the sign-in email. Opening it does nothing by itself (email scanners open links);
// the button signs this phone in and uses the link up.
export default function Page({ params }: PageProps<"/staff/link/[token]">) {
  return (
    <main className="mt-10">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <p className="mt-2 text-muted">Tap the button to see your schedule on this phone. You&apos;ll stay signed in for 60 days.</p>
      <div className="mt-6 rounded-[10px] border border-line bg-panel p-4">
        <Suspense fallback={<p className="text-muted">Loading…</p>}>
          <Redeem params={params} />
        </Suspense>
      </div>
      <p className="mt-6 text-sm text-muted">
        Link not working? <a className="text-accent" href="/staff/sign-in">Ask for a new one</a>.
      </p>
    </main>
  );
}

async function Redeem({ params }: { params: PageProps<"/staff/link/[token]">["params"] }) {
  const { token } = await params;
  return <StaffRedeemForm token={token} />;
}
