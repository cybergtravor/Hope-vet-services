import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { addDays, clinicToday } from '../src/lib/clinic-date.ts';
import { call, one, staff, stop } from './harness.ts';

const today = clinicToday();
let vet: string;
let admin: string;
before(async () => {
  vet = await staff('vet@clinic.test', 'veterinarian');
  admin = await staff('admin@clinic.test', 'admin');
});
after(stop);

const push = (as: string, mutations: unknown[]) => call('POST', '/api/sync/push', { as, body: { mutations } });
const create = (entityType: string, id: string, payload: Record<string, unknown>) => ({
  clientMutationId: id,
  entityType,
  operation: 'create',
  payload,
});

const dayOffline = [
  create('customers', 'day-customer-1', { fullName: 'Nabirye J', phone: '0700222333', location: 'Kitooro' }),
  create('farms', 'day-farm-0001', { customerMutationId: 'day-customer-1', farmName: 'Nabirye farm', location: 'Kitooro', primarySpecies: 'Goat' }),
  create('animals', 'day-animal-001', { customerMutationId: 'day-customer-1', farmMutationId: 'day-farm-0001', tagOrName: 'G-12', species: 'Goat' }),
  create('consultations', 'day-consult-01', { animalMutationId: 'day-animal-001', visitDate: today, presentingComplaint: 'Coughing for two days', diagnosis: 'Pneumonia' }),
  create('vaccinations', 'day-vaccine-01', { animalMutationId: 'day-animal-001', vaccineName: 'PPR', dateAdministered: today, nextDueDate: addDays(today, 365) }),
  create('dewormings', 'day-deworm-001', { animalMutationId: 'day-animal-001', productName: 'Albendazole', dateAdministered: today }),
];

test('a day of offline work arrives complete and linked, and sending it twice changes nothing', async () => {
  const first = await push(vet, dayOffline);
  assert.deepEqual(first.body.results.map((r: { status: string; message?: string }) => r.message ?? r.status), Array(6).fill('applied'));
  const second = await push(vet, dayOffline);
  assert.deepEqual(second.body.results.map((r: { status: string }) => r.status), Array(6).fill('duplicate'));
  const found = await one(`
    select count(*)::int as n, min(f.farm_name) as farm, min(k.diagnosis) as diagnosis, min(v.vaccine_name) as vaccine, min(d.product_name) as dewormer
    from animals a join customers c on c.id = a.customer_id join farms f on f.id = a.farm_id
      join consultations k on k.animal_id = a.id join vaccinations v on v.animal_id = a.id join dewormings d on d.animal_id = a.id
    where c.phone = '0700222333'`);
  assert.deepEqual(found, { n: 1, farm: 'Nabirye farm', diagnosis: 'Pneumonia', vaccine: 'PPR', dewormer: 'Albendazole' });
});

test('two devices changing the same record: the second is asked, not overwritten', async () => {
  for (const [table, entityType, field, column] of [
    ['customers', 'customers', 'notes', 'notes'],
    ['animals', 'animals', 'medicalWarnings', 'medical_warnings'],
    ['consultations', 'consultations', 'treatmentPlan', 'treatment_plan'],
  ]) {
    const { id, version } = await one(`select id, version from ${table} order by id desc limit 1`);
    const change = (device: string) => ({
      clientMutationId: `${entityType}-${device}-edit`,
      entityType,
      operation: 'update',
      baseVersion: version,
      payload: { id, [field]: `Changed on ${device}` },
    });
    // At the same moment, so a check followed by a separate write would let both through.
    const replies = await Promise.all([push(admin, [change('phone-a')]), push(admin, [change('phone-b')])]);
    const outcomes = replies.map((r) => r.body.results[0].status);
    assert.deepEqual([...outcomes].sort(), ['applied', 'conflict'], `${entityType}: ${JSON.stringify(replies.map((r) => r.body))}`);
    const kept = await one(`select ${column} as value from ${table} where id = $1`, [id]);
    assert.equal(kept.value, `Changed on ${outcomes[0] === 'applied' ? 'phone-a' : 'phone-b'}`);
  }
});

test('a record whose parent has not arrived waits; it is not lost or attached to something else', async () => {
  const orphan = create('animals', 'orphan-animal-1', { customerMutationId: 'never-sent-0001', tagOrName: 'Lost', species: 'Dog' });
  assert.equal((await push(vet, [orphan])).body.results[0].status, 'error');
  await push(vet, [create('customers', 'never-sent-0001', { fullName: 'Late Owner', phone: '0700444555', location: 'Abaita' })]);
  assert.equal((await push(vet, [orphan])).body.results[0].status, 'applied');
});
