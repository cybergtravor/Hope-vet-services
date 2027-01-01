# Database Schema — Hope Veterinary Services

Engine: **PostgreSQL** (Cloud SQL, `public` schema), managed via **Drizzle ORM** (`src/db/schema.ts`).

## Enums
- `user_role`: `'admin' | 'veterinarian' | 'pharmacist' | 'receptionist' | 'field_officer' | 'customer'`
- `service_request_status`: `'pending' | 'scheduled' | 'completed' | 'cancelled'`
- `appointment_status`: `'pending' | 'confirmed' | 'rescheduled' | 'completed' | 'cancelled' | 'no_show'`
- `contact_message_status`: `'new' | 'read' | 'replied'`
- `stock_transaction_type`: `'purchase' | 'sale' | 'dispensed' | 'adjustment' | 'expired' | 'return' | 'transfer' | 'damaged' | 'stocktake'`
- `invoice_status`: `'draft' | 'unpaid' | 'partial' | 'paid' | 'void'`

## Tables (48)
| Table | Columns | Purpose |
| :--- | :--- | :--- |
| `users` | 13 | Authenticated & pre-authorised accounts (`uid` unique, `email`, `full_name`, `phone`, `role`, `role_slug`, `job_title`, `is_active`, `last_login_at`, `deactivated_at`). |
| `customers` | 12 | Clinic clients and farmers linked optionally to `users.id`. Includes `client_mutation_id`, `version`. |
| `farms` | 11 | Farms belonging to `customers.id`, recording location, primary species, and size notes. |
| `animals` | 24 | Individual pets/livestock or flocks with unique `animal_code`, `estimated_age`, `identification_marks`, `microchip_or_tag`, `photo_url`, `registration_date`, and optimistic `version`. |
| `products` | 22 | Pharmacy & shop inventory (`sku` unique, `barcode` unique nullable, category, `description`, `image_url`, unit, UGX cost/retail/`wholesale_price_ugx`, `price_approved`, `stock_qty`, `reorder_level`, expiry, batch, Rx flag). |
| `stock_transactions` | 15 | Immutable audit ledger for purchases, sales, dispensing, adjustments, transfers, damaged, expired, stock-take, and returns (`batch_id`, `balance_after`, `from_location`, `to_location`, `reason`). |
| `consultations` | 25 | Veterinary examinations with medical history, vitals (temp, pulse, resp, weight), observations, diagnosis, treatment, follow-up recommendations, doctor notes, `status` (`draft | signed | completed`), signature audit, and `version`. |
| `prescriptions` | 26 | Medications linked optionally to `products.id` & `product_batches.id`, with `strength`, `route`, `quantity`, `dispensed_qty`, batch/expiry audit, `dispensed_by_name`, non-destructive `parent_prescription_id`, `amendment_reason`, `status`, and `version`. |
| `vaccinations` | 12 | Vaccination records linked optionally to `products.id`, with batch number, date administered, `administered_by_name`, and next due date. |
| `farm_visits` | 15 | Scheduled and completed field visits with purpose, findings, recommendations, status, and UGX fee. |
| `invoices` | 32 | POS and clinic invoices (`invoice_number` unique, `invoice_type`, cashier audit, tendered/change, credit approver, `tax_rate_pct`, `tax_ugx`, `outstanding_ugx`, `due_date`, `is_reversed`, `reversal_of_invoice_id`, `reversal_reason`, `reconciliation_flag`, `reconciliation_note`, `is_offline_sale`, payment method, status). |
| `invoice_items` | 13 | Line items referencing `invoices.id`, `products.id`, `product_batches.id`, `revenue_stream` (12 streams), `pricing_tier`, `cost_price_ugx`, and `discount_ugx`. |
| `expenses` | 18 | Auditable reversal-only operating expense ledger (`reference_number` unique, `payee`, `payment_reference`, `verification_status`, `is_reversal`, `reversed_expense_id`, `reversal_reason`, `is_offline`, `recorded_by_name`, `version`). |
| `service_requests` | 20 | Public consultation, on-call (`request_kind`, `animal_count`, `urgency`, `preferred_contact_method`, `photo_url`, `booking_ref`, `email`, `staff_notes`), and product enquiry requests with optional `customer_id` FK (`customers.id`, `onDelete: set null`) and offline `client_mutation_id`. |
| `appointments` | 23 | Scheduled customer appointments with unique `booking_ref`, optional `customer_id` FK (`customers.id`, `onDelete: set null`), 6-state `appointment_status`, transactional double-booking prevention, `staff_notes`, and confirmation audit fields. |
| `contact_messages` | 9 | General public contact form submissions with `contact_message_status` (`new`, `read`, `replied`) and offline `client_mutation_id`. |
| `sync_logs` | 9 | Audit trail of offline mutation sync outcomes (`applied`, `duplicate`, `conflict`, `error`) per device and user. |
| `blog_posts` | 13 | CMS-managed Animal Health Blog articles (`slug` unique, `seo_description`, `is_published`, author defaults to `Mukisa Isa`). |
| `testimonials` | 8 | CMS-managed genuine client testimonials (hidden until `is_approved = true`). |
| `site_settings` | 4 | Key/value JSONB settings for supplied opening hours, social links, portrait URL, designation, intro, and biography override. |
| `portfolio_education` | 12 | Editable education, additional training, and workshop records for Mukisa Isa. |
| `portfolio_experience` | 12 | Editable employment history, responsibilities, dates, and achievements. |
| `portfolio_practice_areas` | 7 | Editable areas of service offered through Hope Veterinary Services. |
| `portfolio_cases` | 13 | Case study portfolio strictly gated by `customer_consent` and `is_published`. |
| `portfolio_gallery` | 10 | Uploaded professional photographs categorized by clinic/farm activity. |
| `services_content` | 15 | Editable CMS content for the 12 individual veterinary service pages (`slug` unique, `animals_covered`, `what_to_expect`, `when_to_seek_help`, `related_slugs`). |
| `rbac_roles` | 9 | Dynamic RBAC role definitions (9 built-in staff roles + customer + admin-created custom roles) storing `permissions` JSONB arrays. |
| `user_sessions` | 9 | Active & revoked sign-in sessions per user and device (`device_id`, `ip_address`, `is_revoked`, `last_seen_at`). |
| `user_devices` | 10 | Tracked staff devices with `is_trusted`, `is_blocked`, and unique `(user_id, device_id)` index. |
| `staff_activity_logs` | 8 | Audit trail of staff actions displayed on the dashboard (`actor_name`, `action`, `entity_type`, `summary`). |
| `suppliers` | 13 | Approved veterinary medicine, feed, and equipment suppliers (`credit_terms`, `balance_ugx`). |
| `purchases` | 14 | Supplier purchase orders and GRNs (`reference_number`, `grn_number`, `supplier_invoice_number`, `received_date`, `amount_paid_ugx`, `payment_status`). |
| `lab_orders` | 18 | Laboratory test orders linked to `animals.id` and `consultations.id` with `category`, `attachment_url`, and verification audit (`verified_by_name`, `verified_at`). |
| `species_configs` | 5 | Built-in and custom configurable animal species (`name` unique, `is_system`, `is_active`). |
| `dewormings` | 12 | Deworming treatment logs with product link, batch number, date administered, next due date, and administering vet. |
| `surgeries` | 15 | Surgical procedure records with surgeon, anaesthesia/pre-op/post-op notes, outcome, status, and optimistic `version`. |
| `hospitalisations` | 15 | Inpatient admission records with ward/cage, monitoring notes, treatment summary, discharge date/instructions, and `version`. |
| `patient_attachments` | 8 | Uploaded photographs, X-rays, lab reports, and consent documents linked to `animals.id`. |
| `follow_up_visits` | 8 | Scheduled patient follow-up reminders linked to `animals.id` and optional `consultations.id`. |
| `product_categories` | 6 | 13 built-in official categories plus custom admin-created product categories. |
| `product_batches` | 13 | Batch-level inventory tracking manufacturing date, expiry date, supplier, purchase cost, quantity received/remaining, and location. |
| `sale_returns` | 12 | Customer return and refund records referencing `invoices.id` with restocking flag and JSONB line items. |
| `purchase_items` | 10 | Line items for supplier purchase orders and GRN batch receipts. |
| `supplier_payments` | 11 | Payment ledger reducing `suppliers.balance_ugx` and updating `purchases.payment_status`. |
| `expense_categories` | 6 | 9 built-in official expense categories plus custom admin-created categories. |
| `payments` | 19 | Customer payment ledger (`payment_number` unique, `invoice_id`, `customer_id`, `payment_method`, `reference`, `verification_status`, `verified_by_name`, `is_reversal`, `reversed_payment_id`, `reversal_reason`, `is_offline`). |
| `cash_registers` | 14 | Cashier register sessions (`session_code` unique, opening/expected/actual closing balances, variance + note, status `open | closed | reconciled`, reconciliation audit). |
| `cash_movements` | 10 | Cash in/out ledger linked to `cash_registers.id` with offline `client_mutation_id` idempotency. |

## Offline Duplicate Prevention & Versioning
- Business tables synced from offline devices carry a `UNIQUE` `client_mutation_id` column.
- Mutable clinical and aggregate tables (`animals`, `consultations`, `prescriptions`, `surgeries`, `hospitalisations`) carry an integer `version` column defaulting to `1` for optimistic conflict detection returning HTTP `409 Conflict`.
- Offline POS invoices sync idempotently via `client_mutation_id` and raise visible `reconciliation_flag` warnings when stock discrepancies occur.
- Offline financial records (`expenses`, `payments`, `cash_movements`) use `client_mutation_id` idempotency, never allow silent deletion (reversal-only), and force electronic payment methods (`mtn_momo`, `airtel_money`, `bank`, `card`) to `verification_status = 'unverified'`.

## Client-Side Mirror (IndexedDB / Dexie)
Database name: `hope_veterinary_offline_db` v7 (`src/lib/offline-db.ts`) provides local stores for `authorizedUsers`, `customers`, `farms`, `animals`, `appointments`, `consultations`, `prescriptions`, `vaccinations`, `dewormings`, `surgeries`, `products`, `productBatches`, `stockTransactions`, `sales`, `saleItems`, `invoices`, `payments`, `cashMovements`, `expenses`, `farmVisits`, `serviceRequests`, `contactMessages`, `pendingFiles` (Blob storage), `dashboardCache`, user-isolated `customerCache` (`cust:<uid>:...`), `offlineMeta`, `syncQueue` (with `ownerUid`, `dependsOn`, `conflictPolicy`, `nextRetryAt`, `serverAcknowledgement`), and `syncHistory`.

