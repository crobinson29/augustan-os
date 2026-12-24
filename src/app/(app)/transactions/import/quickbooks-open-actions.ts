"use server";

import { refresh } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { formatMoney, money } from "@/lib/money";
import { requireRole } from "@/lib/session";
import { openItemText, parseQbOpenItems, planOpenItems, type OpenKind } from "@/modules/finance/quickbooks-open";
import { PAYABLE_CODE, RECEIVABLE_CODE } from "@/modules/operations/invoices";
import { readTable } from "./quickbooks-files";

export type QbOpenState = {
  error?: string;
  problems?: string[];
  csv?: string;
  fileName?: string;
  done?: string;
  kind?: OpenKind;
  rows?: { name: string; number: string; date: string; dueDate: string; open: string; action: "new" | "already"; newContact: boolean }[];
  /** Cents as text: open balances in the file (new rows), and the control account in the books today. */
  fileTotal?: string;
  booksBalance?: string | null;
  controlCode?: string;
};

type Ctx = Awaited<ReturnType<typeof requireRole>>;

const kindOf = (form: FormData): OpenKind | null => {
  const k = String(form.get("kind") ?? "");
  return k === "invoice" || k === "bill" ? k : null;
};

async function prepare(ctx: Ctx, form: FormData) {
  const entity = await db.entity.findFirst({ where: { id: String(form.get("entityId") ?? ""), organizationId: ctx.organization.id }, select: { id: true, currency: true } });
  if (!entity) return { error: "Company not found." } as const;
  const file = await readTable(form);
  if ("error" in file) return { error: file.error } as const;
  const parsed = parseQbOpenItems(file.table, entity.currency, kindOf(form));
  if ("error" in parsed) return { error: parsed.error } as const;
  const kind = parsed.kind === "invoice" ? "INVOICE" : "BILL";
  const [docs, contacts] = await Promise.all([
    db.invoice.findMany({
      where: { entityId: entity.id, kind, status: { in: ["OPEN", "PAID"] } },
      select: { reference: true, issueDate: true, total: true, contact: { select: { name: true } } },
    }),
    db.contact.findMany({ where: { organizationId: ctx.organization.id }, select: { id: true, name: true, isCustomer: true, isVendor: true } }),
  ]);
  const plan = planOpenItems(
    parsed.items,
    docs.map((d) => ({ contactName: d.contact.name, reference: d.reference, issueDate: d.issueDate.toISOString().slice(0, 10), total: d.total })),
    contacts.map((c) => c.name),
  );
  return { entity, file, parsed, plan, contacts, kind } as const;
}

export async function previewQbOpen(_prev: QbOpenState, form: FormData): Promise<QbOpenState> {
  const ctx = await requireRole("MEMBER");
  const p = await prepare(ctx, form);
  if ("error" in p) return { error: p.error };
  const controlCode = p.parsed.kind === "invoice" ? RECEIVABLE_CODE : PAYABLE_CODE;
  const control = await db.ledgerAccount.findFirst({ where: { entityId: p.entity.id, code: controlCode }, select: { id: true } });
  let booksBalance: bigint | null = null;
  if (control) {
    const sum = await db.journalLine.aggregate({ where: { accountId: control.id }, _sum: { debit: true, credit: true } });
    const net = (sum._sum.debit ?? 0n) - (sum._sum.credit ?? 0n);
    booksBalance = p.parsed.kind === "invoice" ? net : -net;
  }
  const fileTotal = p.plan.reduce((s, r) => s + r.item.open, 0n);
  return {
    csv: p.file.csv,
    fileName: p.file.fileName,
    problems: p.parsed.problems,
    kind: p.parsed.kind,
    controlCode,
    fileTotal: fileTotal.toString(),
    booksBalance: booksBalance === null ? null : booksBalance.toString(),
    rows: p.plan.map((r) => ({ name: r.item.name, number: r.item.number, date: r.item.date, dueDate: r.item.dueDate, open: r.item.open.toString(), action: r.action, newContact: r.newContact })),
  };
}

export async function commitQbOpen(_prev: QbOpenState, form: FormData): Promise<QbOpenState> {
  const ctx = await requireRole("MEMBER");
  const p = await prepare(ctx, form);
  if ("error" in p) return { error: p.error };
  const toAdd = p.plan.filter((r) => r.action === "new");
  if (toAdd.length === 0) return { done: "Nothing new to bring in: every item is already here." };
  const controlCode = p.parsed.kind === "invoice" ? RECEIVABLE_CODE : PAYABLE_CODE;
  const control = await db.ledgerAccount.findFirst({ where: { entityId: p.entity.id, code: controlCode }, select: { id: true } });
  if (!control) return { error: `This company needs account ${controlCode} (${p.parsed.kind === "invoice" ? "Accounts receivable" : "Accounts payable"}) first: import the chart of accounts.` };
  const fmt = (c: bigint) => formatMoney(money(c, p.entity.currency));
  const isInvoice = p.parsed.kind === "invoice";
  let contactsAdded = 0;
  await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${p.entity.id + p.kind}))`;
      const byName = new Map(p.contacts.map((c) => [c.name.trim().toLowerCase(), c]));
      const last = await tx.invoice.aggregate({ where: { entityId: p.entity.id, kind: p.kind }, _max: { number: true } });
      let number = last._max.number ?? 0;
      for (const row of toAdd) {
        const key = row.item.name.trim().toLowerCase();
        let contact = byName.get(key);
        if (!contact) {
          const created = await tx.contact.create({
            data: { organizationId: ctx.organization.id, name: row.item.name, isCustomer: isInvoice, isVendor: !isInvoice },
            select: { id: true, name: true, isCustomer: true, isVendor: true },
          });
          await recordAudit(tx, { organizationId: ctx.organization.id, actorId: ctx.user.id, action: "create", objectType: "Contact", objectId: created.id, after: { name: created.name, source: "QuickBooks open items" } });
          contact = created;
          byName.set(key, created);
          contactsAdded++;
        } else if (isInvoice ? !contact.isCustomer : !contact.isVendor) {
          await tx.contact.updateMany({ where: { id: contact.id, organizationId: ctx.organization.id }, data: isInvoice ? { isCustomer: true } : { isVendor: true } });
          contact = { ...contact, isCustomer: contact.isCustomer || isInvoice, isVendor: contact.isVendor || !isInvoice };
          byName.set(key, contact);
        }
        number += 1;
        const text = openItemText(row.item, fmt);
        const doc = await tx.invoice.create({
          data: {
            entityId: p.entity.id,
            kind: p.kind,
            number,
            contactId: contact.id,
            reference: row.item.number || null,
            issueDate: new Date(`${row.item.date}T00:00:00Z`),
            dueDate: new Date(`${row.item.dueDate}T00:00:00Z`),
            status: "OPEN",
            memo: text.memo,
            total: row.item.open,
            amountPaid: 0n,
            openingSource: "quickbooks",
            createdById: ctx.user.id,
            lines: { create: [{ position: 0, description: text.line, quantityMilli: 1000, unitPrice: row.item.open, amount: row.item.open, accountId: control.id }] },
          },
          select: { id: true },
        });
        await recordAudit(tx, {
          organizationId: ctx.organization.id,
          actorId: ctx.user.id,
          action: "create",
          objectType: "Invoice",
          objectId: doc.id,
          after: { kind: p.kind, number, contact: contact.name, reference: row.item.number || null, open: row.item.open.toString(), source: "QuickBooks open items (no entry: balance already in the books)" },
        });
      }
    },
    { timeout: 60_000 },
  );
  refresh();
  const noun = isInvoice ? "open invoice" : "unpaid bill";
  return {
    done: `Brought in ${toAdd.length} ${noun}${toAdd.length === 1 ? "" : "s"} (${fmt(toAdd.reduce((s, r) => s + r.item.open, 0n))})${contactsAdded ? `, and added ${contactsAdded} new ${isInvoice ? "customer" : "vendor"}${contactsAdded === 1 ? "" : "s"}` : ""}. Nothing was posted: the balances were already in the books.`,
  };
}
