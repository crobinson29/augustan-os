import "server-only";
import { createHash } from "node:crypto";
import { auditJson, recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { openSensitive, sealContext, sealSensitive } from "@/lib/sensitive";
import {
  buildAchFile,
  confirmsEnable,
  depositPlan,
  effectiveDateFor,
  fileIdModifier,
  last4,
  readAchCompany,
  readBankAccount,
  readSplit,
  prenoteStatus,
  whyNoLiveFile,
  type AchCompany,
  type AccountType,
  type SavedAccount,
  type SplitRule,
} from "./nacha";
import { dayText, dayValue, todayText } from "./payroll-data";

/**
 * Direct deposit, database side: employees' bank accounts (sealed, owners only), the company's
 * ACH details, the "Direct deposit: Live" switch and the NACHA files made for approved pay runs.
 *
 * SAFETY: a real file (real account numbers) is made only when the company's switch is on, by an
 * owner (`whyNoLiveFile`, checked again inside the transaction that saves the file). Otherwise the
 * file is a TEST file with zeroed account numbers that no bank would pay.
 * Nothing here logs or audits a routing or account number: at most the last 4 digits.
 */

const keys = () => ({ DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY, BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET });
const bankContext = (organizationId: string, employeeId: string, slot: number) => sealContext(organizationId, "employee-bank", `${employeeId}:${slot}`);
const fileContext = (organizationId: string, fileId: string) => sealContext(organizationId, "ach-file", fileId);

export class DirectDepositError extends Error {}

// ─── Employees' bank accounts ───────────────────────────────────────────────

export type BankSummary = { slot: number; accountType: AccountType; last4: string; split: SplitRule | null };

const splitOf = (kind: string | null, value: bigint | null): SplitRule | null =>
  kind === "FIXED" && value !== null ? { kind: "FIXED", cents: value } : kind === "PERCENT" && value !== null ? { kind: "PERCENT", bp: Number(value) } : null;

/** What screens show: type, last 4 and the split. Never the numbers. */
export async function bankSummary(organizationId: string, employeeId: string): Promise<BankSummary[]> {
  const rows = await db.employeeBankAccount.findMany({ where: { organizationId, employeeId }, orderBy: { slot: "asc" } });
  return rows.map((r) => ({ slot: r.slot, accountType: r.accountType, last4: r.accountLast4, split: splitOf(r.splitKind, r.splitValue) }));
}

export type BankForm = {
  routing1: string;
  account1: string;
  type1: string;
  /** "set" adds or keeps a second account (blank numbers keep the saved one); "none" removes it. */
  second: "none" | "set";
  routing2: string;
  account2: string;
  type2: string;
  splitKind: string;
  splitValue: string;
  removeAll: boolean;
};

/**
 * Saves an employee's accounts. Blank routing and account boxes keep the saved account (its type
 * and split can still change). Owners only (checked by the caller). Audited with the last 4 only.
 */
export async function saveBankAccounts(p: { organizationId: string; actorId: string; employeeId: string; form: BankForm }): Promise<string> {
  const { organizationId, actorId, employeeId, form } = p;
  const employee = await db.employee.findFirst({ where: { id: employeeId, entity: { organizationId } }, select: { id: true } });
  if (!employee) throw new DirectDepositError("Employee not found.");
  const saved = await db.employeeBankAccount.findMany({ where: { organizationId, employeeId } });
  const before = saved.map((r) => ({ slot: r.slot, type: r.accountType, last4: r.accountLast4, split: r.splitKind ? `${r.splitKind}:${r.splitValue}` : null }));

  if (form.removeAll) {
    if (saved.length === 0) return "Nothing to remove.";
    await db.$transaction(async (tx) => {
      await tx.employeeBankAccount.deleteMany({ where: { organizationId, employeeId } });
      await recordAudit(tx, { organizationId, actorId, action: "delete", objectType: "EmployeeBankAccount", objectId: employeeId, before: auditJson({ accounts: before }) });
    });
    return "Direct deposit removed: they'll get a paper check.";
  }

  type Plan = { slot: number; type: AccountType; sealed?: string; last4?: string; split: SplitRule | null };
  const plans: Plan[] = [];
  const readSlot = (slot: number, routing: string, account: string, type: string): Plan => {
    const has = saved.find((r) => r.slot === slot);
    if (!routing.trim() && !account.trim()) {
      if (!has) throw new DirectDepositError(slot === 1 ? "Type the routing and account numbers." : "Type the second account's routing and account numbers.");
      if (type !== "CHECKING" && type !== "SAVINGS") throw new DirectDepositError("Choose checking or savings.");
      return { slot, type, split: null };
    }
    const read = readBankAccount({ routing, account, type });
    if ("error" in read) throw new DirectDepositError(slot === 2 ? `Second account: ${read.error}` : read.error);
    return { slot, type: read.type, sealed: sealSensitive(`${read.routing}:${read.account}`, bankContext(organizationId, employeeId, slot), keys()), last4: last4(read.account), split: null };
  };
  plans.push(readSlot(1, form.routing1, form.account1, form.type1));
  if (form.second === "set") {
    const second = readSlot(2, form.routing2, form.account2, form.type2);
    const split = readSplit(form.splitKind, form.splitValue);
    if ("error" in split) throw new DirectDepositError(split.error);
    second.split = split;
    plans.push(second);
  }

  await db.$transaction(async (tx) => {
    for (const plan of plans) {
      const data = {
        accountType: plan.type,
        splitKind: plan.split?.kind ?? null,
        splitValue: plan.split ? (plan.split.kind === "FIXED" ? plan.split.cents : BigInt(plan.split.bp)) : null,
        ...(plan.sealed ? { sealed: plan.sealed, accountLast4: plan.last4!, prenoteSentAt: null } : {}),
      };
      if (plan.sealed) {
        await tx.employeeBankAccount.upsert({
          where: { employeeId_slot: { employeeId, slot: plan.slot } },
          create: { organizationId, employeeId, slot: plan.slot, ...data, sealed: plan.sealed, accountLast4: plan.last4! },
          update: data,
        });
      } else {
        await tx.employeeBankAccount.update({ where: { employeeId_slot: { employeeId, slot: plan.slot } }, data });
      }
    }
    if (form.second !== "set") await tx.employeeBankAccount.deleteMany({ where: { organizationId, employeeId, slot: 2 } });
    const after = await tx.employeeBankAccount.findMany({ where: { organizationId, employeeId }, orderBy: { slot: "asc" } });
    await recordAudit(tx, {
      organizationId,
      actorId,
      action: saved.length ? "update" : "create",
      objectType: "EmployeeBankAccount",
      objectId: employeeId,
      before: auditJson({ accounts: before }),
      after: auditJson({ accounts: after.map((r) => ({ slot: r.slot, type: r.accountType, last4: r.accountLast4, split: r.splitKind ? `${r.splitKind}:${r.splitValue}` : null })), numbersChanged: plans.filter((x) => x.sealed).map((x) => x.slot) }),
    });
  });
  return "Direct deposit saved.";
}

/** Every saved account of some employees, opened. An account that can't be opened (key changed) is left out. */
async function openAccounts(organizationId: string, employeeIds: readonly string[]): Promise<Map<string, SavedAccount[]>> {
  const rows = await db.employeeBankAccount.findMany({ where: { organizationId, employeeId: { in: [...employeeIds] } }, orderBy: { slot: "asc" } });
  const out = new Map<string, SavedAccount[]>();
  for (const r of rows) {
    const plain = openSensitive(r.sealed, bankContext(organizationId, r.employeeId, r.slot), keys());
    if (!plain) continue;
    const [routing, account] = plain.split(":");
    const list = out.get(r.employeeId) ?? [];
    list.push({ slot: r.slot, last4: r.accountLast4, split: splitOf(r.splitKind, r.splitValue), account: { routing, account, type: r.accountType } });
    out.set(r.employeeId, list);
  }
  return out;
}

// ─── Company ACH details and the switch ────────────────────────────────────

export type AchForm = Record<keyof AchCompany, string>;

type SettingsRow = NonNullable<Awaited<ReturnType<typeof db.payrollSettings.findUnique>>>;

export function achFormOf(row: SettingsRow | null): AchForm {
  return {
    companyName: row?.achCompanyName ?? "",
    companyId: row?.achCompanyId ?? "",
    originRouting: row?.achOriginRouting ?? "",
    immediateDestination: row?.achImmediateDestination ?? "",
    destinationName: row?.achDestinationName ?? "",
    immediateOrigin: row?.achImmediateOrigin ?? "",
    originName: row?.achOriginName ?? "",
  };
}

/** The saved ACH details, when complete and valid. */
export function achCompanyOf(row: SettingsRow | null): AchCompany | null {
  const read = readAchCompany(achFormOf(row));
  return "error" in read ? null : read;
}

export async function directDepositSettings(organizationId: string, entityId: string) {
  const row = await db.payrollSettings.findFirst({ where: { entityId, entity: { organizationId } } });
  return { row, live: row?.directDepositLive ?? false, liveAt: row?.directDepositLiveAt ?? null, ach: achFormOf(row), achReady: achCompanyOf(row) !== null };
}

/** Owners only (checked by the caller). Needs the company's payroll settings saved first. */
export async function saveAchSettings(p: { organizationId: string; actorId: string; entityId: string; form: AchForm }): Promise<string> {
  const row = await db.payrollSettings.findFirst({ where: { entityId: p.entityId, entity: { organizationId: p.organizationId } } });
  if (!row) throw new DirectDepositError("Save the payroll settings above first.");
  const read = readAchCompany(p.form);
  if ("error" in read) throw new DirectDepositError(read.error);
  const data = {
    achCompanyName: read.companyName,
    achCompanyId: read.companyId,
    achOriginRouting: read.originRouting,
    achImmediateDestination: read.immediateDestination,
    achDestinationName: read.destinationName,
    achImmediateOrigin: read.immediateOrigin,
    achOriginName: read.originName,
  };
  await db.$transaction(async (tx) => {
    await tx.payrollSettings.update({ where: { id: row.id }, data });
    await recordAudit(tx, {
      organizationId: p.organizationId,
      actorId: p.actorId,
      action: "update",
      objectType: "AchSettings",
      objectId: row.id,
      before: auditJson(achFormOf(row)),
      after: auditJson(data),
    });
  });
  return "ACH details saved.";
}

/**
 * The safety switch. Turning it on needs an owner (checked by the caller) to type ENABLE;
 * turning it off needs nothing typed. Audited either way.
 */
export async function setDirectDepositLive(p: { organizationId: string; actorId: string; entityId: string; on: boolean; typed: string }): Promise<string> {
  const row = await db.payrollSettings.findFirst({ where: { entityId: p.entityId, entity: { organizationId: p.organizationId } } });
  if (!row) throw new DirectDepositError("Save the payroll settings above first.");
  if (p.on && !confirmsEnable(p.typed)) throw new DirectDepositError("Type ENABLE to turn on direct deposit.");
  if (p.on && !achCompanyOf(row)) throw new DirectDepositError("Enter your bank's ACH details first.");
  if (row.directDepositLive === p.on) return p.on ? "Direct deposit is already live." : "Direct deposit is already in trial mode.";
  await db.$transaction(async (tx) => {
    await tx.payrollSettings.update({
      where: { id: row.id },
      data: { directDepositLive: p.on, directDepositLiveAt: p.on ? new Date() : null, directDepositLiveById: p.on ? p.actorId : null },
    });
    await recordAudit(tx, {
      organizationId: p.organizationId,
      actorId: p.actorId,
      action: "update",
      objectType: "DirectDepositSwitch",
      objectId: row.id,
      before: { live: row.directDepositLive },
      after: { live: p.on },
    });
  });
  return p.on ? "Direct deposit is live: real files (pay runs and bill payments by ACH) can now be made." : "Direct deposit is back in trial mode.";
}

// ─── A pay run's deposits ───────────────────────────────────────────────────

async function runFor(organizationId: string, runId: string) {
  return db.payRun.findFirst({
    where: { id: runId, entity: { organizationId } },
    include: {
      entity: { select: { id: true, name: true } },
      lines: {
        include: { employee: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: [{ employee: { lastName: "asc" } }, { employee: { firstName: "asc" } }],
      },
      depositFiles: { orderBy: { createdAt: "desc" }, include: { entries: true } },
    },
  });
}

/** Everything the summary page shows: deposits (last 4 only), paper checks, totals, files made. */
export async function depositPreview(organizationId: string, runId: string, onlyLines?: readonly string[]) {
  const run = await runFor(organizationId, runId);
  if (!run) return null;
  const settings = await directDepositSettings(organizationId, run.entityId);
  const lines = run.lines
    .filter((l) => !onlyLines?.length || onlyLines.includes(l.id))
    .map((l) => ({ lineId: l.id, employeeId: l.employeeId, name: `${l.employee.firstName} ${l.employee.lastName}`, netPay: l.netPay }));
  const accounts = await openAccounts(organizationId, lines.map((l) => l.employeeId));
  const plan = depositPlan(lines, accounts);
  const today = todayText();
  return { run, settings, plan, today, effectiveDate: effectiveDateFor(today) };
}

const ymdOf = (d: Date) => dayText(d);
const hhmm = (d: Date) => d.toISOString().slice(11, 13) + d.toISOString().slice(14, 16);

/**
 * A TEST file: account numbers zeroed, marked TEST-DO-NOT-UPLOAD. Not saved; audited as an export.
 * Any admin or owner who can see payroll may make one (it holds no account numbers).
 */
export async function testDepositFile(p: { organizationId: string; actorId: string; runId: string }) {
  const preview = await depositPreview(p.organizationId, p.runId);
  if (!preview) throw new DirectDepositError("Pay run not found.");
  const { run, settings, plan, today, effectiveDate } = preview;
  if (plan.deposits.length === 0) throw new DirectDepositError("Nobody in this run has a bank account on file.");
  const company = achCompanyOf(settings.row) ?? sampleCompany(run.entity.name);
  const now = new Date();
  const file = buildAchFile({
    live: false,
    company,
    createdDate: today,
    createdTime: hhmm(now),
    fileIdModifier: "A",
    effectiveDate,
    payDate: ymdOf(run.payDate),
    entries: plan.deposits.map((d) => ({ name: d.name, id: d.employeeId.replace(/-/g, "").slice(0, 15), account: d.account, cents: d.cents })),
  });
  await recordAudit(db, {
    organizationId: p.organizationId,
    actorId: p.actorId,
    action: "export",
    objectType: "DirectDepositTestFile",
    objectId: run.id,
    after: auditJson({ entries: file.entryCount, total: file.totalCents, live: false }),
  });
  return file;
}

/** Placeholder company details for a test file before the real ones are entered (valid check digits, no real bank). */
export function sampleCompany(name: string): AchCompany {
  return {
    companyName: name.toUpperCase().slice(0, 16) || "TEST COMPANY",
    companyId: "0000000000",
    originRouting: "011000015",
    immediateDestination: "011000015",
    destinationName: "TEST BANK",
    immediateOrigin: "0000000000",
    originName: name.toUpperCase().slice(0, 23) || "TEST COMPANY",
  };
}

/**
 * A REAL file, saved sealed so it can be downloaded again, with one entry per deposit (last 4
 * only). Locks the run (it can no longer be voided). A second real file for the same run is a
 * re-issue: it needs a reason and can cover only some paychecks (e.g. a returned deposit).
 */
export async function createLiveDepositFile(p: { organizationId: string; actorId: string; isOwner: boolean; runId: string; reissueReason: string | null; lineIds: readonly string[] }) {
  const preview = await depositPreview(p.organizationId, p.runId, p.reissueReason ? p.lineIds : undefined);
  if (!preview) throw new DirectDepositError("Pay run not found.");
  const { run, plan, today, effectiveDate } = preview;
  const reason = p.reissueReason?.trim() || null;

  return db.$transaction(async (tx) => {
    // One file at a time per company, so modifiers and the lock can't race.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ach:${run.entityId}`}))`;
    const settings = await tx.payrollSettings.findUnique({ where: { entityId: run.entityId } });
    const fresh = await tx.payRun.findUniqueOrThrow({ where: { id: run.id }, select: { status: true, directDepositLockedAt: true } });
    const company = achCompanyOf(settings);
    const why = whyNoLiveFile({
      switchOn: settings?.directDepositLive === true,
      isOwner: p.isOwner,
      runStatus: fresh.status,
      achReady: company !== null,
      lockedAlready: fresh.directDepositLockedAt !== null,
      reissueReason: reason,
    });
    if (why || !company) throw new DirectDepositError(why ?? "Enter your bank's ACH details first.");
    if (!fresh.directDepositLockedAt && reason) throw new DirectDepositError("Make the first file before re-issuing.");
    if (plan.deposits.length === 0) throw new DirectDepositError("No deposits to make: nobody chosen has a bank account on file and take-home pay.");

    const sameDay =
      (await tx.directDepositFile.count({ where: { entityId: run.entityId, live: true, createdDate: dayValue(today) } })) +
      (await tx.prenoteFile.count({ where: { entityId: run.entityId, createdDate: dayValue(today) } })) +
      (await tx.vendorPaymentFile.count({ where: { entityId: run.entityId, createdDate: dayValue(today) } }));
    const modifier = fileIdModifier(sameDay);
    const now = new Date();
    const file = buildAchFile({
      live: true,
      company,
      createdDate: today,
      createdTime: hhmm(now),
      fileIdModifier: modifier,
      effectiveDate,
      payDate: ymdOf(run.payDate),
      entries: plan.deposits.map((d) => ({ name: d.name, id: d.employeeId.replace(/-/g, "").slice(0, 15), account: d.account, cents: d.cents })),
    });
    const previous = reason ? await tx.directDepositFile.findFirst({ where: { payRunId: run.id, live: true }, orderBy: { createdAt: "desc" }, select: { id: true } }) : null;
    const row = await tx.directDepositFile.create({
      data: {
        entityId: run.entityId,
        payRunId: run.id,
        live: true,
        createdDate: dayValue(today),
        fileIdModifier: modifier,
        effectiveDate: dayValue(effectiveDate),
        entryCount: file.entryCount,
        totalCents: file.totalCents,
        entryHash: file.entryHash,
        sha256: createHash("sha256").update(file.text).digest("hex"),
        filename: file.filename,
        reissueOfId: previous?.id ?? null,
        reissueReason: reason,
        createdById: p.actorId,
        entries: { create: plan.deposits.map((d) => ({ payRunLineId: d.lineId, employeeId: d.employeeId, slot: d.slot, accountLast4: d.last4, cents: d.cents })) },
      },
    });
    await tx.directDepositFile.update({ where: { id: row.id }, data: { sealed: sealSensitive(file.text, fileContext(p.organizationId, row.id), keys()) } });
    if (!fresh.directDepositLockedAt) await tx.payRun.update({ where: { id: run.id }, data: { directDepositLockedAt: now } });
    await recordAudit(tx, {
      organizationId: p.organizationId,
      actorId: p.actorId,
      action: "create",
      objectType: "DirectDepositFile",
      objectId: row.id,
      after: auditJson({ payRunId: run.id, entries: file.entryCount, total: file.totalCents, effectiveDate, modifier, reissueReason: reason, paperChecks: plan.paperChecks.length }),
    });
    return row.id;
  });
}

/** A saved real file's text, for an owner to download again. Audited as an export. */
export async function liveDepositFileText(p: { organizationId: string; actorId: string; runId: string; fileId: string }) {
  const row = await db.directDepositFile.findFirst({ where: { id: p.fileId, payRunId: p.runId, live: true, entity: { organizationId: p.organizationId } } });
  if (!row?.sealed) return null;
  const text = openSensitive(row.sealed, fileContext(p.organizationId, row.id), keys());
  if (!text) throw new DirectDepositError("This file can't be opened: the encryption key has changed. Make a re-issue instead.");
  await recordAudit(db, { organizationId: p.organizationId, actorId: p.actorId, action: "export", objectType: "DirectDepositFile", objectId: row.id });
  return { text, filename: row.filename };
}

// ─── Prenotes ────────────────────────────────────────────────────────────────

/** The company's working staff's bank accounts with where each prenote stands, and the prenote files made. Last 4 only. */
export async function prenoteOverview(organizationId: string, entityId: string) {
  const today = todayText();
  const rows = await db.employeeBankAccount.findMany({
    where: { organizationId, employee: { entityId, terminatedOn: null } },
    include: { employee: { select: { firstName: true, lastName: true } } },
    orderBy: [{ employee: { lastName: "asc" } }, { slot: "asc" }],
  });
  const files = await db.prenoteFile.findMany({ where: { entityId, entity: { organizationId } }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, createdDate: true, entryCount: true, effectiveDate: true, filename: true } });
  return {
    accounts: rows.map((r) => ({
      id: r.id,
      name: `${r.employee.firstName} ${r.employee.lastName}`,
      slot: r.slot,
      last4: r.accountLast4,
      status: prenoteStatus(r.prenoteSentAt ? dayText(r.prenoteSentAt) : null, today),
    })),
    files: files.map((f) => ({ ...f, createdDate: dayText(f.createdDate), effectiveDate: dayText(f.effectiveDate) })),
  };
}

/**
 * A REAL prenote file for every working employee's account that has none yet ($0 entries, codes
 * 23 / 33). Owners only, with the switch on and the ACH details saved, like real deposit files.
 * Saved sealed for downloading; the accounts are marked as prenoted today.
 */
export async function createPrenoteFile(p: { organizationId: string; actorId: string; isOwner: boolean; entityId: string }) {
  if (!p.isOwner) throw new DirectDepositError("Only an owner can make a bank file.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ach:${p.entityId}`}))`;
    const entity = await tx.entity.findFirst({ where: { id: p.entityId, organizationId: p.organizationId }, select: { id: true } });
    if (!entity) throw new DirectDepositError("Company not found.");
    const settings = await tx.payrollSettings.findUnique({ where: { entityId: entity.id } });
    if (settings?.directDepositLive !== true) throw new DirectDepositError("Turn direct deposit on first (it's in trial mode).");
    const company = achCompanyOf(settings);
    if (!company) throw new DirectDepositError("Enter your bank's ACH details first.");
    const rows = await tx.employeeBankAccount.findMany({
      where: { organizationId: p.organizationId, prenoteSentAt: null, employee: { entityId: entity.id, terminatedOn: null } },
      include: { employee: { select: { firstName: true, lastName: true } } },
      orderBy: [{ employeeId: "asc" }, { slot: "asc" }],
    });
    const entries = rows.flatMap((r) => {
      const plain = openSensitive(r.sealed, bankContext(p.organizationId, r.employeeId, r.slot), keys());
      if (!plain) return [];
      const [routing, account] = plain.split(":");
      return [{ row: r, entry: { name: `${r.employee.firstName} ${r.employee.lastName}`, id: r.employeeId.replace(/-/g, "").slice(0, 15), account: { routing, account, type: r.accountType }, cents: 0n } }];
    });
    if (entries.length === 0) throw new DirectDepositError("Every working employee's account already has a prenote.");
    const today = todayText();
    const sameDay =
      (await tx.directDepositFile.count({ where: { entityId: entity.id, live: true, createdDate: dayValue(today) } })) +
      (await tx.prenoteFile.count({ where: { entityId: entity.id, createdDate: dayValue(today) } })) +
      (await tx.vendorPaymentFile.count({ where: { entityId: entity.id, createdDate: dayValue(today) } }));
    const modifier = fileIdModifier(sameDay);
    const effectiveDate = effectiveDateFor(today);
    const file = buildAchFile({ live: true, prenote: true, company, createdDate: today, createdTime: hhmm(new Date()), fileIdModifier: modifier, effectiveDate, payDate: effectiveDate, entries: entries.map((e) => e.entry) });
    const row = await tx.prenoteFile.create({
      data: { entityId: entity.id, createdDate: dayValue(today), fileIdModifier: modifier, effectiveDate: dayValue(effectiveDate), entryCount: file.entryCount, sealed: "", filename: file.filename, createdById: p.actorId },
    });
    await tx.prenoteFile.update({ where: { id: row.id }, data: { sealed: sealSensitive(file.text, prenoteContext(p.organizationId, row.id), keys()) } });
    await tx.employeeBankAccount.updateMany({ where: { id: { in: entries.map((e) => e.row.id) } }, data: { prenoteSentAt: new Date() } });
    await recordAudit(tx, {
      organizationId: p.organizationId,
      actorId: p.actorId,
      action: "create",
      objectType: "PrenoteFile",
      objectId: row.id,
      after: auditJson({ entries: file.entryCount, effectiveDate, modifier, accounts: entries.map((e) => `${e.row.employeeId}:${e.row.slot}:${e.row.accountLast4}`) }),
    });
    return row.id;
  });
}

const prenoteContext = (organizationId: string, fileId: string) => sealContext(organizationId, "prenote-file", fileId);

/** A saved prenote file's text, for an owner to download. Audited as an export. */
export async function prenoteFileText(p: { organizationId: string; actorId: string; fileId: string }) {
  const row = await db.prenoteFile.findFirst({ where: { id: p.fileId, entity: { organizationId: p.organizationId } } });
  if (!row?.sealed) return null;
  const text = openSensitive(row.sealed, prenoteContext(p.organizationId, row.id), keys());
  if (!text) throw new DirectDepositError("This file can't be opened: the encryption key has changed.");
  await recordAudit(db, { organizationId: p.organizationId, actorId: p.actorId, action: "export", objectType: "PrenoteFile", objectId: row.id });
  return { text, filename: row.filename };
}
