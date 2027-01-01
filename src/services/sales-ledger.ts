/**
 * Shared rules for stock leaving the shelf and cash entering or leaving the till.
 * Every function takes the caller's transaction so a sale is saved whole or not at all.
 */
import { and, asc, desc, eq, gt, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cashMovements,
  cashRegisters,
  invoiceItems,
  invoices,
  payments,
  prescriptions,
  productBatches,
  products,
  saleReturns,
  stockTransactions,
} from '../db/schema.ts';
import { clinicToday } from '../lib/clinic-date.ts';

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Actor = { id: number; name: string };

/** An expected failure the user can act on; routes turn it into an HTTP response. */
export class BusinessRuleError extends Error {
  constructor(
    message: string,
    readonly httpStatus: 400 | 403 | 404 | 409 = 409,
  ) {
    super(message);
  }
}

export interface StockAllocation {
  batchId: number | null;
  batchNumber: string | null;
  expiryDate: string | null;
  quantity: number;
}

/**
 * Takes stock for one sale or dispensing line, earliest expiry first, and returns which batches
 * supplied it. The caller must already hold a lock on the product row.
 *
 * `allowShortfall` is for sales that already happened offline: the goods are gone, so the sale is
 * recorded and the discrepancy is returned in `warnings` for someone to reconcile.
 */
export async function takeStock(
  tx: Tx,
  product: typeof products.$inferSelect,
  quantity: number,
  options: { batchId?: number | null; allowShortfall?: boolean } = {},
): Promise<{ allocations: StockAllocation[]; balanceAfter: number; warnings: string[] }> {
  const today = clinicToday();
  const { allowShortfall = false } = options;
  const warnings: string[] = [];
  const allocations: StockAllocation[] = [];

  if (product.stockQty < quantity) {
    if (!allowShortfall) {
      throw new BusinessRuleError(`Insufficient stock for ${product.name} (available: ${product.stockQty}).`);
    }
    warnings.push(`${product.name}: sold ${quantity} offline but only ${product.stockQty} were on record.`);
  }

  const batches = await tx
    .select()
    .from(productBatches)
    .where(
      and(
        eq(productBatches.productId, product.id),
        eq(productBatches.isActive, true),
        gt(productBatches.quantityRemaining, 0),
      ),
    )
    .orderBy(asc(productBatches.expiryDate), asc(productBatches.id))
    .for('update');

  let remaining = quantity;
  const take = (batch: (typeof batches)[number], qty: number) => {
    allocations.push({
      batchId: batch.id,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      quantity: qty,
    });
    remaining -= qty;
  };

  if (options.batchId) {
    const batch = batches.find((b) => b.id === options.batchId);
    if (!batch) {
      if (!allowShortfall) {
        throw new BusinessRuleError(`The selected batch of ${product.name} is empty or does not exist.`);
      }
      warnings.push(`${product.name}: the batch chosen offline is no longer available.`);
    } else {
      if (batch.expiryDate < today) {
        if (!allowShortfall) {
          throw new BusinessRuleError(
            `Blocked: batch ${batch.batchNumber} of ${product.name} expired on ${batch.expiryDate}.`,
          );
        }
        warnings.push(`${product.name}: sold offline from expired batch ${batch.batchNumber}.`);
      }
      if (batch.quantityRemaining < quantity && !allowShortfall) {
        throw new BusinessRuleError(
          `Batch ${batch.batchNumber} only has ${batch.quantityRemaining} units remaining.`,
        );
      }
      take(batch, Math.min(quantity, batch.quantityRemaining));
    }
  } else {
    for (const batch of batches) {
      if (remaining === 0) break;
      if (batch.expiryDate >= today) take(batch, Math.min(remaining, batch.quantityRemaining));
    }
  }

  if (remaining > 0) {
    // Stock that was never recorded against a batch may still cover the rest.
    const unbatched = product.stockQty - batches.reduce((sum, b) => sum + b.quantityRemaining, 0);
    const productExpired = Boolean(product.expiryDate && product.expiryDate < today);
    if ((unbatched < remaining || productExpired) && !allowShortfall) {
      throw new BusinessRuleError(
        productExpired || batches.some((b) => b.expiryDate < today)
          ? `Blocked: ${product.name} does not have ${quantity} unexpired units in stock.`
          : `Only ${quantity - remaining + Math.max(0, unbatched)} units of ${product.name} are available.`,
      );
    }
    if (productExpired) warnings.push(`${product.name}: expired on ${product.expiryDate}, sold offline.`);
    allocations.push({
      batchId: null,
      batchNumber: batches.length === 0 ? product.batchNumber : null,
      expiryDate: batches.length === 0 ? product.expiryDate : null,
      quantity: remaining,
    });
  }

  for (const a of allocations) {
    if (!a.batchId) continue;
    await tx
      .update(productBatches)
      .set({ quantityRemaining: sql`${productBatches.quantityRemaining} - ${a.quantity}`, updatedAt: new Date() })
      .where(eq(productBatches.id, a.batchId));
  }
  const [updated] = await tx
    .update(products)
    .set({ stockQty: sql`${products.stockQty} - ${quantity}`, updatedAt: new Date() })
    .where(eq(products.id, product.id))
    .returning({ stockQty: products.stockQty });

  return { allocations, balanceAfter: updated.stockQty, warnings };
}

/** Puts returned goods back on the shelf and writes the matching ledger line. */
export async function restock(
  tx: Tx,
  input: {
    productId: number;
    batchId: number | null;
    quantity: number;
    reason: string;
    reference: string;
    notes?: string;
    actorId: number | null;
  },
): Promise<void> {
  const [product] = await tx
    .update(products)
    .set({ stockQty: sql`${products.stockQty} + ${input.quantity}`, updatedAt: new Date() })
    .where(eq(products.id, input.productId))
    .returning({ stockQty: products.stockQty, costPriceUgx: products.costPriceUgx });
  if (!product) return;
  if (input.batchId) {
    await tx
      .update(productBatches)
      .set({ quantityRemaining: sql`${productBatches.quantityRemaining} + ${input.quantity}`, updatedAt: new Date() })
      .where(eq(productBatches.id, input.batchId));
  }
  await tx.insert(stockTransactions).values({
    productId: input.productId,
    batchId: input.batchId,
    transactionType: 'return',
    quantityChange: input.quantity,
    balanceAfter: product.stockQty,
    unitCostUgx: product.costPriceUgx,
    reason: input.reason,
    reference: input.reference,
    notes: input.notes ?? null,
    recordedByUserId: input.actorId,
  });
}

/**
 * Posts physical cash to the till so closing it compares against what should be there. Uses the
 * actor's own open register, or the only open one. Returns false when no register can be chosen;
 * the sale or expense is still valid, it just is not part of a till session.
 */
export async function postCashToTill(
  tx: Tx,
  input: {
    amountUgx: number;
    direction: 'in' | 'out';
    movementType: 'cash_in' | 'expense' | 'refund' | 'adjustment';
    reference: string;
    reason: string;
    actor: Actor;
  },
): Promise<boolean> {
  if (!(input.amountUgx > 0)) return false;
  const open = await tx
    .select()
    .from(cashRegisters)
    .where(eq(cashRegisters.status, 'open'))
    .orderBy(desc(cashRegisters.openedAt))
    .for('update');
  const register = open.find((r) => r.cashierUserId === input.actor.id) ?? (open.length === 1 ? open[0] : undefined);
  if (!register) return false;

  await tx.insert(cashMovements).values({
    registerId: register.id,
    movementType: input.movementType,
    direction: input.direction,
    amountUgx: String(input.amountUgx),
    reference: input.reference,
    reason: input.reason,
    recordedByUserId: input.actor.id,
    recordedByName: input.actor.name,
  });
  const delta = input.direction === 'in' ? input.amountUgx : -input.amountUgx;
  await tx
    .update(cashRegisters)
    .set({ expectedClosingUgx: sql`${cashRegisters.expectedClosingUgx} + ${delta}` })
    .where(eq(cashRegisters.id, register.id));
  return true;
}

export interface InvoiceBalance {
  amountPaidUgx: number;
  outstandingUgx: number;
  status: 'unpaid' | 'partial' | 'paid' | 'void';
}

/** Total already credited back to the customer through returns on this invoice. */
export async function returnedValue(tx: Tx, invoiceId: number): Promise<number> {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${saleReturns.refundAmountUgx}), 0)` })
    .from(saleReturns)
    .where(eq(saleReturns.invoiceId, invoiceId));
  return Number(row?.total ?? 0);
}

/**
 * Recomputes what an invoice still owes from its verified payments and returns. Returned goods
 * lower the amount due, so a refund never re-opens a debt.
 */
export async function recalculateInvoiceTotals(tx: Tx, invoiceId: number): Promise<InvoiceBalance | null> {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update').limit(1);
  if (!invoice) return null;
  const [paidRow] = await tx
    .select({ total: sql<string>`coalesce(sum(${payments.amountUgx}), 0)` })
    .from(payments)
    .where(and(eq(payments.invoiceId, invoiceId), eq(payments.verificationStatus, 'verified')));
  const amountPaidUgx = Math.max(0, Number(paidRow?.total ?? 0));
  const isVoid = invoice.isReversed || invoice.status === 'void';
  const due = isVoid ? 0 : Math.max(0, Number(invoice.totalUgx) - (await returnedValue(tx, invoiceId)));
  const outstandingUgx = Math.max(0, due - amountPaidUgx);
  const status = isVoid
    ? 'void'
    : outstandingUgx === 0 && Number(invoice.totalUgx) > 0
      ? 'paid'
      : amountPaidUgx > 0
        ? 'partial'
        : 'unpaid';
  await tx
    .update(invoices)
    .set({
      amountPaidUgx: String(amountPaidUgx),
      outstandingUgx: String(outstandingUgx),
      status,
      updatedAt: new Date(),
    })
    .where(eq(invoices.id, invoiceId));
  return { amountPaidUgx, outstandingUgx, status };
}

/**
 * Cancels a sale completely: goods go back to stock, money received is paid back, pending
 * electronic payments are rejected and linked prescriptions can be billed again.
 */
export async function unwindInvoice(
  tx: Tx,
  invoice: typeof invoices.$inferSelect,
  input: { reason: string; actor: Actor; makeCode: (prefix: string) => string },
): Promise<void> {
  const { actor, reason, makeCode } = input;

  const sold = await tx
    .select()
    .from(stockTransactions)
    .where(and(eq(stockTransactions.reference, invoice.invoiceNumber), eq(stockTransactions.transactionType, 'sale')))
    .orderBy(asc(stockTransactions.productId));
  const returns = await tx
    .select({ itemsJson: saleReturns.itemsJson })
    .from(saleReturns)
    .where(and(eq(saleReturns.invoiceId, invoice.id), eq(saleReturns.restocked, true)));
  const alreadyBack = new Map<string, number>();
  for (const item of returns.flatMap((r) => r.itemsJson)) {
    const key = `${item.productId}:${item.batchId ?? ''}`;
    alreadyBack.set(key, (alreadyBack.get(key) ?? 0) + item.quantity);
  }
  for (const line of sold) {
    const key = `${line.productId}:${line.batchId ?? ''}`;
    const lineQty = Math.abs(line.quantityChange);
    const back = Math.min(lineQty, alreadyBack.get(key) ?? 0);
    alreadyBack.set(key, (alreadyBack.get(key) ?? 0) - back);
    if (lineQty - back > 0) {
      await restock(tx, {
        productId: line.productId,
        batchId: line.batchId,
        quantity: lineQty - back,
        reason: `Invoice reversed (${reason})`,
        reference: invoice.invoiceNumber,
        actorId: actor.id,
      });
    }
  }

  const rows = await tx.select().from(payments).where(eq(payments.invoiceId, invoice.id)).for('update');
  let refundable = Math.max(
    0,
    rows.filter((p) => p.verificationStatus === 'verified').reduce((s, p) => s + Number(p.amountUgx), 0),
  );
  const reversedIds = new Set(rows.map((p) => p.reversedPaymentId));
  for (const payment of rows) {
    if (payment.isReversal || reversedIds.has(payment.id)) continue;
    if (payment.verificationStatus === 'unverified') {
      await tx.update(payments).set({ verificationStatus: 'rejected' }).where(eq(payments.id, payment.id));
      continue;
    }
    const amount = Math.min(refundable, Number(payment.amountUgx));
    if (payment.verificationStatus !== 'verified' || amount <= 0) continue;
    refundable -= amount;
    const paymentNumber = makeCode('PAYREV');
    await tx.insert(payments).values({
      paymentNumber,
      invoiceId: invoice.id,
      customerId: payment.customerId,
      paymentDate: clinicToday(),
      amountUgx: String(-amount),
      paymentMethod: payment.paymentMethod,
      reference: payment.reference,
      verificationStatus: 'verified',
      verifiedByUserId: actor.id,
      verifiedByName: actor.name,
      verifiedAt: new Date(),
      isReversal: true,
      reversedPaymentId: payment.id,
      reversalReason: reason,
      recordedByUserId: actor.id,
      recordedByName: actor.name,
      notes: `Returned when ${invoice.invoiceNumber} was reversed`,
    });
    if (payment.paymentMethod === 'cash') {
      await postCashToTill(tx, {
        amountUgx: amount,
        direction: 'out',
        movementType: 'refund',
        reference: paymentNumber,
        reason: `Cash returned for reversed invoice ${invoice.invoiceNumber}`,
        actor,
      });
    }
  }
  await tx.update(prescriptions).set({ invoiceId: null }).where(eq(prescriptions.invoiceId, invoice.id));
}

export interface PeriodTotals {
  /** Invoiced value without tax, less returns made in the period. */
  netSalesUgx: number;
  taxUgx: number;
  returnsUgx: number;
  invoiceCount: number;
  /** Verified money received less refunds, by the date it moved. */
  collectedUgx: number;
  /** Operating expenses less reversals; rejected entries excluded. */
  expensesUgx: number;
}

/** One definition of sales, collections and expenses for the dashboard and the reports. */
export async function periodTotals(from: string, to: string): Promise<PeriodTotals> {
  const { rows } = await db.execute<Record<keyof PeriodTotals, string>>(sql`
    with live as (
      select * from invoices where is_reversed = false and status <> 'void'
    ), sold as (
      select coalesce(sum(total_ugx - tax_ugx), 0) net, coalesce(sum(tax_ugx), 0) tax, count(*) n
      from live where issue_date between ${from} and ${to}
    ), returned as (
      select coalesce(sum(case when l.total_ugx > 0
        then r.refund_amount_ugx * (l.total_ugx - l.tax_ugx) / l.total_ugx else 0 end), 0) net
      from sale_returns r join live l on l.id = r.invoice_id
      where r.return_date between ${from} and ${to}
    )
    select round(sold.net - returned.net, 2) as "netSalesUgx",
      sold.tax as "taxUgx",
      round(returned.net, 2) as "returnsUgx",
      sold.n as "invoiceCount",
      (select coalesce(sum(amount_ugx), 0) from payments
        where verification_status = 'verified' and payment_method <> 'credit'
          and payment_date between ${from} and ${to}) as "collectedUgx",
      (select coalesce(sum(amount_ugx), 0) from expenses
        where verification_status <> 'rejected' and expense_date between ${from} and ${to}) as "expensesUgx"
    from sold, returned`);
  const row = rows[0];
  return {
    netSalesUgx: Number(row.netSalesUgx),
    taxUgx: Number(row.taxUgx),
    returnsUgx: Number(row.returnsUgx),
    invoiceCount: Number(row.invoiceCount),
    collectedUgx: Number(row.collectedUgx),
    expensesUgx: Number(row.expensesUgx),
  };
}

/** Cost and stream of each returned line in the period, for profit by stream. */
export async function returnedLines(from: string, to: string) {
  const rows = await db
    .select({ ret: saleReturns, totalUgx: invoices.totalUgx, taxUgx: invoices.taxUgx })
    .from(saleReturns)
    .innerJoin(invoices, eq(saleReturns.invoiceId, invoices.id))
    .where(
      and(
        gte(saleReturns.returnDate, from),
        sql`${saleReturns.returnDate} <= ${to}`,
        eq(invoices.isReversed, false),
        sql`${invoices.status} <> 'void'`,
      ),
    );
  const ids = [...new Set(rows.map((r) => r.ret.invoiceId))];
  const items = ids.length
    ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, ids))
    : [];
  return rows.flatMap(({ ret, totalUgx, taxUgx }) =>
    ret.itemsJson.map((line) => {
      const source = items.find(
        (i) => i.invoiceId === ret.invoiceId && i.productId === line.productId && i.description === line.description,
      ) ?? items.find((i) => i.invoiceId === ret.invoiceId && i.productId === line.productId);
      const netShare = Number(totalUgx) > 0 ? (Number(totalUgx) - Number(taxUgx)) / Number(totalUgx) : 1;
      return {
        stream: source?.revenueStream ?? 'shop_sales',
        valueUgx: line.refundUgx * netShare,
        // Goods that were thrown away after return are still a cost to the business.
        costUgx: ret.restocked ? Number(source?.costPriceUgx ?? 0) * line.quantity : 0,
      };
    }),
  );
}
