import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { clinicToday } from '../src/lib/clinic-date.ts';
import { call, one, sql, staff, stop } from './harness.ts';

let reception: string;
let vet: string;
before(async () => {
  reception = await staff('desk@clinic.test', 'receptionist');
  vet = await staff('vet@clinic.test', 'veterinarian');
});
after(stop);

const inDays = (days: number) => {
  const d = new Date(`${clinicToday()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const booking = (date: string, time = '10:00') => ({
  customerName: 'Grace N',
  phone: '0700123456',
  animalName: 'Simba',
  animalSpecies: 'Dog',
  serviceType: 'Consultation',
  appointmentDate: date,
  appointmentTime: time,
  location: 'Entebbe',
  description: 'Not eating since yesterday',
});

test('five people asking for one slot at the same moment: one gets it', async () => {
  const replies = await Promise.all(
    Array.from({ length: 5 }, () => call('POST', '/api/public/appointments', { body: booking(inDays(3)) })),
  );
  assert.deepEqual(replies.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
});

test('a request sent twice is stored once', async () => {
  const body = { ...booking(inDays(4)), clientMutationId: 'same-request-0001' };
  const first = await call('POST', '/api/public/appointments', { body });
  const second = await call('POST', '/api/public/appointments', { body });
  assert.equal(second.body.duplicate, true);
  assert.equal(second.body.appointment.bookingRef, first.body.appointment.bookingRef);
});

test('appointments cannot be booked in, or moved to, the past', async () => {
  const past = inDays(-1);
  assert.equal((await call('POST', '/api/public/appointments', { body: booking(past) })).status, 400);
  assert.equal((await call('POST', '/api/admin/appointments', { as: reception, body: booking(past) })).status, 400);
  const made = await call('POST', '/api/admin/appointments', { as: reception, body: booking(inDays(5)) });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const moved = await call('PATCH', `/api/admin/appointments/${made.body.appointment.id}`, {
    as: reception,
    body: { appointmentDate: past },
  });
  assert.equal(moved.status, 400);
});

test('a booking is found only with its reference and phone number', async () => {
  const made = await call('POST', '/api/public/appointments', { body: booking(inDays(6)) });
  const ref = made.body.appointment.bookingRef;
  const find = (phone: string) => call('GET', `/api/public/appointments/lookup?ref=${ref}&phone=${phone}`);
  assert.equal((await find('0799999999')).status, 404);
  const found = await find('0700123456');
  assert.equal(found.body.record.status, 'pending');
  assert.ok(!('staffNotes' in found.body.record) && !('photoUrl' in found.body.record));
});

test('a returning client who registers online is linked to their clinic record by staff', async () => {
  const clinic = await one(
    `insert into customers (full_name, phone, phone_normalized, location) values ('Sarah K','0701555666','256701555666','Kajjansi') returning id`,
  );
  await sql.query(
    `insert into animals (customer_id, tag_or_name, species) values ($1, 'Bella', 'Cattle')`,
    [clinic.id],
  );
  const email = 'sarah@clinic.test';
  const registered = await call('POST', '/api/customer/register', {
    as: email,
    body: {
      fullName: 'Sarah K',
      phone: '+256 701 555 666',
      location: 'Kajjansi',
      privacyAccepted: true,
      termsAccepted: true,
    },
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body));
  assert.equal(registered.body.customer.approvalStatus, 'pending_approval');
  assert.ok(!JSON.stringify(registered.body).includes('Bella'));
  const applicationId = registered.body.customer.id;
  assert.equal((await call('GET', '/api/customer/animals', { as: email })).status, 403);

  const url = `/api/vet/customer-approvals/${applicationId}`;
  const review = await call('GET', url, { as: vet });
  assert.deepEqual(
    review.body.clinicMatches.map((m: any) => [m.id, m.animalCount]),
    [[clinic.id, 1]],
  );
  const link = { clinicCustomerId: clinic.id };
  assert.equal((await call('POST', `${url}/link`, { as: email, body: link })).status, 403);
  assert.equal((await call('POST', `${url}/link`, { as: reception, body: link })).status, 403);
  assert.equal((await call('POST', `${url}/link`, { as: vet, body: link })).status, 200);

  const mine = await call('GET', '/api/customer/animals', { as: email });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.ok(JSON.stringify(mine.body).includes('Bella'));
  assert.equal((await call('POST', `${url}/approve`, { as: vet, body: {} })).status, 409);
  assert.equal((await call('POST', `${url}/link`, { as: vet, body: link })).status, 409);
});

test('an account cannot be linked to an unrelated clinic record', async () => {
  const other = await one(
    `insert into customers (full_name, phone, phone_normalized, location) values ('Someone Else','0702000111','256702000111','Kampala') returning id`,
  );
  const registered = await call('POST', '/api/customer/register', {
    as: 'peter@clinic.test',
    body: { fullName: 'Peter O', phone: '0703222333', location: 'Entebbe', privacyAccepted: true, termsAccepted: true },
  });
  const r = await call('POST', `/api/vet/customer-approvals/${registered.body.customer.id}/link`, {
    as: vet,
    body: { clinicCustomerId: other.id },
  });
  assert.equal(r.status, 409);
});
