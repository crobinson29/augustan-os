import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { appKey, open, seal } from "@/lib/secret-box";
import type { MemberContext } from "@/lib/session";
import { StripeClient, StripeError } from "@/modules/billing/stripe-client";
import { isCashAccount } from "@/modules/finance/reports";
import { PostingError, postEntry } from "@/modules/finance/post-entry";
import { siteOrigin } from "@/modules/scheduling/staff-auth-data";
import { balanceDue, formatInvoiceNumber } from "./invoices";
import { recordPayment } from "./invoice-posting";
import { CARD_FEES_CODE, checkoutParams, CLEARING_ACCOUNT, isPayToken, newPayToken, paymentDay, readCheckout, readStripeKey, stripeFee } from "./pay-links";

// The database side of invoice pay links (rules in pay-links.ts). Every staff function checks the
// company or invoice belongs to the signed-in organization; the public ones find the invoice by
// its pay link code only. The Stripe key is only ever read here.

const PURPOSE = "invoice-pay-stripe";
const context = (organizationId: string, entityId: string) => `${organizationId}:${entityId}`;
const dayText = (d: Date) => d.toISOString().slice(0, 10);

function clientFor(settings: { credentials: string }, organizationId: string, entityId: string): StripeClient | null {
  const plain = open(settings.credentials, appKey(PURPOSE), context(organizationId, entityId));
  if (!plain) return null;
  const { key } = JSON.parse(plain) as { key: string };
  return new StripeClient(key);
}

/** What Settings shows about a company's connection (never the key). */
export async function payConnection(organizationId: string, entityId: string) {
  const s = await db.invoicePaySettings.findFirst({
    where: { entityId, entity: { organizationId } },
    select: { keyHint: true, live: true, updatedAt: true, depositAccount: { select: { id: true, code: true, name: true } } },
  });
  return s;
}

/** Connects (or changes) a company's Stripe account: checks the key with Stripe first. Admins and owners. */
export async function savePayConnection(ctx: MemberContext, entityId: string, typedKey: string, depositAccountId: string): Promise<{ error: string } | { done: string }> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { id: true } });
  if (!entity) return { error: "Company not found." };
  const existing = await db.invoicePaySettings.findUnique({ where: { entityId } });
  let sealed = existing?.credentials ?? null;
  let hint = existing?.keyHint ?? "";
  let live = existing?.live ?? false;
  if (typedKey.trim()) {
    const read = readStripeKey(typedKey);
    if ("error" in read) return { error: read.error };
    try {
      await new StripeClient(read.key).listCheckoutSessions();
    } catch (e) {
      if (e instanceof StripeError) return { error: `Stripe refused the key: ${e.message} (a restricted key needs Checkout Sessions: write and PaymentIntents: read).` };
      return { error: "Couldn't reach Stripe. Try again in a minute." };
    }
    sealed = seal(JSON.stringify({ key: read.key }), appKey(PURPOSE), context(ctx.organization.id, entityId));
    hint = read.hint;
    live = read.live;
  }
  if (!sealed) return { error: "Paste the Stripe secret key." };

  const done = await db.$transaction(async (tx) => {
    let account = depositAccountId
      ? await tx.ledgerAccount.findFirst({ where: { id: depositAccountId, entityId, archivedAt: null }, select: { id: true, code: true, type: true } })
      : await tx.ledgerAccount.findFirst({ where: { entityId, code: CLEARING_ACCOUNT.code }, select: { id: true, code: true, type: true } });
    if (depositAccountId && (!account || !isCashAccount(account.code, account.type))) return { error: "Choose a bank or cash account (1000–1099)." } as const;
    if (!account) {
      account = await tx.ledgerAccount.create({
        data: { entityId, ...CLEARING_ACCOUNT, type: "ASSET", group: "CURRENT_ASSET", description: "Card payments on invoices, until Stripe pays them out to the bank." },
        select: { id: true, code: true, type: true },
      });
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "LedgerAccount", objectId: account.id, after: { ...CLEARING_ACCOUNT, why: "online invoice payments" } });
    }
    const row = await tx.invoicePaySettings.upsert({
      where: { entityId },
      create: { entityId, credentials: sealed, keyHint: hint, live, depositAccountId: account.id },
      update: { credentials: sealed, keyHint: hint, live, depositAccountId: account.id },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: existing ? "update" : "create",
      objectType: "InvoicePaySettings",
      objectId: row.id,
      after: { keyHint: hint, live, depositAccount: account.code, keyChanged: Boolean(typedKey.trim()) },
    });
    return { done: existing ? "Online payments updated." : `Connected. ${live ? "Live key: customers pay real money." : "Test key: no real money moves."}` } as const;
  });
  return done;
}

export async function removePayConnection(ctx: MemberContext, entityId: string) {
  const row = await db.invoicePaySettings.findFirst({ where: { entityId, entity: { organizationId: ctx.organization.id } } });
  if (!row) return;
  await db.$transaction(async (tx) => {
    await tx.invoicePaySettings.delete({ where: { id: row.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "InvoicePaySettings", objectId: row.id, before: { keyHint: row.keyHint, live: row.live } });
  });
}

/** The invoice's pay link code, made the first time (members; open invoices of a connected company). */
export async function makePayLink(ctx: MemberContext, invoiceId: string): Promise<{ error: string } | { token: string }> {
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, kind: "INVOICE", entity: { organizationId: ctx.organization.id } },
    select: { id: true, status: true, payToken: true, entity: { select: { invoicePaySettings: { select: { id: true } } } } },
  });
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.payToken) return { token: invoice.payToken };
  if (invoice.status !== "OPEN") return { error: "Only a recorded, unpaid invoice can get a pay link." };
  if (!invoice.entity.invoicePaySettings) return { error: "Connect Stripe first: Settings → Connections → Online invoice payments." };
  const token = newPayToken();
  await db.$transaction(async (tx) => {
    const set = await tx.invoice.updateMany({ where: { id: invoice.id, payToken: null }, data: { payToken: token } });
    if (set.count === 1) {
      await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "update", objectType: "Invoice", objectId: invoice.id, after: { payLink: "made" } });
    }
  });
  const now = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id }, select: { payToken: true } });
  return { token: now.payToken! };
}

/** What the public pay page shows: only this invoice, found by its code. */
export async function payPage(token: string) {
  if (!isPayToken(token)) return null;
  const invoice = await db.invoice.findFirst({
    where: { payToken: token, kind: "INVOICE" },
    select: {
      id: true,
      number: true,
      status: true,
      issueDate: true,
      dueDate: true,
      total: true,
      amountPaid: true,
      memo: true,
      contact: { select: { name: true } },
      lines: { orderBy: { position: "asc" }, select: { description: true, amount: true } },
      entity: { select: { name: true, legalName: true, currency: true, organizationId: true, invoicePaySettings: { select: { live: true } } } },
    },
  });
  if (!invoice) return null;
  return {
    number: formatInvoiceNumber("INVOICE", invoice.number),
    status: invoice.status,
    issueDate: dayText(invoice.issueDate),
    dueDate: dayText(invoice.dueDate),
    total: invoice.total,
    paid: invoice.amountPaid,
    due: balanceDue(invoice),
    memo: invoice.memo,
    customer: invoice.contact.name,
    company: invoice.entity.legalName ?? invoice.entity.name,
    currency: invoice.entity.currency,
    lines: invoice.lines,
    canPay: invoice.status === "OPEN" && balanceDue(invoice) > 0n && Boolean(invoice.entity.invoicePaySettings),
    testMode: invoice.entity.invoicePaySettings ? !invoice.entity.invoicePaySettings.live : false,
  };
}

/** Opens Stripe's payment page for the balance due (public: anyone with the link). */
export async function startCheckout(token: string): Promise<{ error: string } | { url: string }> {
  if (!isPayToken(token)) return { error: "This pay link doesn't work." };
  const invoice = await db.invoice.findFirst({
    where: { payToken: token, kind: "INVOICE" },
    include: { contact: { select: { email: true } }, entity: { include: { invoicePaySettings: true } } },
  });
  if (!invoice || !invoice.entity.invoicePaySettings) return { error: "This pay link doesn't work. Ask the business for a new one." };
  const due = balanceDue(invoice);
  if (invoice.status !== "OPEN" || due <= 0n) return { error: "This invoice is already paid." };
  const settings = invoice.entity.invoicePaySettings;
  const client = clientFor(settings, invoice.entity.organizationId, invoice.entityId);
  if (!client) return { error: "Online payment isn't working for this business right now. Ask them to check their settings." };
  const number = formatInvoiceNumber("INVOICE", invoice.number);
  let session: Record<string, unknown>;
  try {
    session = await client.createPaymentSession(
      checkoutParams({
        origin: await siteOrigin(),
        token,
        invoiceId: invoice.id,
        organizationId: invoice.entity.organizationId,
        number,
        companyName: invoice.entity.legalName ?? invoice.entity.name,
        currency: invoice.entity.currency,
        amount: due,
        email: invoice.contact.email,
        now: new Date(),
      }),
    );
  } catch {
    return { error: "Stripe couldn't open the payment page. Try again in a minute." };
  }
  if (typeof session.id !== "string" || typeof session.url !== "string") return { error: "Stripe couldn't open the payment page." };
  await db.invoiceCheckout.create({ data: { invoiceId: invoice.id, sessionId: session.id, amount: due } });
  return { url: session.url };
}

export type CheckOutcome = "recorded" | "open" | "expired" | "review" | "done";

/**
 * Asks Stripe about one payment page and, when it was paid, records the payment on the invoice
 * (once: the row is claimed in the same transaction) and Stripe's fee.
 */
export async function checkCheckout(checkoutId: string): Promise<CheckOutcome> {
  const row = await db.invoiceCheckout.findUnique({
    where: { id: checkoutId },
    include: { invoice: { include: { entity: { include: { invoicePaySettings: true } } } } },
  });
  if (!row || row.status !== "OPEN") return "done";
  const invoice = row.invoice;
  const settings = invoice.entity.invoicePaySettings;
  const client = settings ? clientFor(settings, invoice.entity.organizationId, invoice.entityId) : null;
  if (!settings || !client) return "open";
  let result;
  try {
    result = readCheckout(await client.retrieveCheckoutSession(row.sessionId), invoice.id);
  } catch {
    await db.invoiceCheckout.update({ where: { id: row.id }, data: { checkedAt: new Date() } });
    return "open";
  }
  if ("error" in result) {
    await db.invoiceCheckout.update({ where: { id: row.id }, data: { status: "NEEDS_REVIEW", note: result.error, checkedAt: new Date() } });
    return "review";
  }
  if (result.state === "open") {
    await db.invoiceCheckout.update({ where: { id: row.id }, data: { checkedAt: new Date() } });
    return "open";
  }
  if (result.state === "expired") {
    await db.invoiceCheckout.updateMany({ where: { id: row.id, status: "OPEN" }, data: { status: "EXPIRED", checkedAt: new Date() } });
    return "expired";
  }
  const date = paymentDay(result.paidOn, dayText(invoice.issueDate), dayText(new Date()));
  try {
    const recorded = await db.$transaction(async (tx) => {
      const claim = await tx.invoiceCheckout.updateMany({ where: { id: row.id, status: "OPEN" }, data: { status: "PAID", checkedAt: new Date() } });
      if (claim.count !== 1) return false;
      const payment = await recordPayment(tx, {
        organizationId: invoice.entity.organizationId,
        invoiceId: invoice.id,
        date: new Date(`${date}T00:00:00Z`),
        amount: result.amount,
        accountId: settings.depositAccountId,
        actorId: null,
        source: "ONLINE_PAYMENT",
      });
      await tx.invoiceCheckout.update({ where: { id: row.id }, data: { paymentId: payment.id } });
      return true;
    });
    if (!recorded) return "done";
  } catch (e) {
    if (!(e instanceof PostingError)) throw e;
    await db.invoiceCheckout.updateMany({
      where: { id: row.id, status: "OPEN" },
      data: { status: "NEEDS_REVIEW", note: `Paid ${result.amount} cents on Stripe, but it couldn't be recorded: ${e.message}`, checkedAt: new Date() },
    });
    return "review";
  }
  await recordFee(row.id, row.sessionId, result.paymentIntentId, client, invoice, settings.depositAccountId, date);
  return "recorded";
}

/** Stripe's fee as its own entry: card fees (6300) up, the clearing account down. Skipped when unknown. */
async function recordFee(
  checkoutId: string,
  sessionId: string,
  paymentIntentId: string | null,
  client: StripeClient,
  invoice: { id: string; entityId: string; number: number | null; locationId: string | null; entity: { organizationId: string } },
  depositAccountId: string,
  date: string,
) {
  if (!paymentIntentId) return;
  let fee: bigint | null = null;
  try {
    fee = stripeFee(await client.retrievePaymentIntent(paymentIntentId));
  } catch {
    return;
  }
  if (!fee || fee <= 0n) return;
  const fees = await db.ledgerAccount.findFirst({ where: { entityId: invoice.entityId, code: CARD_FEES_CODE, archivedAt: null }, select: { id: true } });
  if (!fees) return;
  try {
    await db.$transaction(async (tx) => {
      const entry = await postEntry(tx, {
        organizationId: invoice.entity.organizationId,
        entityId: invoice.entityId,
        date: new Date(`${date}T00:00:00Z`),
        memo: `Stripe fee · ${formatInvoiceNumber("INVOICE", invoice.number)} paid online`,
        kind: "MONEY_OUT",
        source: "ONLINE_PAYMENT",
        lines: [
          { accountId: fees.id, locationId: invoice.locationId, debit: fee, credit: 0n, memo: null },
          { accountId: depositAccountId, locationId: invoice.locationId, debit: 0n, credit: fee, memo: null },
        ],
        actorId: null,
        externalRef: `stripe-fee:${sessionId}`,
      });
      await tx.invoiceCheckout.update({ where: { id: checkoutId }, data: { feeEntryId: entry.id } });
    });
  } catch {
    // Already recorded, or a closed month: the fee shows on Stripe's payout instead.
  }
}

/** "Check for payment" on an invoice (members): every open payment page of it. */
export async function checkInvoicePayments(ctx: MemberContext, invoiceId: string): Promise<{ error: string } | { outcomes: CheckOutcome[] }> {
  const invoice = await db.invoice.findFirst({ where: { id: invoiceId, entity: { organizationId: ctx.organization.id } }, select: { id: true } });
  if (!invoice) return { error: "Invoice not found." };
  const rows = await db.invoiceCheckout.findMany({ where: { invoiceId, status: "OPEN" }, select: { id: true } });
  const outcomes: CheckOutcome[] = [];
  for (const r of rows) outcomes.push(await checkCheckout(r.id));
  return { outcomes };
}

/** The pay page after Stripe sends the customer back: checks that one session (it must be this invoice's). */
export async function checkReturn(token: string, sessionId: string): Promise<CheckOutcome | null> {
  if (!isPayToken(token) || !/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) return null;
  const row = await db.invoiceCheckout.findFirst({ where: { sessionId, invoice: { payToken: token } }, select: { id: true, status: true } });
  if (!row) return null;
  if (row.status === "PAID") return "recorded";
  return checkCheckout(row.id);
}

/** Nightly: payment pages opened in the last 3 days and still open. */
export async function checkOpenCheckouts(now: Date): Promise<{ checked: number; recorded: number }> {
  const rows = await db.invoiceCheckout.findMany({ where: { status: "OPEN", createdAt: { gte: new Date(now.getTime() - 3 * 86_400_000) } }, select: { id: true }, take: 200 });
  let recorded = 0;
  for (const r of rows) if ((await checkCheckout(r.id)) === "recorded") recorded++;
  return { checked: rows.length, recorded };
}

/** The invoice page's online payment section: link, connection and payment pages. */
export async function invoicePayInfo(organizationId: string, invoiceId: string) {
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, entity: { organizationId } },
    select: {
      payToken: true,
      entity: { select: { invoicePaySettings: { select: { live: true } } } },
      checkouts: { orderBy: { createdAt: "desc" }, take: 10, select: { id: true, amount: true, status: true, note: true, createdAt: true, paymentId: true } },
    },
  });
  if (!invoice) return null;
  return {
    connected: Boolean(invoice.entity.invoicePaySettings),
    live: invoice.entity.invoicePaySettings?.live ?? false,
    url: invoice.payToken ? `${await siteOrigin()}/pay/${invoice.payToken}` : null,
    checkouts: invoice.checkouts,
  };
}

