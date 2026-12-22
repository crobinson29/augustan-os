"use client";

import { useActionState } from "react";
import { FormError, inputClass } from "@/components/form";
import {
  changeMember,
  renameOrganization,
  saveCompany,
  saveShop,
  setShopArchived,
  type OrgFormState,
} from "./organization-actions";

const smallButton =
  "rounded-md border border-line px-2.5 py-1 text-xs font-medium text-ink hover:bg-zinc-100 disabled:opacity-50 dark:hover:bg-zinc-800";
const primaryButton = "rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50";

function Done({ state }: { state: OrgFormState }) {
  if (state.error) return <FormError message={state.error} />;
  if (state.done) return <p role="status" className="text-xs text-good">{state.done}</p>;
  return null;
}

/** A small "Edit" drop-down so the overview stays readable. */
function EditBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-medium text-accent">{label}</summary>
      <div className="mt-2 rounded-md border border-line p-3">{children}</div>
    </details>
  );
}

export function RenameOrganizationForm({ name }: { name: string }) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(renameOrganization, {});
  return (
    <EditBox label="Rename">
      <form action={action} className="grid gap-2">
        <label className="text-sm">
          <span className="font-medium">Organization name</span>
          <input name="name" required maxLength={100} defaultValue={name} className={inputClass} />
        </label>
        <div><button disabled={pending} className={primaryButton}>Save</button></div>
        <Done state={state} />
      </form>
    </EditBox>
  );
}

export function EditCompanyForm({ id, name, legalName }: { id: string; name: string; legalName: string | null }) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(saveCompany, {});
  return (
    <EditBox label="Edit company">
      <form action={action} className="grid gap-2 sm:grid-cols-2">
        <input type="hidden" name="id" value={id} />
        <label className="text-sm">
          <span className="font-medium">Name</span>
          <input name="name" required maxLength={100} defaultValue={name} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="font-medium">Legal name (optional)</span>
          <input name="legalName" maxLength={100} defaultValue={legalName ?? ""} className={inputClass} />
        </label>
        <div className="sm:col-span-2"><button disabled={pending} className={primaryButton}>Save</button></div>
        <div className="sm:col-span-2"><Done state={state} /></div>
      </form>
    </EditBox>
  );
}

export function AddCompanyForm({ templates }: { templates: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(saveCompany, {});
  return (
    <EditBox label="+ Add a company">
      <form key={state.done ?? ""} action={action} className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">
          <span className="font-medium">Company name</span>
          <input name="name" required maxLength={100} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="font-medium">Legal name (optional)</span>
          <input name="legalName" maxLength={100} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="font-medium">Type of business</span>
          <select name="template" className={inputClass}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="font-medium">First shop&apos;s name</span>
          <input name="shop" required maxLength={100} className={inputClass} />
        </label>
        <p className="text-xs text-muted sm:col-span-2">
          It gets its own books and a starter chart of accounts. Its opening balances go on Chart of accounts → Opening balances.
        </p>
        <div className="sm:col-span-2"><button disabled={pending} className={primaryButton}>Add company</button></div>
        <div className="sm:col-span-2"><Done state={state} /></div>
      </form>
    </EditBox>
  );
}

export function EditShopForm({ entityId, id, name, code }: { entityId: string; id: string; name: string; code: string | null }) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(saveShop, {});
  const [archiveState, archiveAction, archiving] = useActionState<OrgFormState, FormData>(setShopArchived, {});
  return (
    <EditBox label="Edit">
      <form action={action} className="grid gap-2">
        <input type="hidden" name="entityId" value={entityId} />
        <input type="hidden" name="id" value={id} />
        <label className="text-sm">
          <span className="font-medium">Name</span>
          <input name="name" required maxLength={100} defaultValue={name} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="font-medium">Code</span>
          <input name="code" maxLength={10} defaultValue={code ?? ""} className={inputClass} />
        </label>
        <div><button disabled={pending} className={primaryButton}>Save</button></div>
        <Done state={state} />
      </form>
      <form
        action={archiveAction}
        className="mt-3 border-t border-line pt-3"
        onSubmit={(e) => {
          if (!confirm(`Archive ${name}? It disappears from lists and pickers; its history stays in every report.`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="archive" value="1" />
        <button disabled={archiving} className={smallButton}>Archive this shop</button>
        <div className="mt-2"><Done state={archiveState} /></div>
      </form>
    </EditBox>
  );
}

export function RestoreShopButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(setShopArchived, {});
  return (
    <form action={action} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archive" value="0" />
      <button disabled={pending} className={smallButton}>Bring back</button>
      <Done state={state} />
    </form>
  );
}

export function AddShopForm({ entityId }: { entityId: string }) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(saveShop, {});
  return (
    <EditBox label="+ Add a shop">
      <form key={state.done ?? ""} action={action} className="grid gap-2 sm:grid-cols-[1fr_6rem]">
        <input type="hidden" name="entityId" value={entityId} />
        <label className="text-sm">
          <span className="font-medium">Name</span>
          <input name="name" required maxLength={100} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="font-medium">Code</span>
          <input name="code" maxLength={10} placeholder="S5" className={inputClass} />
        </label>
        <div className="sm:col-span-2"><button disabled={pending} className={primaryButton}>Add shop</button></div>
        <div className="sm:col-span-2"><Done state={state} /></div>
      </form>
    </EditBox>
  );
}

export function MemberRoleForm({
  membershipId,
  name,
  role,
  canMakeOwner,
}: {
  membershipId: string;
  name: string;
  role: string;
  canMakeOwner: boolean;
}) {
  const [state, action, pending] = useActionState<OrgFormState, FormData>(changeMember, {});
  const options = [
    { value: "VIEWER", label: "Viewer" },
    { value: "MEMBER", label: "Member" },
    { value: "ADMIN", label: "Admin" },
    ...(canMakeOwner ? [{ value: "OWNER", label: "Owner" }] : []),
  ];
  return (
    <EditBox label="Change role or remove">
      <form
        action={action}
        className="flex flex-wrap items-end gap-2 text-left"
        onSubmit={(e) => {
          const choice = new FormData(e.currentTarget).get("role");
          if (choice === "remove" && !confirm(`Remove ${name} from the organization? They lose access at once; their past work stays.`)) {
            e.preventDefault();
          }
        }}
      >
        <input type="hidden" name="membershipId" value={membershipId} />
        <label className="text-sm">
          <span className="sr-only">Role for {name}</span>
          <select name="role" defaultValue={role} className={inputClass}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
            <option value="remove">Remove from the organization</option>
          </select>
        </label>
        <button disabled={pending} className={primaryButton}>Save</button>
        <div className="w-full"><Done state={state} /></div>
      </form>
    </EditBox>
  );
}
