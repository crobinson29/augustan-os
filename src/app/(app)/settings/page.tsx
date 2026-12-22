import { Suspense } from "react";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { chartTemplates } from "@/modules/finance/chart-templates";
import { db } from "@/lib/db";
import { hasRole, roleLabels } from "@/lib/roles";
import { requireMember } from "@/lib/session";
import { emailConfigured } from "@/lib/email";
import { AddMemberForm, PasswordLinkButton } from "./add-member-form";
import { SettingsTabs } from "./settings-tabs";
import {
  AddCompanyForm,
  AddShopForm,
  EditCompanyForm,
  EditShopForm,
  MemberRoleForm,
  RenameOrganizationForm,
  RestoreShopButton,
} from "./organization-forms";

export default function SettingsPage() {
  return (
    <>
      <PageHeader
        title="Settings"
        description="Your organization, its companies, members and permissions."
      />
      <SettingsTabs active="organization" />
      <Suspense fallback={<p className="mt-6 text-sm text-zinc-500">Loading…</p>}>
        <OrganizationOverview />
      </Suspense>
    </>
  );
}

async function OrganizationOverview() {
  // Only ever the signed-in user's own organization.
  const { organization, role, user } = await requireMember();
  const emailOn = emailConfigured();
  const canSeeAudit = hasRole(role, "ADMIN");
  const isAdmin = hasRole(role, "ADMIN");
  const isOwner = hasRole(role, "OWNER");

  const org = await db.organization.findUnique({
    where: { id: organization.id },
    include: {
      entities: {
        where: { archivedAt: null },
        orderBy: { name: "asc" },
        include: { locations: { orderBy: [{ code: "asc" }, { name: "asc" }] } },
      },
      memberships: {
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      },
      // The audit trail is for admins and owners: others get no rows.
      auditLogs: {
        orderBy: { createdAt: "desc" },
        take: canSeeAudit ? 8 : 0,
        include: { actor: { select: { name: true } } },
      },
    },
  });
  if (!org) notFound();

  return (
    <div className="mt-4 grid gap-6 lg:grid-cols-2">
      <Card title="Organization">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
          <dt className="text-zinc-500">Name</dt>
          <dd>{org.name}</dd>
          <dt className="text-zinc-500">Report currency</dt>
          <dd>{org.baseCurrency}</dd>
        </dl>
        {isOwner ? <RenameOrganizationForm name={org.name} /> : null}
      </Card>

      <Card title="Members">
        <ul className="text-sm">
          {org.memberships.map((m) => (
            <li key={m.id} className="flex justify-between gap-3 py-1">
              <span>
                {m.user.name}
                <span className="block text-xs text-zinc-500">{m.user.email}</span>
              </span>
              <span className="text-right text-zinc-500">
                {roleLabels[m.role]}
                {emailOn && hasRole(role, "ADMIN") && m.userId !== user.id && (m.role !== "OWNER" || hasRole(role, "OWNER")) ? (
                  <PasswordLinkButton membershipId={m.id} />
                ) : null}
                {isAdmin && m.userId !== user.id && (m.role !== "OWNER" || isOwner) ? (
                  <MemberRoleForm membershipId={m.id} name={m.user.name} role={m.role} canMakeOwner={isOwner} />
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        {hasRole(role, "ADMIN") ? <AddMemberForm canAddOwner={hasRole(role, "OWNER")} emailOn={emailOn} /> : null}
      </Card>

      <Card title="Companies and locations">
        {org.entities.map((entity) => (
          <div key={entity.id} className="mb-4 text-sm">
            <p className="font-medium">
              {entity.legalName ?? entity.name}{" "}
              <span className="font-normal text-zinc-500">· {entity.currency}</span>
            </p>
            {isAdmin ? <EditCompanyForm id={entity.id} name={entity.name} legalName={entity.legalName} /> : null}
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {entity.locations.filter((loc) => !loc.archivedAt).map((loc) => (
                <li key={loc.id} className="rounded bg-zinc-100 px-2 py-1 dark:bg-zinc-800">
                  {loc.code ? <span className="text-zinc-500">{loc.code} </span> : null}
                  {loc.name}
                  {isAdmin ? <EditShopForm entityId={entity.id} id={loc.id} name={loc.name} code={loc.code} /> : null}
                </li>
              ))}
            </ul>
            {isAdmin ? <AddShopForm entityId={entity.id} /> : null}
            {entity.locations.some((loc) => loc.archivedAt) ? (
              <div className="mt-2 text-xs text-zinc-500">
                Archived:{" "}
                {entity.locations.filter((loc) => loc.archivedAt).map((loc) => (
                  <span key={loc.id} className="mr-3 inline-flex items-center gap-1">
                    {loc.name}
                    {isAdmin ? <RestoreShopButton id={loc.id} /> : null}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        {isAdmin ? (
          <AddCompanyForm templates={Object.values(chartTemplates).map((t) => ({ id: t.id, name: t.name }))} />
        ) : null}
      </Card>

      {canSeeAudit ? (
        <Card title="Recent changes (audit trail)">
          <ul className="text-sm">
            {org.auditLogs.map((log) => (
              <li key={log.id} className="flex justify-between gap-4 py-1">
                <span>
                  {log.action} {log.objectType}
                  <span className="text-zinc-500"> by {log.actor?.name ?? "system"}</span>
                </span>
                <span className="text-zinc-500">{log.createdAt.toLocaleString("en-US")}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="mb-3 text-sm font-semibold text-zinc-900 dark:text-zinc-100">{title}</h2>
      {children}
    </section>
  );
}
