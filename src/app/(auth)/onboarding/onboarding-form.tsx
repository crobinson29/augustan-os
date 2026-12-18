"use client";

import { useActionState } from "react";
import { Field, FormError, SubmitButton, inputClass } from "@/components/form";
import { createOrganization, type OnboardingState } from "./actions";

const currencies = ["USD", "CAD", "EUR", "GBP", "AUD", "MXN", "JPY"];

export function OnboardingForm() {
  const [state, formAction, pending] = useActionState<OnboardingState, FormData>(
    createOrganization,
    {},
  );

  return (
    <form action={formAction} className="mt-4 flex flex-col gap-4">
      <FormError message={state.error} />
      <Field label="Organization name" hint="Your whole business or group.">
        <input name="organizationName" required maxLength={100} className={inputClass} />
      </Field>
      <Field label="Company (legal entity) name" hint="Leave empty to use the organization name.">
        <input name="companyName" maxLength={100} className={inputClass} />
      </Field>
      <Field label="Currency">
        <select name="currency" defaultValue="USD" className={inputClass}>
          {currencies.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Field label="Locations (optional)" hint="One per line, e.g. each shop.">
        <textarea name="locations" rows={4} className={inputClass} />
      </Field>
      <SubmitButton pending={pending}>{pending ? "Setting up…" : "Continue"}</SubmitButton>
    </form>
  );
}
