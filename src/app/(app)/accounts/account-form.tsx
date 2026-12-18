"use client";

import { useActionState } from "react";
import { Field, FormError, SubmitButton, inputClass } from "@/components/form";
import type { AccountGroup } from "@/generated/prisma/enums";
import {
  accountGroupLabels,
  accountGroups,
  accountTypeLabels,
  accountTypes,
} from "@/modules/finance/accounts";
import { createAccount, updateAccount, type AccountFormState } from "./actions";

type Props =
  | { mode: "create"; entityId: string; account?: undefined }
  | {
      mode: "edit";
      entityId?: undefined;
      account: {
        id: string;
        code: string;
        name: string;
        group: AccountGroup;
        description: string | null;
        isSystem: boolean;
      };
    };

/** Form for adding a new account or editing an existing one. */
export function AccountForm(props: Props) {
  const action = props.mode === "create" ? createAccount : updateAccount;
  const [state, formAction, pending] = useActionState<AccountFormState, FormData>(action, {});
  const account = props.account;
  // After an error, show what the user typed; otherwise the saved account (or blank).
  const values = state.values ?? {
    code: account?.code ?? "",
    name: account?.name ?? "",
    group: account?.group ?? "OPERATING_EXPENSE",
    description: account?.description ?? "",
  };

  return (
    // The key re-creates the fields whenever the values to show change.
    <form
      key={JSON.stringify(state.values ?? null)}
      action={formAction}
      className="grid gap-4 sm:grid-cols-[8rem_1fr_14rem]"
    >
      {props.mode === "create" ? (
        <input type="hidden" name="entityId" value={props.entityId} />
      ) : (
        <input type="hidden" name="accountId" value={account?.id} />
      )}
      <div className="sm:col-span-3">
        <FormError message={state.error} />
        {state.saved ? (
          <p role="status" className="text-sm text-green-700 dark:text-green-400">
            Account added.
          </p>
        ) : null}
      </div>
      <Field label="Code" hint="4–6 digits">
        <input
          name="code"
          required
          inputMode="numeric"
          pattern="\d{4,6}"
          defaultValue={values.code}
          readOnly={account?.isSystem}
          className={inputClass}
        />
      </Field>
      <Field label="Name">
        <input name="name" required maxLength={80} defaultValue={values.name} className={inputClass} />
      </Field>
      <Field label="Group">
        <select
          name="group"
          required
          defaultValue={values.group}
          className={inputClass}
        >
          {accountTypes.map((type) => (
            <optgroup key={type} label={accountTypeLabels[type]}>
              {accountGroups[type].map((group) => (
                <option key={group} value={group}>
                  {accountGroupLabels[group]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      <div className="sm:col-span-3">
        <Field label="Description (optional)">
          <input
            name="description"
            maxLength={300}
            defaultValue={values.description}
            className={inputClass}
          />
        </Field>
      </div>
      <div className="sm:col-span-3 sm:w-48">
        <SubmitButton pending={pending}>
          {pending ? "Saving…" : props.mode === "create" ? "Add account" : "Save changes"}
        </SubmitButton>
      </div>
    </form>
  );
}
