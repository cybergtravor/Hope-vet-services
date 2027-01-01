# Database Documentation — Hope Veterinary Services

## Engine & ORM Overview
- **Database Engine:** PostgreSQL (Cloud SQL, `public` schema)
- **Connection Layer:** `pg.Pool` (max 10 connections, 15s timeout) in `src/db/index.ts`
- **ORM:** Drizzle ORM (`src/db/schema.ts`)
- **Migration Tool:** Drizzle Kit (`src/db/drizzle.config.ts`)
- **Scale:** **6 PostgreSQL enums** and **48 relational tables**

> **No Supabase / RLS Notice**
> This application does **not** use Supabase or PostgreSQL Row Level Security (RLS) policies. All database queries run server-side through Express (`server.ts` and `src/routes/*.ts`) using the `SQL_USER` account. Access control and tenant isolation are enforced in Express middleware (`requireAuth`, `requireRole`, `requirePermission` in `src/middleware/auth.ts`) and scoped queries (notably `resolveOwnCustomer(req.appUser)` in `src/routes/phase10.ts`).

---

## PostgreSQL Enums (6)

| Enum Name | Allowed Values |
| :--- | :--- |
| `user_role` | `admin`, `veterinarian`, `pharmacist`, `receptionist`, `field_officer`, `customer` |
| `service_request_status` | `pending`, `scheduled`, `completed`, `cancelled` |
| `appointment_status` | `pending`, `confirmed`, `rescheduled`, `completed`, `cancelled`, `no_show` |
| `contact_message_status` | `new`, `read`, `replied` |
| `stock_transaction_type` | `purchase`, `sale`, `dispensed`, `adjustment`, `expired`, `return`, `transfer`, `damaged`, `stocktake` |
| `invoice_status` | `draft`, `unpaid`, `partial`, `paid`, `void` |

---

## Complete Table Reference (48 Tables)

### 1. Identity, RBAC, Sessions & Auditing
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `users` | `id`, `uid` (text), `email`, `full_name`, `phone`, `role` (`user_role`), `role_slug`, `job_title`, `is_active`, `last_login_at`, `deactivated_at` | `uid` UNIQUE | Authenticated Firebase users and pre-registered staff (`uid` starts with `pending:` until first login). |
| `rbac_roles` | `id`, `slug`, `name`, `description`, `is_system`, `is_staff`, `permissions` (jsonb string[]) | `slug` UNIQUE | Dynamic role definitions (10 built-in + custom admin roles). |
| `user_sessions` | `id`, `user_id`, `device_id`, `device_label`, `user_agent`, `ip_address`, `is_revoked`, `last_seen_at` | FK `user_id -> users.id` (`CASCADE`) | Tracks active/revoked sign-in sessions per device for remote logout. |
| `user_devices` | `id`, `user_id`, `device_id`, `device_label`, `platform`, `browser`, `is_trusted`, `is_blocked`, `last_seen_at` | FK `user_id -> users.id` (`CASCADE`); UNIQUE INDEX `user_devices_user_device_uniq (user_id, device_id)` | Tracks staff devices; blocked devices receive HTTP 403. |
| `staff_activity_logs` | `id`, `user_id`, `actor_name`, `action`, `entity_type`, `entity_id`, `summary`, `created_at` | FK `user_id -> users.id` (`SET NULL`) | Non-blocking audit feed of staff actions shown on dashboard. |

### 2. Customers, Farms & Animal Patients
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `customers` | `id`, `client_mutation_id`, `user_id`, `full_name`, `phone`, `email`, `location`, `customer_type`, `notes`, `version` | `client_mutation_id` UNIQUE; FK `user_id -> users.id` (`SET NULL`) | Clinic clients & farmers. `user_id` strictly isolates Customer Portal data. |
| `farms` | `id`, `client_mutation_id`, `customer_id`, `farm_name`, `location`, `primary_species`, `size_description`, `notes`, `version` | `client_mutation_id` UNIQUE; FK `customer_id -> customers.id` (`CASCADE`) | Client farms supporting herd/field visit tracking. |
| `animals` | `id`, `animal_code`, `client_mutation_id`, `customer_id`, `farm_id`, `tag_or_name`, `species`, `breed`, `sex`, `date_of_birth`, `estimated_age`, `weight_kg`, `color_or_markings`, `identification_marks`, `microchip_or_tag`, `photo_url`, `registration_date`, `is_group_or_flock`, `head_count`, `status`, `notes`, `version` | `animal_code` UNIQUE; `client_mutation_id` UNIQUE; FK `customer_id -> customers.id` (`CASCADE`), `farm_id -> farms.id` (`SET NULL`) | Individual pets/livestock or flocks (`HVS-ANM-YYYY-XXXX`). |
| `species_configs` | `id`, `name`, `is_system`, `is_active` | `name` UNIQUE | Built-in and custom animal species options. |
| `patient_attachments` | `id`, `animal_id`, `category`, `title`, `file_url`, `notes`, `uploaded_by_name` | FK `animal_id -> animals.id` (`CASCADE`) | Photos, X-rays, lab reports, and consent documents linked to patients. |
| `follow_up_visits` | `id`, `animal_id`, `consultation_id`, `due_date`, `reason`, `status`, `notes` | FK `animal_id -> animals.id` (`CASCADE`), `consultation_id -> consultations.id` (`SET NULL`) | Scheduled patient follow-up reminders. |

### 3. Clinical Care & Field Visits
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `consultations` | `id`, `client_mutation_id`, `animal_id`, `attending_user_id`, `visit_date`, `presenting_complaint`, `medical_history`, `clinical_findings`, `temperature_c`, `pulse_bpm`, `respiratory_rate_rpm`, `weight_kg`, `other_observations`, `diagnosis`, `treatment_plan`, `follow_up_date`, `follow_up_recommendations`, `doctor_notes`, `status` (`draft \| signed \| completed`), `signed_at`, `signed_by_name`, `consultation_fee_ugx`, `version` | `client_mutation_id` UNIQUE; FK `animal_id -> animals.id` (`CASCADE`), `attending_user_id -> users.id` (`SET NULL`) | Clinical examinations. Signed/completed rows are immutable against offline overwrite. |
| `prescriptions` | `id`, `client_mutation_id`, `consultation_id`, `animal_id`, `product_id`, `medication_name`, `strength`, `dosage`, `route`, `frequency`, `duration`, `quantity`, `dispensed_qty`, `batch_id`, `batch_number`, `expiry_date`, `withdrawal_period`, `instructions`, `parent_prescription_id`, `amendment_reason`, `status`, `dispensed_by_user_id`, `dispensed_by_name`, `dispensed_at`, `version` | `client_mutation_id` UNIQUE; FK `consultation_id -> consultations.id` (`CASCADE`), `animal_id -> animals.id` (`CASCADE`), `product_id -> products.id` (`SET NULL`), `batch_id -> product_batches.id` (`SET NULL`), `dispensed_by_user_id -> users.id` (`SET NULL`) | Prescriptions with non-destructive amendment chain (`parent_prescription_id`). |
| `vaccinations` | `id`, `client_mutation_id`, `animal_id`, `product_id`, `vaccine_name`, `batch_number`, `date_administered`, `next_due_date`, `administered_by_user_id`, `administered_by_name`, `notes` | `client_mutation_id` UNIQUE; FK `animal_id -> animals.id` (`CASCADE`), `product_id -> products.id` (`SET NULL`), `administered_by_user_id -> users.id` (`SET NULL`) | Immunisation records and booster reminders. |
| `dewormings` | `id`, `client_mutation_id`, `animal_id`, `product_id`, `product_name`, `batch_number`, `date_administered`, `next_due_date`, `administered_by_user_id`, `administered_by_name`, `notes` | `client_mutation_id` UNIQUE; FK `animal_id -> animals.id` (`CASCADE`), `product_id -> products.id` (`SET NULL`), `administered_by_user_id -> users.id` (`SET NULL`) | Parasite control records and next-due tracking. |
| `lab_orders` | `id`, `animal_id`, `consultation_id`, `patient_name`, `category`, `test_type`, `sample_type`, `status`, `result_summary`, `attachment_url`, `ordered_by_user_id`, `verified_by_user_id`, `verified_by_name`, `verified_at`, `ordered_date`, `completed_date` | FKs `animal_id`, `consultation_id`, `ordered_by_user_id`, `verified_by_user_id` (`SET NULL`) | Laboratory requests, attachments, and verification audit. |
| `surgeries` | `id`, `client_mutation_id`, `animal_id`, `consultation_id`, `procedure_name`, `surgery_date`, `surgeon_name`, `anaesthesia_notes`, `pre_op_notes`, `post_op_notes`, `outcome`, `status`, `version` | `client_mutation_id` UNIQUE; FK `animal_id -> animals.id` (`CASCADE`), `consultation_id -> consultations.id` (`SET NULL`) | Surgical procedures with optimistic `version` locking. |
| `hospitalisations` | `id`, `animal_id`, `admission_date`, `ward_or_cage`, `reason`, `status`, `monitoring_notes`, `treatment_summary`, `discharge_date`, `discharge_instructions`, `admitted_by_name`, `discharged_by_name`, `version` | FK `animal_id -> animals.id` (`CASCADE`) | Inpatient ward admissions and discharges. |
| `farm_visits` | `id`, `client_mutation_id`, `customer_id`, `farm_id`, `assigned_user_id`, `visit_date`, `purpose`, `location`, `findings`, `recommendations`, `status` (`service_request_status`), `fee_ugx`, `version` | `client_mutation_id` UNIQUE; FK `customer_id -> customers.id` (`CASCADE`), `farm_id -> farms.id` (`SET NULL`), `assigned_user_id -> users.id` (`SET NULL`) | Scheduled and completed on-farm visits. |

### 4. Pharmacy, Inventory, POS & Suppliers
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `product_categories` | `id`, `slug`, `name`, `is_system`, `is_active` | `slug` UNIQUE | 13 built-in official categories plus custom categories. |
| `products` | `id`, `client_mutation_id`, `sku`, `barcode`, `name`, `category`, `description`, `image_url`, `unit`, `cost_price_ugx`, `sell_price_ugx`, `wholesale_price_ugx`, `price_approved`, `stock_qty`, `reorder_level`, `expiry_date`, `batch_number`, `requires_prescription`, `is_active`, `version` | `client_mutation_id`, `sku`, `barcode` UNIQUE | Pharmacy & shop master product catalog. |
| `product_batches` | `id`, `product_id`, `supplier_id`, `batch_number`, `manufacturing_date`, `expiry_date`, `purchase_price_ugx`, `quantity_received`, `quantity_remaining`, `location`, `is_active` | FK `product_id -> products.id` (`CASCADE`), `supplier_id -> suppliers.id` (`SET NULL`) | Batch-level expiry, cost, and quantity tracking. |
| `stock_transactions` | `id`, `client_mutation_id`, `product_id`, `batch_id`, `transaction_type`, `quantity_change`, `balance_after`, `unit_cost_ugx`, `from_location`, `to_location`, `reason`, `reference`, `notes`, `recorded_by_user_id` | `client_mutation_id` UNIQUE; FK `product_id -> products.id` (`RESTRICT`), `batch_id -> product_batches.id` (`SET NULL`), `recorded_by_user_id -> users.id` (`SET NULL`) | Immutable stock movement audit ledger. |
| `sale_returns` | `id`, `invoice_id`, `return_number`, `return_date`, `reason`, `refund_method`, `refund_amount_ugx`, `processed_by_user_id`, `processed_by_name`, `restocked`, `items_json` (jsonb) | `return_number` UNIQUE; FK `invoice_id -> invoices.id` (`CASCADE`), `processed_by_user_id -> users.id` (`SET NULL`) | Customer returns & refunds with restock flag. |
| `suppliers` | `id`, `name`, `contact_person`, `phone`, `email`, `location`, `category`, `credit_terms`, `balance_ugx`, `notes`, `is_active` | — | Approved suppliers and payable balances. |
| `purchases` | `id`, `supplier_id`, `reference_number`, `grn_number`, `supplier_invoice_number`, `purchase_date`, `received_date`, `total_ugx`, `amount_paid_ugx`, `payment_status`, `status`, `notes`, `recorded_by_user_id` | `reference_number`, `grn_number` UNIQUE; FKs `supplier_id`, `recorded_by_user_id` (`SET NULL`) | Supplier purchase orders & Goods Received Notes (GRNs). |
| `purchase_items` | `id`, `purchase_id`, `product_id`, `batch_number`, `manufacturing_date`, `expiry_date`, `quantity_ordered`, `quantity_received`, `unit_cost_ugx`, `line_total_ugx` | FK `purchase_id -> purchases.id` (`CASCADE`), `product_id -> products.id` (`RESTRICT`) | Line items for purchase orders and batch receipts. |
| `supplier_payments` | `id`, `supplier_id`, `purchase_id`, `payment_date`, `amount_ugx`, `payment_method`, `reference`, `notes`, `recorded_by_user_id`, `recorded_by_name` | FK `supplier_id -> suppliers.id` (`CASCADE`), `purchase_id`, `recorded_by_user_id` (`SET NULL`) | Payments reducing supplier balances. |

### 5. Finance, Invoices, Payments & Cash Registers
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `invoices` | `id`, `client_mutation_id`, `invoice_number`, `invoice_type`, `customer_id`, `issued_by_user_id`, `cashier_user_id`, `cashier_name`, `issue_date`, `subtotal_ugx`, `discount_ugx`, `tax_rate_pct`, `tax_ugx`, `total_ugx`, `amount_paid_ugx`, `outstanding_ugx`, `amount_tendered_ugx`, `change_ugx`, `due_date`, `payment_method`, `credit_approved_by`, `status` (`invoice_status`), `reconciliation_flag`, `reconciliation_note`, `is_offline_sale`, `is_reversed`, `reversal_of_invoice_id`, `reversal_reason`, `notes`, `version` | `client_mutation_id`, `invoice_number` UNIQUE; FKs `customer_id`, `issued_by_user_id`, `cashier_user_id` (`SET NULL`) | POS & clinic invoices (reversal-only; supports offline reconciliation flags). |
| `invoice_items` | `id`, `invoice_id`, `product_id`, `batch_id`, `batch_number`, `revenue_stream`, `description`, `pricing_tier`, `quantity`, `cost_price_ugx`, `unit_price_ugx`, `discount_ugx`, `line_total_ugx` | FK `invoice_id -> invoices.id` (`CASCADE`), `product_id`, `batch_id` (`SET NULL`) | Invoice line items categorized into 12 revenue streams. |
| `payments` | `id`, `client_mutation_id`, `payment_number`, `invoice_id`, `customer_id`, `payment_date`, `amount_ugx`, `payment_method`, `reference`, `verification_status`, `verified_by_user_id`, `verified_by_name`, `verified_at`, `is_reversal`, `reversed_payment_id`, `reversal_reason`, `is_offline`, `recorded_by_user_id`, `recorded_by_name`, `notes` | `client_mutation_id`, `payment_number` UNIQUE; FKs `invoice_id`, `customer_id`, `verified_by_user_id`, `recorded_by_user_id` (`SET NULL`) | Customer payment ledger. Electronic methods default to `unverified`. |
| `expense_categories` | `id`, `slug`, `name`, `is_system`, `is_active` | `slug` UNIQUE | 9 built-in expense categories plus custom categories. |
| `expenses` | `id`, `client_mutation_id`, `reference_number`, `expense_date`, `category`, `payee`, `description`, `amount_ugx`, `payment_method`, `payment_reference`, `verification_status`, `is_reversal`, `reversed_expense_id`, `reversal_reason`, `is_offline`, `recorded_by_name`, `recorded_by_user_id`, `version` | `client_mutation_id`, `reference_number` UNIQUE; FK `recorded_by_user_id -> users.id` (`SET NULL`) | Reversal-only operating expense ledger. |
| `cash_registers` | `id`, `register_name`, `session_code`, `cashier_user_id`, `cashier_name`, `opened_at`, `closed_at`, `opening_balance_ugx`, `expected_closing_ugx`, `actual_closing_ugx`, `variance_ugx`, `variance_note`, `status`, `reconciled_by_name`, `reconciled_at` | `session_code` UNIQUE; FK `cashier_user_id -> users.id` (`SET NULL`) | Cashier shift sessions and variance reconciliation. |
| `cash_movements` | `id`, `client_mutation_id`, `register_id`, `movement_type`, `direction`, `amount_ugx`, `reference`, `reason`, `recorded_by_user_id`, `recorded_by_name` | `client_mutation_id` UNIQUE; FK `register_id -> cash_registers.id` (`CASCADE`), `recorded_by_user_id -> users.id` (`SET NULL`) | Cash in/out ledger attached to register sessions. |

### 6. Appointments, Public Intake & Offline Sync Audit
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `service_requests` | `id`, `booking_ref`, `client_mutation_id`, `customer_id`, `request_kind`, `full_name`, `phone`, `email`, `location`, `animal_type`, `animal_count`, `service_type`, `urgency`, `preferred_contact_method`, `preferred_date`, `notes`, `staff_notes`, `photo_url`, `status` | `booking_ref`, `client_mutation_id` UNIQUE; FK `customer_id -> customers.id` (`SET NULL`) | Public/customer consultation, urgent on-call, and product enquiry requests. |
| `appointments` | `id`, `booking_ref`, `client_mutation_id`, `customer_id`, `customer_name`, `phone`, `email`, `animal_name`, `animal_species`, `breed`, `animal_age`, `service_type`, `appointment_date`, `appointment_time`, `location`, `description`, `additional_info`, `status` (`appointment_status`), `staff_notes`, `confirmed_at`, `confirmed_by_user_id` | `booking_ref`, `client_mutation_id` UNIQUE; FKs `customer_id`, `confirmed_by_user_id` (`SET NULL`) | Scheduled appointments with active-status slot conflict prevention. |
| `contact_messages` | `id`, `client_mutation_id`, `full_name`, `phone`, `email`, `subject`, `message`, `status` (`contact_message_status`) | `client_mutation_id` UNIQUE | General public contact form submissions. |
| `sync_logs` | `id`, `client_mutation_id`, `device_id`, `user_id`, `entity_type`, `operation`, `status`, `details` (jsonb), `created_at` | FK `user_id -> users.id` (`SET NULL`) | Audit log of offline sync outcomes (`applied \| duplicate \| conflict \| error`). |

### 7. Website CMS & Veterinarian Portfolio
| Table | Key Columns & Types | Unique / FK Constraints | Purpose |
| :--- | :--- | :--- | :--- |
| `blog_posts` | `id`, `slug`, `title`, `excerpt`, `seo_description`, `content`, `category`, `cover_image_url`, `author_name`, `is_published`, `published_at` | `slug` UNIQUE | CMS-managed Animal Health Blog articles. |
| `testimonials` | `id`, `client_name`, `role_or_location`, `animal_or_service`, `quote`, `is_approved` | — | Client testimonials (hidden until `is_approved = true`). |
| `site_settings` | `id`, `key`, `value` (jsonb), `updated_at` | `key` UNIQUE | Key/value dynamic settings (`public_website_settings`). |
| `services_content` | `id`, `slug`, `title`, `category`, `summary`, `description`, `animals_covered`, `what_to_expect` (jsonb), `when_to_seek_help` (jsonb), `image_url`, `related_slugs` (jsonb), `is_published`, `sort_order` | `slug` UNIQUE | Editable content for the 12 service detail pages. |
| `portfolio_education` | `id`, `institution`, `qualification`, `course`, `completion_year`, `certificates`, `entry_type`, `notes`, `is_published`, `sort_order` | — | Education, training, and workshop entries. |
| `portfolio_experience` | `id`, `organization`, `job_title`, `responsibilities`, `start_date`, `end_date`, `is_current`, `achievements`, `is_published`, `sort_order` | — | Employment history and achievements. |
| `portfolio_practice_areas` | `id`, `title`, `description`, `is_published`, `sort_order` | — | Editable areas of veterinary practice. |
| `portfolio_cases` | `id`, `title`, `species`, `presenting_concern`, `examination_summary`, `treatment_approach`, `outcome`, `photo_urls` (jsonb), `case_date`, `customer_consent`, `is_published` | — | Case studies (strictly gated by `customer_consent` AND `is_published`). |
| `portfolio_gallery` | `id`, `title`, `category`, `caption`, `image_url`, `taken_date`, `is_published`, `sort_order` | — | Uploaded professional clinic/field photos. |

---

## Key Entity Relationships & Drizzle Relations
- `customers` 1 -> many `farms`, `animals`, `farm_visits`, `invoices`, `appointments`, `service_requests`, `payments`
- `farms` 1 -> many `animals`, `farm_visits`
- `animals` 1 -> many `consultations`, `prescriptions`, `vaccinations`, `dewormings`, `lab_orders`, `surgeries`, `hospitalisations`, `patient_attachments`, `follow_up_visits`
- `consultations` 1 -> many `prescriptions`, `lab_orders`, `surgeries`, `follow_up_visits`
- `products` 1 -> many `product_batches`, `stock_transactions`, `purchase_items`, `invoice_items`
- `suppliers` 1 -> many `purchases`, `product_batches`, `supplier_payments`
- `invoices` 1 -> many `invoice_items`, `sale_returns`, `payments`
- `cash_registers` 1 -> many `cash_movements`
- `users` 1 -> many `user_sessions`, `user_devices`, `staff_activity_logs`

Drizzle `relations(...)` definitions exist in `src/db/schema.ts` for `customersRelations`, `farmsRelations`, `animalsRelations`, `consultationsRelations`, and `invoicesRelations`.

---

## Startup Seeders & Database Functions
This application performs data seeding in TypeScript application code (no PL/pgSQL stored procedures are defined in this repository):
- `ensureBuiltinRoles()` (`src/db/users.ts`) — seeds 10 roles into `rbac_roles`.
- `ensureDefaultSpecies()` (`src/routes/phase7.ts`) — seeds 10 default species into `species_configs`.
- `ensureDefaultProductCategories()` (`src/routes/phase8.ts`) — seeds 13 official categories into `product_categories`.
- `ensureDefaultExpenseCategories()` (`src/routes/phase9.ts`) — seeds 9 official categories into `expense_categories`.

All seeders use `ON CONFLICT DO NOTHING` so administrator edits are preserved across restarts.

---

## Schema Changes, Backups & Recovery
1. Edit `src/db/schema.ts` (avoid removing columns used by existing sync payloads).
2. Push changes using `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD`:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts --force
   ```
3. Back up both PostgreSQL (`pg_dump` or Cloud SQL automated snapshots) **and** the `uploads/` folder on a regular schedule.
4. Never commit database credentials, dumps, or private customer data to Git.

---

## Client-Side Mirror (IndexedDB / Dexie)
See `src/lib/offline-db.ts` (`hope_veterinary_offline_db`, schema version **7**):
- Entity mirrors: `customers`, `farms`, `animals`, `appointments`, `consultations`, `prescriptions`, `vaccinations`, `dewormings`, `surgeries`, `products`, `productBatches`, `stockTransactions`, `sales`, `saleItems`, `invoices`, `payments`, `cashMovements`, `expenses`, `farmVisits`, `serviceRequests`, `contactMessages`.
- Sync & storage: `syncQueue`, `syncHistory`, `pendingFiles` (Blob storage), `authorizedUsers`, `dashboardCache`, `customerCache` (`cust:<uid>:...`), `offlineMeta`.
