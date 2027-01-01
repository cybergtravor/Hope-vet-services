import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { call, one, sql, staff, stop, token } from './harness.ts';

let admin: string;
let receptionist: string;
before(async () => {
  admin = await staff('admin@clinic.test', 'admin');
  receptionist = await staff('reception@clinic.test', 'receptionist');
});
after(stop);

const upload = (name: string) => fs.writeFileSync(path.join(process.env['UPLOADS_DIR']!, name), 'file');
const fileCookie = async (as: string) => {
  const me = await call('GET', '/api/auth/me', { as });
  return me.headers.get('set-cookie')!.split(';')[0];
};

test('health reports the database and responses carry security headers', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.body.database, 'ok');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-powered-by'), null);
  assert.equal((await call('GET', '/api/nothing-here')).status, 404);
});

test('unreadable requests get a plain error, not a stack trace', async () => {
  const r = await call('POST', '/api/service-requests', { body: 'not an object' });
  assert.equal(r.status, 400);
  assert.ok(!JSON.stringify(r.body).includes('at '));
});

test('the listed owner becomes administrator only with a verified email', async () => {
  const unverified = await call('GET', '/api/auth/me', { token: token('owner@clinic.test', { verified: false }) });
  assert.notEqual(unverified.body.user?.roleSlug, 'admin');
  const verified = await call('GET', '/api/auth/me', { as: 'owner@clinic.test' });
  assert.equal(verified.body.user.roleSlug, 'admin', JSON.stringify(verified.body));
});

test('staff access waits for a verified email', async () => {
  const r = await call('GET', '/api/dashboard/overview', { token: token(receptionist, { verified: false }) });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'EMAIL_UNVERIFIED');
});

test('a revoked device must sign in again; the old sign-in cannot revive it', async () => {
  const device = { 'x-device-id': 'device-revoked-1' };
  const signedInAt = Math.floor(Date.now() / 1000) - 600;
  const old = token(receptionist, { signedInAt });
  assert.equal((await call('GET', '/api/auth/me', { token: old, headers: device })).status, 200);
  await sql.query(`update user_sessions set is_revoked=true, revoked_at=now() where device_id='device-revoked-1'`);
  const r = await call('GET', '/api/auth/me', { token: old, headers: { ...device, 'x-session-fresh': '1' } });
  assert.equal(r.status, 401);
  const fresh = token(receptionist, { signedInAt: Math.floor(Date.now() / 1000) + 5 });
  assert.equal(
    (await call('GET', '/api/auth/me', { token: fresh, headers: { ...device, 'x-session-fresh': '1' } })).status,
    200,
  );
});

test('a staff manager cannot hand out more access than they hold', async () => {
  await sql.query(`insert into rbac_roles (slug, name, description, permissions, is_staff) values
    ('hr', 'HR', 'Staff records', '["employees.view","employees.manage","dashboard.view"]', true)`);
  const hr = await staff('hr@clinic.test', 'hr');
  const make = (roleSlug: string) =>
    call('POST', '/api/admin/staff', {
      as: hr,
      body: { fullName: 'New Person', email: `${roleSlug}-new@clinic.test`, roleSlug, phone: '0700111222' },
    });
  for (const role of ['admin', 'accountant']) assert.equal((await make(role)).status, 403, role);
});

test('clinical files are private; website images are public', async () => {
  upload('hv-web-banner.jpg');
  upload('hv-cln-lab-1.pdf');
  const customerEmail = 'pet.owner@clinic.test';
  await call('GET', '/api/auth/me', { as: customerEmail });
  const user = await one('select id from users where email=$1', [customerEmail]);
  const customer = await one(
    `insert into customers (full_name, phone, user_id, approval_status) values ('Pet Owner', '0701', $1, 'approved') returning id`,
    [user.id],
  );
  assert.equal((await call('GET', '/uploads/hv-web-banner.jpg')).status, 200);
  assert.equal((await call('GET', '/uploads/hv-cln-lab-1.pdf')).status, 401);
  const get = async (as: string) =>
    (await call('GET', '/uploads/hv-cln-lab-1.pdf', { headers: { cookie: await fileCookie(as) } })).status;
  assert.equal(await get(admin), 200);
  assert.equal(await get(customerEmail), 403);
  await sql.query(
    `insert into animals (customer_id, tag_or_name, species, photo_url) values ($1, 'Rex', 'Dog', '/uploads/hv-cln-lab-1.pdf')`,
    [customer.id],
  );
  assert.equal(await get(customerEmail), 200);
  const forged = `hv_files=${user.id}.9999999999.forged`;
  assert.equal((await call('GET', '/uploads/hv-cln-lab-1.pdf', { headers: { cookie: forged } })).status, 401);
});

test('customers wait for approval and never reach staff or other customers’ data', async () => {
  const email = 'new.customer@clinic.test';
  const register = await call('POST', '/api/customer/register', {
    as: email,
    body: {
      fullName: 'New Customer',
      phone: '0772000111',
      location: 'Gulu',
      termsAccepted: true,
      privacyAccepted: true,
      clientMutationId: crypto.randomUUID(),
    },
  });
  assert.ok([200, 201].includes(register.status), JSON.stringify(register.body));
  assert.equal((await call('GET', '/api/customer/dashboard', { as: email })).status, 403);
  assert.equal((await call('GET', '/api/dashboard/overview', { as: email })).status, 403);
  const row = await one(`select id, approval_status from customers where full_name='New Customer'`);
  assert.equal(row.approval_status, 'pending_approval');
  const approve = (as: string) =>
    call('POST', `/api/vet/customer-approvals/${row.id}/approve`, { as, body: {} });
  assert.equal((await approve(email)).status, 403);
  const ok = await approve(admin);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const dash = await call('GET', '/api/customer/dashboard', { as: email });
  assert.equal(dash.status, 200);
  assert.ok(!JSON.stringify(dash.body).includes('Rex'));
});

test('an offline edit that is retried is not mistaken for a conflict', async () => {
  const c = await one(`insert into customers (full_name, phone) values ('Edit Me', '0703') returning id, version`);
  const body = {
    mutations: [
      {
        clientMutationId: crypto.randomUUID(),
        entityType: 'customers',
        operation: 'update',
        baseVersion: c.version,
        payload: { id: c.id, location: 'Lira' },
      },
    ],
  };
  const first = await call('POST', '/api/sync/push', { as: admin, body });
  assert.equal(first.body.results[0].status, 'applied');
  const second = await call('POST', '/api/sync/push', { as: admin, body });
  assert.equal(second.body.results[0].status, 'duplicate');
  assert.equal(second.body.results[0].serverId, c.id);
  const stale = { mutations: [{ ...body.mutations[0], clientMutationId: crypto.randomUUID() }] };
  assert.equal((await call('POST', '/api/sync/push', { as: admin, body: stale })).body.results[0].status, 'conflict');
});
