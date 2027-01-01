/** Date-range lists of clinic work for the Reports screen. Each row is one saved record. */
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../db/index.ts';

export const MAX_REPORT_ROWS = 5000;

interface RegisterReport {
  label: string;
  /** Column holding the value the category filter compares with. */
  category: string;
  query: (from: string, to: string) => SQL;
}

/** Calendar day in Uganda of a timestamp (stored in UTC), so late-evening records fall on the right date. */
const localDay = (column: string) => sql.raw(`to_char(${column} at time zone 'UTC' at time zone 'Africa/Kampala', 'YYYY-MM-DD')`);

export const REGISTER_REPORTS = {
  registrations: {
    label: 'New clients',
    category: 'Status',
    query: (from, to) => sql`
      select ${localDay('created_at')} as "Date", full_name as "Client", phone as "Phone", location as "Area",
        customer_type as "Type", replace(approval_status::text, '_', ' ') as "Status"
      from customers where ${localDay('created_at')} between ${from} and ${to} order by created_at desc`,
  },
  animals: {
    label: 'Animals registered',
    category: 'Species',
    query: (from, to) => sql`
      select ${localDay('a.created_at')} as "Date", a.animal_code as "ID", a.tag_or_name as "Animal",
        a.species as "Species", a.breed as "Breed",
        case when a.is_group_or_flock then coalesce(a.head_count, 1) else 1 end as "Number", c.full_name as "Owner"
      from animals a left join customers c on c.id = a.customer_id
      where ${localDay('a.created_at')} between ${from} and ${to} order by a.created_at desc`,
  },
  appointments: {
    label: 'Appointments',
    category: 'Status',
    query: (from, to) => sql`
      select appointment_date as "Date", appointment_time as "Time", booking_ref as "Reference",
        customer_name as "Client", animal_name as "Animal", service_type as "Service",
        assigned_to_name as "Assigned to", replace(status::text, '_', ' ') as "Status"
      from appointments where appointment_date between ${from} and ${to}
      order by appointment_date desc, appointment_time desc`,
  },
  consultations: {
    label: 'Consultations',
    category: 'Vet',
    query: (from, to) => sql`
      select k.visit_date as "Date", a.tag_or_name as "Animal", a.species as "Species", c.full_name as "Owner",
        k.presenting_complaint as "Complaint", k.diagnosis as "Diagnosis", k.attending_vet_name as "Vet"
      from consultations k join animals a on a.id = k.animal_id left join customers c on c.id = a.customer_id
      where k.visit_date between ${from} and ${to} order by k.visit_date desc, k.id desc`,
  },
  vaccinations: {
    label: 'Vaccinations',
    category: 'Vaccine',
    query: (from, to) => sql`
      select v.date_administered as "Date", a.tag_or_name as "Animal", a.species as "Species", c.full_name as "Owner",
        v.vaccine_name as "Vaccine", v.batch_number as "Batch", v.next_due_date as "Next due",
        v.administered_by_name as "Given by"
      from vaccinations v join animals a on a.id = v.animal_id left join customers c on c.id = a.customer_id
      where v.date_administered between ${from} and ${to} order by v.date_administered desc, v.id desc`,
  },
  dewormings: {
    label: 'Deworming',
    category: 'Product',
    query: (from, to) => sql`
      select d.date_administered as "Date", a.tag_or_name as "Animal", a.species as "Species", c.full_name as "Owner",
        d.product_name as "Product", d.batch_number as "Batch", d.next_due_date as "Next due",
        d.administered_by_name as "Given by"
      from dewormings d join animals a on a.id = d.animal_id left join customers c on c.id = a.customer_id
      where d.date_administered between ${from} and ${to} order by d.date_administered desc, d.id desc`,
  },
} satisfies Record<string, RegisterReport>;

export type RegisterReportId = keyof typeof REGISTER_REPORTS;

export async function registerReport(id: RegisterReportId, from: string, to: string) {
  const report: RegisterReport = REGISTER_REPORTS[id];
  const result = await db.execute<Record<string, string | number | null>>(
    sql`${report.query(from, to)} limit ${MAX_REPORT_ROWS + 1}`,
  );
  const rows = result.rows.slice(0, MAX_REPORT_ROWS);
  return {
    label: report.label,
    category: report.category,
    columns: result.fields.map((f) => f.name),
    rows,
    truncated: result.rows.length > MAX_REPORT_ROWS,
  };
}
