import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { addDays, clinicToday } from '../src/lib/clinic-date.ts';
import { csvCell } from '../src/lib/export-csv.ts';
import { call, one, sql, staff, stop } from './harness.ts';

const today = clinicToday();
let admin: string;
let reception: string;
let animalId: number;
before(async () => {
  admin = await staff('admin@clinic.test', 'admin');
  reception = await staff('desk@clinic.test', 'receptionist');
  const owner = await one(`insert into customers (full_name, phone, location) values ('Okello P','0700000001','Kitooro') returning id`);
  animalId = (await one(`insert into animals (customer_id, tag_or_name, species) values ($1, 'Rex', 'Dog') returning id`, [owner.id])).id;
  await sql.query(
    `insert into vaccinations (animal_id, vaccine_name, date_administered, next_due_date, administered_by_name) values
     ($1, 'Rabies', $2, $3, 'Vet'), ($1, 'rabies', $4, $5, 'Vet'), ($1, 'DHPP', $2, $3, 'Vet')`,
    [animalId, addDays(today, -400), addDays(today, -35), addDays(today, -40), addDays(today, 325)],
  );
});
after(stop);

test('a repeated vaccine stops the old reminder; a missed one stays overdue', async () => {
  const list = await call('GET', '/api/clinic/reminders/upcoming?days=30', { as: admin });
  const due = list.body.items ?? list.body.reminders;
  assert.deepEqual(due.map((item: { label: string }) => item.label), ['Vaccine due: DHPP']);
  const overview = await call('GET', '/api/analytics/overview?days=90', { as: admin });
  assert.equal(overview.body.preventiveHealth.vaccinationsOverdue, 1);
});

test('clinic money totals are hidden from staff without report access', async () => {
  for (const path of ['/api/analytics/overview', '/api/reports/register/registrations', '/api/finance/reports', '/api/pharmacy/reports'])
    assert.equal((await call('GET', path, { as: reception })).status, 403, path);
});

test('the overview and the money report give the same totals', async () => {
  const product = await one(`insert into products (name, sku, category, sell_price_ugx, cost_price_ugx, stock_qty) values ('Salt lick','SL-1','Feeds',5000,3000,9) returning id`);
  const sold = await call('POST', '/api/pos/checkout', {
    as: admin,
    body: { clientMutationId: 'report-sale-0001', paymentMethod: 'cash', items: [{ productId: product.id, quantity: 2 }] },
  });
  assert.equal(sold.status, 201, JSON.stringify(sold.body));
  const overview = await call('GET', '/api/analytics/overview?days=30', { as: admin });
  const money = await call('GET', `/api/finance/reports?from=${addDays(today, -30)}&to=${today}`, { as: admin });
  assert.equal(overview.body.kpis.totalInvoicedUgx, 10000);
  assert.equal(money.body.reports.summary.totalRevenueUgx, 10000);
});

test('every clinic list loads and respects its dates', async () => {
  const get = (type: string, from: string, to: string) => call('GET', `/api/reports/register/${type}?from=${from}&to=${to}`, { as: admin });
  for (const type of ['registrations', 'animals', 'appointments', 'consultations', 'vaccinations', 'dewormings']) {
    const res = await get(type, addDays(today, -60), today);
    assert.equal(res.status, 200, `${type}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.report.columns.includes(res.body.report.category), type);
  }
  assert.equal((await get('vaccinations', addDays(today, -60), today)).body.report.rows.length, 1);
  assert.equal((await get('animals', today, today)).body.report.rows[0].Animal, 'Rex');
  assert.equal((await get('animals', addDays(today, 1), today)).status, 400);
  assert.equal((await get('constructor', today, today)).status, 404);
});

test('an owner’s change to an animal is recorded and raises its version', async () => {
  const email = 'owner@home.test';
  await call('GET', '/api/auth/me', { as: email });
  await sql.query(
    `update customers set user_id = (select id from users where email = $1), approval_status = 'approved'
     where id = (select customer_id from animals where id = $2)`,
    [email, animalId],
  );
  const res = await call('PATCH', `/api/customer/animals/${animalId}`, { as: email, body: { breed: 'Boerboel' } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.animal.version, 2);
  const log = await one(`select * from clinical_audit_logs where animal_id = $1 order by id desc limit 1`, [animalId]);
  assert.equal(log.action, 'updated_by_owner');
  assert.deepEqual([log.previous_snapshot.breed, log.new_snapshot.breed], [null, 'Boerboel']);
});

test('exported cells are safe in a spreadsheet', () => {
  assert.equal(csvCell('UGX 12,500'), '12500');
  assert.equal(csvCell('-UGX 300'), '-300');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+256700111222'), "'+256700111222");
  assert.equal(csvCell(-5), '-5');
});
