import { PageHeader } from "@/components/page-header";
import { ChangePasswordForm } from "./change-password-form";

export default function AccountPage() {
  return (
    <>
      <PageHeader title="Change password" description="Use at least 12 characters with a mix of letters, numbers and symbols, or a longer passphrase. Signing in elsewhere will need the new password." />
      <div className="mt-6 max-w-md">
        <ChangePasswordForm />
      </div>
    </>
  );
}
