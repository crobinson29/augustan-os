import { saveVendorBankAction } from "@/app/(app)/bills/ach/actions";
import { inputClass } from "@/components/form";
import { vendorBankSummary } from "@/modules/operations/vendor-ach-data";

/** "Bank account for ACH payments" on a vendor's page: last 4 for everyone, entry for owners. Numbers are never sent back. */
export async function VendorBank({ organizationId, contactId, isOwner }: { organizationId: string; contactId: string; isOwner: boolean }) {
  const saved = await vendorBankSummary(organizationId, contactId);
  return (
    <section id="bank-account" className="rounded-[10px] border border-line bg-panel p-5">
      <h2 className="font-semibold">Bank account for ACH payments</h2>
      <p className="mt-1 text-sm text-muted">
        {saved
          ? `${saved.accountType === "SAVINGS" ? "Savings" : "Checking"} account ending ${saved.accountLast4}. Bills paid from a bank account can go in an ACH file from Pay bills.`
          : "None on file: pay this vendor by check. With their account here, paid bills can go in an ACH file for your bank."}
      </p>
      {isOwner ? (
        <>
          <form action={saveVendorBankAction} className="mt-3 flex flex-wrap items-end gap-3 text-sm">
            <input type="hidden" name="contact" value={contactId} />
            <label className="flex flex-col gap-1">
              <span className="font-medium">Routing number</span>
              <input name="routing" inputMode="numeric" autoComplete="off" required className={`${inputClass} w-36`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Account number</span>
              <input name="account" inputMode="numeric" autoComplete="off" required className={`${inputClass} w-48`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Type</span>
              <select name="type" defaultValue={saved?.accountType ?? "CHECKING"} className={`${inputClass} w-32`}>
                <option value="CHECKING">Checking</option>
                <option value="SAVINGS">Savings</option>
              </select>
            </label>
            <button className="rounded-md bg-accent px-3 py-2 font-medium text-white">{saved ? "Replace account" : "Save account"}</button>
          </form>
          <p className="mt-2 text-xs text-muted">Owners only. Take the numbers from the vendor&apos;s letter or voided check, not from an email you didn&apos;t expect. Stored encrypted; only the last 4 show.</p>
          {saved ? (
            <form action={saveVendorBankAction} className="mt-2">
              <input type="hidden" name="contact" value={contactId} />
              <input type="hidden" name="remove" value="1" />
              <button className="text-sm text-bad underline">Remove the account</button>
            </form>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
