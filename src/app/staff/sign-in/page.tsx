import { StaffSignInForm } from "../staff-forms";

export default function Page() {
  return (
    <main className="mt-10">
      <h1 className="text-2xl font-semibold">My schedule</h1>
      <p className="mt-2 text-muted">See your shifts, who you work with, and swap shifts with coworkers. No password: we email you a link.</p>
      <div className="mt-6 rounded-[10px] border border-line bg-panel p-4">
        <StaffSignInForm />
      </div>
      <p className="mt-6 text-xs text-muted">Managers and owners sign in to Augustan at <a className="text-accent" href="/sign-in">the main sign-in page</a>.</p>
    </main>
  );
}
