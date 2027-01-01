import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { call, one, staff, stop } from './harness.ts';

let admin: string;
before(async () => {
  admin = await staff('admin@clinic.test', 'admin');
});
after(stop);

test('a clinic with hundreds of records can still reach every one', async () => {
  await one(`insert into customers (full_name, phone, location) select 'Client ' || n, '07' || lpad(n::text, 8, '0'), 'Entebbe' from generate_series(1, 700) n`);
  await one(`insert into animals (animal_code, customer_id, tag_or_name, species) select 'T-' || id, id, 'Animal ' || id, 'Goat' from customers`);
  await one(`insert into products (sku, name, category, stock_qty, sell_price_ugx) select 'S-' || n, 'Product ' || n, 'supplements', 5, 1000 from generate_series(1, 450) n`);

  const clients = await call('GET', '/api/portal/customers', { as: admin });
  assert.ok(clients.body.items.length >= 700);
  assert.ok((await call('GET', '/api/clinic/patients', { as: admin })).body.patients.length >= 700, 'every animal can be picked');
  assert.equal((await call('GET', '/api/clinic/patients?limit=200', { as: admin })).body.patients.length, 200);
  const device = (await call('GET', '/api/sync/pull', { as: admin })).body;
  assert.ok(device.products.length >= 450 && device.animals.length >= 700 && device.customers.length >= 700, 'the device holds them all for offline use');
});

test('an old unpaid invoice stays in the list however many follow it', async () => {
  const debt = await one(`insert into invoices (invoice_number, issue_date, subtotal_ugx, total_ugx, outstanding_ugx, status, created_at)
    values ('OLD-DEBT', '2020-01-01', 5000, 5000, 5000, 'unpaid', '2020-01-01') returning id`);
  await one(`insert into invoices (invoice_number, issue_date, subtotal_ugx, total_ugx, amount_paid_ugx, outstanding_ugx, status)
    select 'PAID-' || n, '2026-01-01', 100, 100, 100, 0, 'paid' from generate_series(1, 400) n`);
  const list = (await call('GET', '/api/finance/invoices', { as: admin })).body.invoices;
  assert.ok(list.some((i: { id: number }) => i.id === debt.id));
  assert.ok(list.length < 400);
});
