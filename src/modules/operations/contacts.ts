/** Customers and vendors: reading and checking the contact form. No database here. */

export type ContactValues = {
  name: string;
  isCustomer: boolean;
  isVendor: boolean;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  paymentTermsDays: number;
  /** Account code new bills from this vendor start with, e.g. "5000". */
  defaultAccountCode: string | null;
  /** Vendors paid for services: on the yearly 1099 list. */
  is1099: boolean;
  w9OnFile: boolean;
};

export type ContactFormText = {
  name: string;
  isCustomer: boolean;
  isVendor: boolean;
  email: string;
  phone: string;
  address: string;
  notes: string;
  paymentTermsDays: string;
  defaultAccountCode?: string;
  is1099?: boolean;
  w9OnFile?: boolean;
};

/** Checks the form; returns the clean values or the first problem in plain words. */
export function readContact(input: ContactFormText): { values: ContactValues } | { error: string } {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 120) return { error: "Enter a name (2 to 120 characters)." };
  if (!input.isCustomer && !input.isVendor) return { error: "Tick customer, vendor, or both." };
  const email = input.email.trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right." };
  const phone = input.phone.trim();
  if (phone.length > 40) return { error: "The phone number is too long." };
  const address = input.address.trim().replace(/\r\n/g, "\n");
  if (address.length > 400) return { error: "The address is too long (400 characters at most)." };
  const notes = input.notes.trim();
  if (notes.length > 2000) return { error: "The notes are too long (2,000 characters at most)." };
  const termsText = input.paymentTermsDays.trim() || "30";
  if (!/^\d{1,3}$/.test(termsText) || Number(termsText) > 365) return { error: "Payment terms: enter a number of days, 0 to 365." };
  const code = (input.defaultAccountCode ?? "").trim();
  if (code && !/^[0-9A-Za-z.-]{1,20}$/.test(code)) return { error: "Default account: enter an account number such as 5000." };
  return {
    values: {
      name,
      isCustomer: input.isCustomer,
      isVendor: input.isVendor,
      email: email || null,
      phone: phone || null,
      address: address || null,
      notes: notes || null,
      paymentTermsDays: Number(termsText),
      defaultAccountCode: input.isVendor && code ? code : null,
      is1099: input.isVendor && Boolean(input.is1099),
      w9OnFile: input.isVendor && Boolean(input.w9OnFile),
    },
  };
}

/** "Customer", "Vendor" or "Customer & vendor". */
export function contactRole(c: { isCustomer: boolean; isVendor: boolean }): string {
  return c.isCustomer && c.isVendor ? "Customer & vendor" : c.isCustomer ? "Customer" : "Vendor";
}
