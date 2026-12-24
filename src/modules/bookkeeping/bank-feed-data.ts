import "server-only";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { appKey, open, seal } from "@/lib/secret-box";
import type { MemberContext } from "@/lib/session";
import {
  type AccessUrl,
  type AccountSet,
  accountsUrl,
  basicAuth,
  clean,
  feedRef,
  fetchRange,
  mappingProblem,
  queueable,
  pendingSummary,
  readAccessUrl,
  readAccountSet,
  readSetupToken,
  statusProblem,
} from "./bank-feed";

// The database and network side of the SimpleFIN bank feed (rules in bank-feed.ts). The Access URL is only
// ever opened here, and only sent to SimpleFIN. Every staff function checks the company belongs to the
// signed-in organization. Transactions go to the Review queue as waiting lines: nothing is posted.

const PURPOSE = "bank-feed-simplefin";
const context = (organizationId: string, entityId: string) => `${organizationId}:${entityId}`;
const production = () => process.env.NODE_ENV === "production";
const TIMEOUT_MS = 25_000;
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const day = (s: string) => new Date(`${s}T00:00:00Z`);

class FeedError extends Error {}

async function simplefin(url: string, init: RequestInit): Promise<Response> {
  try {
    // redirect "error": an answer pointing elsewhere is refused, so the credentials never leave SimpleFIN.
    return await fetch(url, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new FeedError("Couldn't reach SimpleFIN. Try again in a minute.");
  }
}

async function fetchAccounts(access: AccessUrl, range: Parameters<typeof accountsUrl>[1]): Promise<AccountSet> {
  const res = await simplefin(accountsUrl(access, range), { headers: { Authorization: basicAuth(access), Accept: "application/json" } });
  if (!res.ok) throw new FeedError(statusProblem(res.status, false));
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new FeedError("SimpleFIN's answer wasn't understood.");
  }
  const set = readAccountSet(json);
  if ("error" in set) throw new FeedError(set.error);
  return set;
}

function accessFor(row: { credentials: string }, organizationId: string, entityId: string): AccessUrl | null {
  const plain = open(row.credentials, appKey(PURPOSE), context(organizationId, entityId));
  if (!plain) return null;
  return readAccessUrl((JSON.parse(plain) as { url: string }).url, production());
}

/** Saves (adds or refreshes) what SimpleFIN says about each account: name, bank, balance; and, after a fetch with transactions
 * (`currency` given), what is pending at the bank. */
async function saveAccounts(connectionId: string, set: AccountSet, currency?: string) {
  for (const a of set.accounts) {
    const pending = currency ? pendingSummary(a, currency) : null;
    const data = {
      ...(pending
        ? { pendingCount: pending.count, pendingTotal: pending.total, pendingItems: pending.items, pendingAt: new Date() }
        : {}),
      name: a.name,
      orgName: a.orgName,
      currency: a.currency,
      balance: a.balance,
      availableBalance: a.availableBalance,
      balanceDate: a.balanceDate ? day(a.balanceDate) : null,
      lastSeenAt: new Date(),
    };
    await db.bankFeedAccount.upsert({
      where: { connectionId_externalId: { connectionId, externalId: a.id } },
      create: { connectionId, externalId: a.id, ...data },
      update: data,
    });
  }
}

/** What Settings and the Review queue show (never the Access URL). */
export async function bankFeedFor(organizationId: string, entityId: string) {
  return db.bankFeedConnection.findFirst({
    where: { entityId, entity: { organizationId } },
    select: {
      id: true,
      host: true,
      lastSuccessAt: true,
      lastThrough: true,
      lastError: true,
      lastErrorAt: true,
      lastMessages: true,
      createdAt: true,
      accounts: {
        orderBy: [{ orgName: "asc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          orgName: true,
          currency: true,
          balance: true,
          balanceDate: true,
          pendingCount: true,
          pendingTotal: true,
          pendingItems: true,
          pendingAt: true,
          ledgerAccount: { select: { id: true, code: true, name: true } },
        },
      },
    },
  });
}

/** Claims a Setup Token (admins and owners): the Access URL is sealed, then the accounts are listed. */
export async function connectBankFeed(ctx: MemberContext, entityId: string, tokenText: string): Promise<{ error: string } | { done: string }> {
  const entity = await db.entity.findFirst({ where: { id: entityId, organizationId: ctx.organization.id }, select: { id: true } });
  if (!entity) return { error: "Company not found." };
  const token = readSetupToken(tokenText, production());
  if ("error" in token) return token;
  let access: AccessUrl | null;
  try {
    const res = await simplefin(token.claimUrl, { method: "POST", headers: { "Content-Length": "0" } });
    if (!res.ok) return { error: statusProblem(res.status, true) };
    access = readAccessUrl((await res.text()).trim(), production());
  } catch (e) {
    return { error: e instanceof FeedError ? e.message : "Couldn't reach SimpleFIN. Try again in a minute." };
  }
  if (!access) return { error: "SimpleFIN's answer wasn't an Access URL. Make a new Setup Token and try again." };
  const url = new URL(access.base);
  url.username = access.username;
  url.password = access.password;
  const sealed = seal(JSON.stringify({ url: url.toString() }), appKey(PURPOSE), context(ctx.organization.id, entityId));
  const host = new URL(access.base).host;

  const existing = await db.bankFeedConnection.findUnique({ where: { entityId }, select: { id: true } });
  const row = await db.$transaction(async (tx) => {
    const saved = await tx.bankFeedConnection.upsert({
      where: { entityId },
      create: { entityId, credentials: sealed, host, createdById: ctx.user.id },
      update: { credentials: sealed, host, lastError: null, lastErrorAt: null, lastMessages: [] },
    });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: existing ? "update" : "create",
      objectType: "BankFeedConnection",
      objectId: saved.id,
      after: { provider: "SimpleFIN", host },
    });
    return saved;
  });
  try {
    const set = await fetchAccounts(access, "balances");
    await saveAccounts(row.id, set);
    return { done: `Connected. SimpleFIN shows ${set.accounts.length} account${set.accounts.length === 1 ? "" : "s"}: match each to an account in your books below.` };
  } catch (e) {
    return { done: `Connected, but the accounts couldn't be listed yet (${e instanceof FeedError ? e.message : "try again"}). Press Fetch now in a minute.` };
  }
}

/** Matches a SimpleFIN account to a bank, cash or card account in the books, or unmatches it (admins and owners). */
export async function mapFeedAccount(ctx: MemberContext, entityId: string, feedAccountId: string, ledgerAccountId: string | null): Promise<{ error: string } | { done: string }> {
  const feed = await db.bankFeedAccount.findFirst({
    where: { id: feedAccountId, connection: { entityId, entity: { organizationId: ctx.organization.id } } },
    select: { id: true, name: true, ledgerAccountId: true },
  });
  if (!feed) return { error: "Account not found." };
  let ledger: { id: string; code: string; name: string } | null = null;
  if (ledgerAccountId) {
    ledger = await db.ledgerAccount.findFirst({ where: { id: ledgerAccountId, entityId, archivedAt: null }, select: { id: true, code: true, name: true } });
    if (!ledger) return { error: "Choose an account of this company." };
    const taken = await db.bankFeedAccount.findFirst({ where: { ledgerAccountId: ledger.id, id: { not: feed.id } }, select: { name: true } });
    const problem = mappingProblem(ledger.code, taken?.name ?? null);
    if (problem) return { error: problem };
  }
  await db.$transaction(async (tx) => {
    await tx.bankFeedAccount.update({ where: { id: feed.id }, data: { ledgerAccountId: ledger?.id ?? null } });
    await recordAudit(tx, {
      organizationId: ctx.organization.id,
      actorId: ctx.user.id,
      action: "update",
      objectType: "BankFeedAccount",
      objectId: feed.id,
      before: { ledgerAccountId: feed.ledgerAccountId },
      after: { account: feed.name, ledgerAccount: ledger ? `${ledger.code} ${ledger.name}` : null },
    });
  });
  return { done: ledger ? `${feed.name} now goes to ${ledger.code} ${ledger.name}. Press Fetch now to bring in its transactions.` : `${feed.name} is no longer matched.` };
}

export type FeedResult = { added: number; skipped: number; accounts: number; messages: string[] } | { error: string };

/**
 * Fetches new transactions into the Review queue for one company. Lines already queued (same SimpleFIN id)
 * or already in the books are skipped. `actorId` is null for the nightly job.
 */
export async function fetchBankFeed(organizationId: string, entityId: string, actorId: string | null, today: string): Promise<FeedResult> {
  const conn = await db.bankFeedConnection.findFirst({
    where: { entityId, entity: { organizationId } },
    include: { accounts: { where: { ledgerAccountId: { not: null } } }, entity: { select: { currency: true } } },
  });
  if (!conn) return { error: "The bank feed isn't connected for this company." };
  const fail = async (message: string): Promise<FeedResult> => {
    await db.bankFeedConnection.update({ where: { id: conn.id }, data: { lastError: message.slice(0, 500), lastErrorAt: new Date() } });
    return { error: message };
  };
  const access = accessFor(conn, organizationId, entityId);
  if (!access) return fail("The saved SimpleFIN connection can't be opened (the app's secret changed): connect again with a new Setup Token.");
  const range = fetchRange(conn.lastThrough ? dayText(conn.lastThrough) : null, today);
  let set: AccountSet;
  try {
    set = await fetchAccounts(access, range);
  } catch (e) {
    return fail(e instanceof FeedError ? e.message : "The fetch failed: try again later.");
  }
  await saveAccounts(conn.id, set, conn.entity.currency);

  const byExternal = new Map(set.accounts.map((a) => [a.id, a]));
  let added = 0;
  let seen = 0;
  let accounts = 0;
  for (const mapped of conn.accounts) {
    const feed = byExternal.get(mapped.externalId);
    if (!feed || !mapped.ledgerAccountId) continue;
    accounts += 1;
    const accountId = mapped.ledgerAccountId;
    const lines = queueable(feed, conn.entity.currency);
    seen += lines.length;
    if (lines.length === 0) continue;
    const refs = lines.map((t) => feedRef(t.id));
    const inBooks = new Set(
      (await db.journalEntry.findMany({ where: { entityId, externalRef: { in: refs.map((r) => `${accountId}:${r}`) } }, select: { externalRef: true } })).map((e) =>
        e.externalRef!.slice(accountId.length + 1),
      ),
    );
    const fresh = lines.filter((t) => !inBooks.has(feedRef(t.id)));
    const count = await db.$transaction(async (tx) => {
      const r = await tx.importedLine.createMany({
        data: fresh.map((t) => ({
          entityId,
          accountId,
          date: day(t.date),
          description: t.description,
          amount: t.amount,
          ref: feedRef(t.id),
          fileName: "Bank feed",
          importedById: actorId,
        })),
        skipDuplicates: true,
      });
      if (r.count > 0) {
        await recordAudit(tx, {
          organizationId,
          actorId,
          action: "create",
          objectType: "ImportedLine",
          objectId: entityId,
          after: { source: "bank feed", account: mapped.name, lines: r.count, from: range.from, through: range.through },
        });
      }
      return r.count;
    });
    added += count;
  }
  await db.bankFeedConnection.update({
    where: { id: conn.id },
    data: { lastSuccessAt: new Date(), lastThrough: day(range.through), lastError: null, lastErrorAt: null, lastMessages: set.messages.slice(0, 10) },
  });
  return { added, skipped: seen - added, accounts, messages: set.messages };
}

/** The plain-words result of a fetch. */
export function feedSummary(r: FeedResult): string {
  if ("error" in r) return r.error;
  if (r.accounts === 0) return "Fetched, but no SimpleFIN account is matched to an account in your books yet.";
  const main = r.added === 0 ? "No new transactions." : `${r.added} new transaction${r.added === 1 ? "" : "s"} waiting in the Review queue.`;
  return r.messages.length ? `${main} SimpleFIN says: ${r.messages.map((m) => clean(m, 200)).join(" ")}` : main;
}

/** Disconnects (admins and owners): the sealed Access URL and the account list are deleted; queued lines stay. */
export async function disconnectBankFeed(ctx: MemberContext, entityId: string) {
  const row = await db.bankFeedConnection.findFirst({ where: { entityId, entity: { organizationId: ctx.organization.id } }, select: { id: true, host: true } });
  if (!row) return;
  await db.$transaction(async (tx) => {
    await tx.bankFeedConnection.delete({ where: { id: row.id } });
    await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "delete", objectType: "BankFeedConnection", objectId: row.id, before: { provider: "SimpleFIN", host: row.host } });
  });
}

/** The nightly job: every connected company, as long as the time budget lasts. */
export async function fetchAllBankFeeds(today: string, deadline: number, allowed: (organizationId: string) => Promise<boolean>) {
  const rows = await db.bankFeedConnection.findMany({
    where: { entity: { archivedAt: null } },
    orderBy: { lastSuccessAt: { sort: "asc", nulls: "first" } },
    select: { entityId: true, entity: { select: { organizationId: true } } },
  });
  const results: string[] = [];
  for (const r of rows) {
    if (Date.now() > deadline) {
      results.push("Out of time: the rest will be fetched tomorrow.");
      break;
    }
    if (!(await allowed(r.entity.organizationId))) continue;
    const res = await fetchBankFeed(r.entity.organizationId, r.entityId, null, today);
    results.push(`${r.entityId}: ${feedSummary(res)}`);
  }
  return results;
}
