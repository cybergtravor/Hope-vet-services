# Database

PostgreSQL, 57 tables. `src/db/schema.ts` defines every table, column, link and index. The SQL that
builds them is in `drizzle/`. The database is reached only from the server.

## Conventions

- **Times** are stored in UTC without a zone. Dates people choose, such as visit, due and sale dates,
  are plain dates in Uganda time. Use `clinicToday()` from `src/lib/clinic-date.ts`, not the computer's
  date.
- **Money** is in Uganda shillings in `numeric` columns whose names end in `_ugx`.
- **`client_mutation_id`** is unique. It stops a record sent twice from a phone being saved twice.
- **`version`** goes up with each change. A change made against an older version is reported as a
  conflict.
- Animals, clients, invoices and stock movements are not deleted from the screens. They are closed,
  merged or reversed.

## Tables

### People and access

| Table | Holds | Linked to |
| :--- | :--- | :--- |
| `users` | Everyone who can sign in | |
| `rbac_roles` | Roles and their permissions | |
| `user_sessions`, `user_devices` | Where each person is signed in, and blocked devices | users |
| `staff_activity_logs` | Who did what | users |
| `customers` | Clients, including approval status. One sign-in belongs to one client at most | users |
| `customer_approval_history` | Every approval decision, with its reason | customers, users |
| `customer_feedback` | Ratings and complaints | customers, appointments, consultations, farm_visits, invoices, users |

### Animals and care

| Table | Holds | Linked to |
| :--- | :--- | :--- |
| `farms`, `farm_visits`, `herd_events` | Farms, visits, and births, deaths and sales in a herd | customers, farms, farm_visits, users |
| `animals` | An animal, or a herd or flock counted together | customers, farms |
| `consultations` | Findings, diagnosis and treatment | animals, users |
| `prescriptions` | Medicine, dose, and what has been given out | animals, consultations, products, product_batches, invoices, users |
| `vaccinations`, `dewormings` | Doses and next due dates | animals, products, users |
| `lab_orders`, `surgeries`, `hospitalisations` | Tests, operations and stays | animals, consultations (not stays), users (lab) |
| `patient_attachments` | Photos and documents | animals |
| `follow_up_visits`, `clinical_reminders_log` | Return visits, and reminders sent | animals, consultations, customers, users |
| `clinical_audit_logs` | Old and new values of changed clinical records | animals, users |
| `species_configs` | Species to choose from | |

### Pharmacy, shop and suppliers

| Table | Holds | Linked to |
| :--- | :--- | :--- |
| `product_categories`, `products` | What is sold. `stock_qty` is the running total | |
| `product_batches` | Quantity left and expiry for each batch | products, suppliers |
| `stock_transactions` | Every movement, with a reason and the balance after it | products, product_batches, users |
| `suppliers`, `purchases`, `purchase_items`, `supplier_payments` | Buying and what is owed | each other, products, users |

### Money

| Table | Holds | Linked to |
| :--- | :--- | :--- |
| `invoices`, `invoice_items` | Sales and service bills. A sale can use several batches, one line each | customers, consultations, farm_visits, products, product_batches, users |
| `payments` | Money received, whether it has been checked, and reversals | invoices, customers, users |
| `sale_returns` | Goods returned and money given back | invoices, users |
| `expense_categories`, `expenses` | Money spent, and reversals | users |
| `cash_registers`, `cash_movements` | Till shifts and every cash movement in them | users |

### Requests, messages and syncing

| Table | Holds | Linked to |
| :--- | :--- | :--- |
| `appointments`, `service_requests` | Bookings and on-call or product requests | customers, users |
| `contact_messages` | Messages from the website | |
| `notifications`, `notification_reads`, `notification_deliveries`, `notification_preferences` | Alerts, and how they were sent | users, customers |
| `sync_logs` | The result of each record sent from a device | users |

### Website

`site_settings`, `services_content`, `blog_posts`, `testimonials`, and `portfolio_education`,
`portfolio_experience`, `portfolio_practice_areas`, `portfolio_cases`, `portfolio_gallery`. None link to
clinic records.

## Changing the structure

1. Edit `src/db/schema.ts`.
2. Run `npm run db:generate` and **read the SQL it writes**. Renames can come out as a delete followed
   by a new column.
3. Apply it to a copy of the data with `npm run db:migrate`, then run `npm test`.
4. Commit the schema and the migration together. Never edit a migration that has been applied.

Do not use `drizzle-kit push` on a database with real data. It changes tables without leaving a record
and can drop columns.

Each migration runs in a transaction: if it fails, nothing from it is kept.

| Migration | What it does |
| :--- | :--- |
| `0000_baseline` | The structure as it was before migrations were introduced |
| `0001_integrity_and_indexes` | Adds missing indexes and links, allows one client per sign-in, and corrects balances on invoices with returned goods |

## Starting data

When the server starts it adds the built-in roles, and the species and categories are added when first
needed. Existing rows are left alone. No sample clients, animals, sales or reviews are created.

Backups and restoring are covered in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).
