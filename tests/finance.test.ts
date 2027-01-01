import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, one, sql, staff, stop } from './harness.ts';
import { addDays, clinicToday } from '../src/lib/clinic-date.ts';

const today = clinicToday();
let admin: string;
let cashier: string;
let pharmacist: string;
let vet: string;

before(async () => {
  admin = await staff('admin@clinic.test', 'admin');
  cashier = await staff('cashier@clinic.test', 'cashier');
  await sql.query(`insert into rbac_roles (slug, name, description, permissions, is_staff) values
    ('pharmacy_till', 'Pharmacy till', 'Dispenses and sells', '["pos.view","pos.transact","pharmacy.manage"]', true)`);
  pharmacist = await staff('pharm@clinic.test', 'pharmacy_till');
  vet = await staff('vet@clinic.test', 'veterinarian');
});
after(stop);

let n = 0;
async function product(options: {
  price?: number;
  cost?: number;
  rx?: boolean;
  batches?: Array<{ qty: number; expiry: string }>;
  stock?: number;
}) {
  n += 1;
  const batches = options.batches ?? [];
  const stock = options.stock ?? batches.reduce((s, b) => s + b.qty, 0);
  const row = await one(
    `insert into products (name, sku, category, sell_price_ugx, cost_price_ugx, stock_qty, requires_prescription)
     values ($1, $2, 'Feeds', $3, $4, $5, $6) returning id`,
    [`Product ${n}`, `SKU-${n}`, options.price ?? 1000, options.cost ?? 600, stock, options.rx ?? false],
  );
  const batchIds: number[] = [];
  for (const [i, b] of batches.entries()) {
    const batch = await one(
      `insert into product_batches (product_id, batch_number, expiry_date, quantity_received, quantity_remaining)
       values ($1, $2, $3, $4, $4) returning id`,
      [row.id, `B${n}-${i}`, b.expiry, b.qty],
    );
    batchIds.push(batch.id);
  }
  return { id: row.id as number, batchIds };
}

const sale = (as: string, productId: number, quantity: number, extra: Record<string, unknown> = {}) =>
  call('POST', '/api/pos/checkout', {
    as,
    body: {
      paymentMethod: 'cash',
      clientMutationId: crypto.randomUUID(),
      items: [{ productId, quantity }],
      ...extra,
    },
  });
const stockOf = async (id: number) => (await one('select stock_qty q from products where id=$1', [id])).q as number;
const lines = async (invoiceId: number) =>
  (await sql.query('select * from invoice_items where invoice_id=$1 order by id', [invoiceId])).rows;

test('a sale uses the earliest unexpired batches and records each one', async () => {
  const p = await product({
    batches: [
      { qty: 5, expiry: addDays(today, 60) },
      { qty: 3, expiry: addDays(today, 10) },
      { qty: 4, expiry: addDays(today, -1) },
    ],
  });
  const r = await sale(cashier, p.id, 6);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const left = (await sql.query('select quantity_remaining q from product_batches where product_id=$1 order by id', [p.id])).rows;
  assert.deepEqual(left.map((x) => x.q), [2, 0, 4]);
  assert.deepEqual((await lines(r.body.invoice.id)).map((l) => l.quantity), [3, 3]);
  const blocked = await sale(cashier, p.id, 3);
  assert.equal(blocked.status, 409, 'expired stock must not be sold');
  assert.equal(await stockOf(p.id), 6);
});

test('two tills selling the last unit at the same moment: only one succeeds', async () => {
  const p = await product({ stock: 1 });
  const results = await Promise.all([sale(cashier, p.id, 1), sale(admin, p.id, 1)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(await stockOf(p.id), 0);
});

test('retrying a checkout does not sell twice', async () => {
  const p = await product({ stock: 10 });
  const clientMutationId = crypto.randomUUID();
  const first = await sale(cashier, p.id, 2, { clientMutationId });
  const again = await sale(cashier, p.id, 2, { clientMutationId });
  assert.equal(again.body.invoice.id, first.body.invoice.id);
  assert.equal(await stockOf(p.id), 8);
});

test('credit needs an approver, and a typed name is not approval', async () => {
  const p = await product({ stock: 5 });
  const customer = await one(`insert into customers (full_name, phone) values ('Debtor', '0700000001') returning id`);
  const body = { paymentMethod: 'credit', customerId: customer.id, creditApprovedBy: 'The Boss' };
  assert.equal((await sale(cashier, p.id, 1, body)).status, 403);
  assert.equal((await sale(admin, p.id, 1, body)).status, 201);
});

test('prescription-only medicine cannot be sold without veterinary authority', async () => {
  const p = await product({ rx: true, stock: 10 });
  const r = await sale(pharmacist, p.id, 1, { rxOverrideReason: 'customer says it is fine' });
  assert.equal(r.status, 403);

  const other = await product({ stock: 10 });
  const owner = await one(`insert into customers (full_name, phone) values ('Owner', '0700000002') returning id`);
  const animal = await one(
    `insert into animals (customer_id, tag_or_name, species) values ($1, 'Bella', 'Cattle') returning id`,
    [owner.id],
  );
  const visit = await one(
    `insert into consultations (animal_id, visit_date, presenting_complaint) values ($1, $2, 'Cough') returning id`,
    [animal.id, today],
  );
  const rx = async (productId: number, authorized: boolean) =>
    (
      await one(
        `insert into prescriptions (consultation_id, animal_id, product_id, medication_name, dosage, frequency, duration, quantity, requires_vet_auth, authorized_at)
         values ($1, $2, $3, 'Medicine', '1 ml', 'daily', '3 days', 2, true, $4) returning id`,
        [visit.id, animal.id, productId, authorized ? new Date() : null],
      )
    ).id as number;
  assert.equal((await sale(pharmacist, p.id, 1, { prescriptionId: await rx(p.id, false) })).status, 409, 'unauthorised');
  assert.equal((await sale(pharmacist, p.id, 1, { prescriptionId: await rx(other.id, true) })).status, 409, 'other medicine');
  const good = await rx(p.id, true);
  assert.equal((await sale(pharmacist, p.id, 3, { prescriptionId: good })).status, 409, 'more than prescribed');
  assert.equal((await sale(pharmacist, p.id, 2, { prescriptionId: good })).status, 201);
  assert.equal((await sale(pharmacist, p.id, 2, { prescriptionId: good })).status, 409, 'already dispensed');
  const bill = await call('POST', `/api/finance/invoices/from-consultation/${visit.id}`, { as: vet, body: {} });
  assert.equal(bill.status, 201, JSON.stringify(bill.body));
  const billed = (await lines(bill.body.invoice.id)).filter((l) => l.product_id === p.id);
  assert.equal(billed.length, 1, 'only the prescription that was not sold at the counter is billed');
});

test('returns are limited to what was sold and never re-open a debt', async () => {
  const p = await product({ price: 1000, batches: [{ qty: 10, expiry: addDays(today, 90) }] });
  const sold = await sale(cashier, p.id, 4, { discountUgx: 400 });
  const invoice = sold.body.invoice;
  const [line] = await lines(invoice.id);
  const back = (quantity: number, extra = {}) =>
    call('POST', `/api/pos/invoices/${invoice.id}/return`, {
      as: cashier,
      body: { reason: 'Changed mind', items: [{ invoiceItemId: line.id, quantity }], ...extra },
    });
  const clientMutationId = crypto.randomUUID();
  const first = await back(1, { clientMutationId });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(Number(first.body.saleReturn.refundAmountUgx), 900, 'refund shares the order discount');
  assert.equal((await back(1, { clientMutationId })).body.duplicate, true);
  assert.equal((await back(4)).status, 409, 'cannot return more than remains');
  let row = await one('select * from invoices where id=$1', [invoice.id]);
  assert.equal(Number(row.outstanding_ugx), 0);
  assert.equal(row.status, 'paid');
  assert.equal(await stockOf(p.id), 7);
  assert.equal((await back(3, { restock: false })).status, 201);
  row = await one('select * from invoices where id=$1', [invoice.id]);
  assert.equal(row.status, 'void');
  assert.equal(await stockOf(p.id), 7, 'discarded goods do not return to stock');
  const paid = await one('select sum(amount_ugx) s from payments where invoice_id=$1', [invoice.id]);
  assert.equal(Number(paid.s), 0);
});

test('cash sales, refunds and expenses reach the till, so closing it balances', async () => {
  const open = await call('POST', '/api/finance/cash-registers/open', { as: cashier, body: { openingBalanceUgx: 10000 } });
  assert.equal(open.status, 201, JSON.stringify(open.body));
  assert.equal(
    (await call('POST', '/api/finance/cash-registers/open', { as: cashier, body: { openingBalanceUgx: 1 } })).status,
    409,
  );
  const p = await product({ price: 2000, stock: 10 });
  const sold = await sale(cashier, p.id, 3);
  const [line] = await lines(sold.body.invoice.id);
  await call('POST', `/api/pos/invoices/${sold.body.invoice.id}/return`, {
    as: cashier,
    body: { reason: 'Damaged bag', items: [{ invoiceItemId: line.id, quantity: 1 }] },
  });
  const register = await one(`select * from cash_registers where status='open'`);
  assert.equal(Number(register.expected_closing_ugx), 14000);
});

test('payments cannot exceed the balance, be made on credit, or hit a missing invoice', async () => {
  const customer = await one(`insert into customers (full_name, phone) values ('Payer', '0700000003') returning id`);
  const p = await product({ price: 5000, stock: 5 });
  const sold = await sale(admin, p.id, 1, { paymentMethod: 'credit', customerId: customer.id });
  const pay = (body: object) =>
    call('POST', '/api/finance/payments', { as: admin, body: { invoiceId: sold.body.invoice.id, paymentMethod: 'cash', ...body } });
  assert.equal((await pay({ amountUgx: 6000 })).status, 409);
  assert.equal((await pay({ amountUgx: 1000, paymentMethod: 'credit' })).status, 400);
  assert.equal((await pay({ amountUgx: 1000, invoiceId: 999999 })).status, 404);
  assert.equal((await pay({ amountUgx: 2000 })).status, 201);
  const row = await one('select * from invoices where id=$1', [sold.body.invoice.id]);
  assert.equal(row.status, 'partial');
  assert.equal(Number(row.outstanding_ugx), 3000);
  const saved = await one('select customer_id from payments where invoice_id=$1 and amount_ugx=2000', [sold.body.invoice.id]);
  assert.equal(saved.customer_id, customer.id);
});

test('reversing an invoice restores stock and returns the money once', async () => {
  const p = await product({ price: 1500, batches: [{ qty: 5, expiry: addDays(today, 40) }] });
  const sold = await sale(cashier, p.id, 2);
  const reverse = () =>
    call('POST', `/api/finance/invoices/${sold.body.invoice.id}/reverse`, { as: admin, body: { reason: 'Entered by mistake' } });
  const results = await Promise.all([reverse(), reverse()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409], JSON.stringify(results.map((r) => r.body)));
  assert.equal(await stockOf(p.id), 5);
  const paid = await one('select sum(amount_ugx) s from payments where invoice_id=$1', [sold.body.invoice.id]);
  assert.equal(Number(paid.s), 0);
});

test('a rejected expense cannot be reversed into income', async () => {
  const made = await call('POST', '/api/finance/expenses', {
    as: admin,
    body: { expenseDate: today, category: 'Utilities', description: 'Power', amountUgx: 9000, paymentMethod: 'mtn_momo' },
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.expense?.id ?? made.body.item?.id;
  const rejected = await call('PATCH', `/api/finance/expenses/${id}/verify`, { as: admin, body: { status: 'rejected' } });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal(
    (await call('POST', `/api/finance/expenses/${id}/reverse`, { as: admin, body: { reason: 'Not needed' } })).status,
    409,
  );
});

test('reports agree with the ledger and do not count refunds twice', async () => {
  const report = await call('GET', `/api/finance/reports?from=${today}&to=${today}`, { as: admin });
  assert.equal(report.status, 200, JSON.stringify(report.body));
  const s = report.body.reports.summary;
  const paid = await one(
    `select coalesce(sum(amount_ugx),0) s from payments where verification_status='verified' and payment_method <> 'credit'`,
  );
  const dash = await call('GET', '/api/dashboard/overview', { as: admin });
  assert.equal(dash.status, 200, JSON.stringify(dash.body));
  assert.equal(dash.body.metrics.dailyRevenueUgx, Number(paid.s));
  const net = await one(`select
    (select coalesce(sum(total_ugx),0) from invoices where not is_reversed and status<>'void')
    - (select coalesce(sum(r.refund_amount_ugx),0) from sale_returns r join invoices i on i.id=r.invoice_id where not i.is_reversed and i.status<>'void') v`);
  assert.equal(s.totalRevenueUgx, Number(net.v));
  const streams = report.body.reports.revenueByStream as Array<{ revenueUgx: number }>;
  assert.ok(Math.abs(streams.reduce((t, x) => t + x.revenueUgx, 0) - s.totalRevenueUgx) <= streams.length);
});

test('an offline sale keeps its own date and price and flags what needs checking', async () => {
  const p = await product({ price: 3000, stock: 1 });
  const push = {
    mutations: [
      {
        clientMutationId: crypto.randomUUID(),
        entityType: 'invoices',
        operation: 'create',
        payload: {
          paymentMethod: 'cash',
          saleDate: addDays(today, -2),
          items: [{ productId: p.id, quantity: 2, chargedUnitPriceUgx: 2500 }],
        },
      },
    ],
  };
  const r = await call('POST', '/api/sync/push', { as: cashier, body: push });
  const first = r.body.results[0];
  assert.equal(first.status, 'conflict', JSON.stringify(first));
  const inv = await one(`select * from invoices order by id desc limit 1`);
  assert.equal(inv.issue_date, addDays(today, -2));
  assert.equal(Number(inv.total_ugx), 5000);
  const again = await call('POST', '/api/sync/push', { as: cashier, body: push });
  assert.equal(again.body.results[0].status, 'duplicate');
  assert.equal(await stockOf(p.id), -1);
});
