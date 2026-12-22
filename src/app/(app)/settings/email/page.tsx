import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { db } from "@/lib/db";
import { emailConfigured } from "@/lib/email";
import { emailKindLabel, readFrom } from "@/lib/email-format";
import { hasRole } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { SettingsTabs } from "../settings-tabs";
import { EmailPrefsForm } from "./prefs-form";
import { TestEmailButton } from "./test-email-button";

export default function EmailSettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Your organization, its companies, members and permissions." />
      <SettingsTabs active="email" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <EmailSettings />
      </Suspense>
    </>
  );
}

async function EmailSettings() {
  await connection();
  const { organization, role, user } = await requireMember();
  const mine = await db.emailSubscription.findMany({ where: { userId: user.id, organizationId: organization.id }, select: { kind: true } });
  const isAdmin = hasRole(role, "ADMIN");
  const on = emailConfigured();
  // Only this organization's emails, and only for admins and owners.
  const recent = isAdmin
    ? await db.outboundEmail.findMany({
        where: { organizationId: organization.id },
        orderBy: { createdAt: "desc" },
        take: 25,
        select: { id: true, kind: true, to: true, subject: true, sentAt: true, error: true, createdAt: true },
      })
    : [];

  return (
    <div className="mt-4 grid gap-6 lg:grid-cols-2">
      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <h2 className="mb-3 text-sm font-semibold">Email</h2>
        {on ? (
          <p className="text-sm">
            <span className="font-medium text-green-700 dark:text-green-400">On.</span> Emails come from{" "}
            <span className="font-mono">{readFrom(process.env.EMAIL_FROM)}</span>. They&apos;re used for invites, forgot password
            links, pay stubs, price notices and the emails people choose below.
          </p>
        ) : (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Off. Whoever runs the site turns it on by adding RESEND_API_KEY and EMAIL_FROM to the hosting settings (see the
            deploy guide, step 7). Until then people get temporary passwords instead of email links.
          </p>
        )}
        {isAdmin && on ? (
          <div className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <TestEmailButton />
          </div>
        ) : null}
      </section>

      <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <h2 className="mb-1 text-sm font-semibold">Your emails</h2>
        <p className="mb-3 text-sm text-zinc-500">Sent to {user.email}, about this organization. Each person chooses their own.</p>
        <EmailPrefsForm flash={mine.some((m) => m.kind === "DAILY_FLASH")} documents={mine.some((m) => m.kind === "DOCUMENTS")} emailOn={on} />
      </section>

      {isAdmin ? (
        <section className="rounded-lg border border-zinc-200 bg-white p-4 lg:col-span-2 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="mb-3 text-sm font-semibold">Recent emails</h2>
          {recent.length === 0 ? (
            <p className="text-sm text-zinc-500">No emails yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-zinc-500">
                  <tr>
                    <th className="py-1 pr-3 font-medium">When</th>
                    <th className="py-1 pr-3 font-medium">What</th>
                    <th className="py-1 pr-3 font-medium">To</th>
                    <th className="py-1 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((e) => (
                    <tr key={e.id} className="border-t border-zinc-100 align-top dark:border-zinc-900">
                      <td className="py-1.5 pr-3 whitespace-nowrap text-zinc-500">{e.createdAt.toLocaleString("en-US")}</td>
                      <td className="py-1.5 pr-3">{emailKindLabel(e.kind)}</td>
                      <td className="py-1.5 pr-3">{e.to.join(", ")}</td>
                      <td className="py-1.5">
                        {e.sentAt ? (
                          <span className="text-green-700 dark:text-green-400">Sent</span>
                        ) : (
                          <span className="text-red-700 dark:text-red-400">Not sent{e.error ? `: ${e.error}` : ""}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
