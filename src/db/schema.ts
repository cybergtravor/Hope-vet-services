/**
 * @fileoverview Authoritative PostgreSQL database schema managed via Drizzle ORM.
 *
 * Contains 6 PostgreSQL enums and 48 relational tables across:
 * - Identity, RBAC & Security (`users`, `rbac_roles`, `user_sessions`, `user_devices`, `staff_activity_logs`)
 * - Clients, Farms & Patients (`customers`, `farms`, `animals`, `species_configs`, `patient_attachments`, `follow_up_visits`)
 * - Clinical Workflows (`consultations`, `prescriptions`, `vaccinations`, `dewormings`, `surgeries`, `hospitalisations`, `lab_orders`, `farm_visits`)
 * - Pharmacy, Batches, POS & Suppliers (`products`, `product_categories`, `product_batches`, `stock_transactions`, `sale_returns`, `suppliers`, `purchases`, `purchase_items`, `supplier_payments`)
 * - Finance & Cash Registers (`invoices`, `invoice_items`, `payments`, `expenses`, `expense_categories`, `cash_registers`, `cash_movements`)
 * - Scheduling & Public Intake (`appointments`, `service_requests`, `contact_messages`)
 * - Offline Sync Audit (`sync_logs`)
 * - Website CMS & Doctor Portfolio (`blog_posts`, `testimonials`, `site_settings`, `services_content`, `portfolio_*`)
 *
 * Key integrity conventions (do not remove without coordinating sync & API routes):
 * - Offline-capable tables carry a `UNIQUE client_mutation_id` column for idempotent retries.
 * - Mutable clinical records carry an integer `version` column for optimistic locking (HTTP 409).
 * - Financial records (`invoices`, `payments`, `expenses`) are reversal-only; never hard-delete.
 */
import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// --- PostgreSQL Enums ---
export const userRoleEnum = pgEnum('user_role', [
  'admin',
  'veterinarian',
  'pharmacist',
  'receptionist',
  'field_officer',
  'customer',
]);

export const serviceRequestStatusEnum = pgEnum('service_request_status', [
  'pending',
  'accepted',
  'scheduled',
  'completed',
  'declined',
  'cancelled',
]);

export const appointmentStatusEnum = pgEnum('appointment_status', [
  'pending',
  'approved',
  'confirmed',
  'rescheduled',
  'in_progress',
  'completed',
  'cancelled',
  'declined',
  'no_show',
]);

export const contactMessageStatusEnum = pgEnum('contact_message_status', [
  'new',
  'read',
  'replied',
]);

export const stockTransactionTypeEnum = pgEnum('stock_transaction_type', [
  'purchase',
  'sale',
  'dispensed',
  'adjustment',
  'expired',
  'return',
  'transfer',
  'damaged',
  'stocktake',
]);

export const invoiceStatusEnum = pgEnum('invoice_status', [
  'draft',
  'unpaid',
  'partial',
  'paid',
  'void',
]);

// --- Identity, Clients, Farms & Patients ---
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  role: userRoleEnum('role').notNull().default('customer'),
  roleSlug: text('role_slug').notNull().default('customer'),
  jobTitle: text('job_title').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  deactivatedAt: timestamp('deactivated_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  location: text('location').notNull().default(''),
  customerType: text('customer_type').notNull().default('individual'), // individual | farm | commercial
  notes: text('notes'),
  // Customer self-registration & veterinarian approval workflow fields
  approvalStatus: text('approval_status').notNull().default('approved'), // pending_approval | needs_info | approved | rejected | suspended | merged (application linked to a clinic record)
  phoneNormalized: text('phone_normalized'),
  altContactName: text('alt_contact_name'),
  altContactPhone: text('alt_contact_phone'),
  preferredContactMethod: text('preferred_contact_method').notNull().default('phone'), // phone | whatsapp | sms | email
  privacyAcceptedAt: timestamp('privacy_accepted_at'),
  termsAcceptedAt: timestamp('terms_accepted_at'),
  contactVerified: boolean('contact_verified').notNull().default(false),
  contactVerifiedAt: timestamp('contact_verified_at'),
  contactVerifiedByName: text('contact_verified_by_name'),
  registrationSource: text('registration_source').notNull().default('staff'), // staff | self_registered | google_self_registered | offline_registration
  decisionReason: text('decision_reason'),
  infoRequestResponse: text('info_request_response'),
  reviewedByUserId: integer('reviewed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  reviewedByName: text('reviewed_by_name'),
  reviewedAt: timestamp('reviewed_at'),
  approvedAt: timestamp('approved_at'),
  suspendedAt: timestamp('suspended_at'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('customers_phone_idx').on(table.phone),
  index('customers_approval_status_idx').on(table.approvalStatus),
  // One sign-in belongs to one customer record.
  uniqueIndex('customers_user_id_uniq').on(table.userId).where(sql`user_id is not null`),
]);

export const customerApprovalHistory = pgTable('customer_approval_history', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  previousStatus: text('previous_status'),
  newStatus: text('new_status').notNull(),
  action: text('action').notNull(), // registered | offline_submitted | contact_verified | approved | rejected | info_requested | info_submitted | suspended | reactivated
  reason: text('reason'),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('customer_approval_history_customer_id_idx').on(table.customerId),
]);

export const farms = pgTable('farms', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  farmName: text('farm_name').notNull(),
  location: text('location').notNull(),
  primarySpecies: text('primary_species').notNull().default('cattle'),
  sizeDescription: text('size_description'),
  notes: text('notes'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('farms_customer_id_idx').on(table.customerId),
]);

export const animals = pgTable('animals', {
  id: serial('id').primaryKey(),
  animalCode: text('animal_code').unique(),
  clientMutationId: text('client_mutation_id').unique(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  farmId: integer('farm_id').references(() => farms.id, { onDelete: 'set null' }),
  tagOrName: text('tag_or_name').notNull(),
  species: text('species').notNull(), // Dog | Cat | Cattle | Goat | Sheep | Pig | Poultry | Horse | Rabbit | custom
  breed: text('breed'),
  sex: text('sex').notNull().default('unknown'),
  dateOfBirth: text('date_of_birth'),
  estimatedAge: text('estimated_age'),
  weightKg: numeric('weight_kg', { precision: 10, scale: 2 }),
  colorOrMarkings: text('color_or_markings'),
  identificationMarks: text('identification_marks'),
  microchipOrTag: text('microchip_or_tag'),
  photoUrl: text('photo_url'),
  registrationDate: text('registration_date'),
  isGroupOrFlock: boolean('is_group_or_flock').notNull().default(false),
  headCount: integer('head_count').notNull().default(1),
  status: text('status').notNull().default('active'),
  allergies: text('allergies'),
  medicalWarnings: text('medical_warnings'),
  medicalHistorySummary: text('medical_history_summary'),
  notes: text('notes'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('animals_customer_id_idx').on(table.customerId),
  index('animals_farm_id_idx').on(table.farmId),
]);

// --- Pharmacy Inventory & Immutable Stock Movement Ledger ---
export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  sku: text('sku').notNull().unique(),
  barcode: text('barcode').unique(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull().default(''),
  imageUrl: text('image_url'),
  unit: text('unit').notNull().default('unit'),
  costPriceUgx: numeric('cost_price_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  sellPriceUgx: numeric('sell_price_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  wholesalePriceUgx: numeric('wholesale_price_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  priceApproved: boolean('price_approved').notNull().default(false),
  stockQty: integer('stock_qty').notNull().default(0),
  reorderLevel: integer('reorder_level').notNull().default(5),
  expiryDate: text('expiry_date'),
  batchNumber: text('batch_number'),
  requiresPrescription: boolean('requires_prescription').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const stockTransactions = pgTable('stock_transactions', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'restrict' })
    .notNull(),
  batchId: integer('batch_id').references(() => productBatches.id, {
    onDelete: 'set null',
  }),
  transactionType: stockTransactionTypeEnum('transaction_type').notNull(),
  quantityChange: integer('quantity_change').notNull(),
  balanceAfter: integer('balance_after'),
  unitCostUgx: numeric('unit_cost_ugx', { precision: 12, scale: 2 }),
  fromLocation: text('from_location'),
  toLocation: text('to_location'),
  reason: text('reason'),
  reference: text('reference'),
  notes: text('notes'),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('stock_transactions_product_id_idx').on(table.productId),
  index('stock_transactions_batch_id_idx').on(table.batchId),
  index('stock_transactions_reference_idx').on(table.reference),
  index('stock_transactions_created_at_idx').on(table.createdAt),
]);

// --- Clinical Records (Consultations, Prescriptions, Vaccinations, Farm Visits) ---
export const consultations = pgTable('consultations', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  attendingUserId: integer('attending_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  attendingVetName: text('attending_vet_name'),
  visitDate: text('visit_date').notNull(),
  presentingComplaint: text('presenting_complaint').notNull(),
  symptoms: text('symptoms'),
  medicalHistory: text('medical_history'),
  clinicalFindings: text('clinical_findings'),
  temperatureC: text('temperature_c'),
  pulseBpm: text('pulse_bpm'),
  respiratoryRateRpm: text('respiratory_rate_rpm'),
  weightKg: numeric('weight_kg', { precision: 10, scale: 2 }),
  otherObservations: text('other_observations'),
  diagnosis: text('diagnosis'),
  treatmentPlan: text('treatment_plan'),
  followUpDate: text('follow_up_date'),
  followUpRecommendations: text('follow_up_recommendations'),
  doctorNotes: text('doctor_notes'),
  status: text('status').notNull().default('draft'), // draft | signed | completed
  signedAt: timestamp('signed_at'),
  signedByName: text('signed_by_name'),
  consultationFeeUgx: numeric('consultation_fee_ugx', { precision: 12, scale: 2 })
    .notNull()
    .default('0'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('consultations_animal_id_idx').on(table.animalId),
  index('consultations_visit_date_idx').on(table.visitDate),
]);

export const prescriptions = pgTable('prescriptions', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  consultationId: integer('consultation_id')
    .references(() => consultations.id, { onDelete: 'cascade' })
    .notNull(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, {
    onDelete: 'set null',
  }),
  medicationName: text('medication_name').notNull(),
  strength: text('strength'),
  dosage: text('dosage').notNull(),
  route: text('route'),
  frequency: text('frequency').notNull(),
  duration: text('duration').notNull(),
  quantity: integer('quantity').notNull().default(1),
  dispensedQty: integer('dispensed_qty').notNull().default(0),
  batchId: integer('batch_id').references(() => productBatches.id, {
    onDelete: 'set null',
  }),
  batchNumber: text('batch_number'),
  expiryDate: text('expiry_date'),
  withdrawalPeriod: text('withdrawal_period'),
  instructions: text('instructions'),
  parentPrescriptionId: integer('parent_prescription_id'),
  amendmentReason: text('amendment_reason'),
  prescriptionDate: text('prescription_date'),
  prescribedByUserId: integer('prescribed_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  prescribedByName: text('prescribed_by_name'),
  requiresVetAuth: boolean('requires_vet_auth').notNull().default(false),
  authorizedByUserId: integer('authorized_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  authorizedByName: text('authorized_by_name'),
  authorizedAt: timestamp('authorized_at'),
  // Set when the medicine has been charged, so a consultation invoice cannot bill it twice.
  invoiceId: integer('invoice_id').references((): AnyPgColumn => invoices.id, { onDelete: 'set null' }),
  status: text('status').notNull().default('pending'), // pending | dispensed | amended | cancelled
  dispensedByUserId: integer('dispensed_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  dispensedByName: text('dispensed_by_name'),
  dispensedAt: timestamp('dispensed_at'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('prescriptions_consultation_id_idx').on(table.consultationId),
  index('prescriptions_animal_id_idx').on(table.animalId),
  index('prescriptions_product_id_idx').on(table.productId),
  index('prescriptions_invoice_id_idx').on(table.invoiceId),
  index('prescriptions_status_idx').on(table.status),
]);

export const vaccinations = pgTable('vaccinations', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, {
    onDelete: 'set null',
  }),
  vaccineName: text('vaccine_name').notNull(),
  batchNumber: text('batch_number'),
  dateAdministered: text('date_administered').notNull(),
  nextDueDate: text('next_due_date'),
  administeredByUserId: integer('administered_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  administeredByName: text('administered_by_name'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('vaccinations_animal_id_idx').on(table.animalId),
  index('vaccinations_next_due_date_idx').on(table.nextDueDate),
]);

export const farmVisits = pgTable('farm_visits', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  reportNumber: text('report_number').unique(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  farmId: integer('farm_id').references(() => farms.id, { onDelete: 'set null' }),
  assignedUserId: integer('assigned_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  visitDate: text('visit_date').notNull(),
  purpose: text('purpose').notNull(),
  location: text('location').notNull(),
  findings: text('findings'),
  recommendations: text('recommendations'),
  herdSizeSeen: integer('herd_size_seen'),
  sickCount: integer('sick_count'),
  mortalityCount: integer('mortality_count'),
  treatmentsSummary: text('treatments_summary'),
  nextVisitDueDate: text('next_visit_due_date'),
  vetSignatureName: text('vet_signature_name'),
  status: serviceRequestStatusEnum('status').notNull().default('scheduled'),
  feeUgx: numeric('fee_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('farm_visits_customer_id_idx').on(table.customerId),
  index('farm_visits_farm_id_idx').on(table.farmId),
  index('farm_visits_visit_date_idx').on(table.visitDate),
]);

// --- Invoices, Line Items & Reversal-Only Expenses ---
export const invoices = pgTable('invoices', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  invoiceType: text('invoice_type').notNull().default('sale'), // sale | credit_sale | refund
  customerId: integer('customer_id').references(() => customers.id, {
    onDelete: 'set null',
  }),
  consultationId: integer('consultation_id').references(() => consultations.id, {
    onDelete: 'set null',
  }),
  farmVisitId: integer('farm_visit_id').references(() => farmVisits.id, {
    onDelete: 'set null',
  }),
  issuedByUserId: integer('issued_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  cashierUserId: integer('cashier_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  cashierName: text('cashier_name'),
  issueDate: text('issue_date').notNull(),
  subtotalUgx: numeric('subtotal_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  discountUgx: numeric('discount_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  taxRatePct: numeric('tax_rate_pct', { precision: 5, scale: 2 }).notNull().default('0'),
  taxUgx: numeric('tax_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  totalUgx: numeric('total_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  amountPaidUgx: numeric('amount_paid_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  outstandingUgx: numeric('outstanding_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  amountTenderedUgx: numeric('amount_tendered_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  changeUgx: numeric('change_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  dueDate: text('due_date'),
  paymentMethod: text('payment_method').notNull().default('cash'), // cash | mtn_momo | airtel_money | bank | card | credit
  creditApprovedBy: text('credit_approved_by'),
  status: invoiceStatusEnum('status').notNull().default('unpaid'),
  reconciliationFlag: boolean('reconciliation_flag').notNull().default(false),
  reconciliationNote: text('reconciliation_note'),
  isOfflineSale: boolean('is_offline_sale').notNull().default(false),
  isReversed: boolean('is_reversed').notNull().default(false),
  reversalOfInvoiceId: integer('reversal_of_invoice_id'),
  reversalReason: text('reversal_reason'),
  notes: text('notes'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('invoices_customer_id_idx').on(table.customerId),
  index('invoices_consultation_id_idx').on(table.consultationId),
  index('invoices_issue_date_idx').on(table.issueDate),
  index('invoices_status_idx').on(table.status),
]);

export const invoiceItems = pgTable('invoice_items', {
  id: serial('id').primaryKey(),
  invoiceId: integer('invoice_id')
    .references(() => invoices.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, {
    onDelete: 'set null',
  }),
  batchId: integer('batch_id').references(() => productBatches.id, {
    onDelete: 'set null',
  }),
  batchNumber: text('batch_number'),
  revenueStream: text('revenue_stream').notNull().default('shop_sales'),
  description: text('description').notNull(),
  pricingTier: text('pricing_tier').notNull().default('retail'), // retail | wholesale
  quantity: integer('quantity').notNull().default(1),
  costPriceUgx: numeric('cost_price_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  unitPriceUgx: numeric('unit_price_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  discountUgx: numeric('discount_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  lineTotalUgx: numeric('line_total_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
}, (table) => [
  index('invoice_items_invoice_id_idx').on(table.invoiceId),
  index('invoice_items_product_id_idx').on(table.productId),
]);

export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  referenceNumber: text('reference_number').unique(),
  expenseDate: text('expense_date').notNull(),
  category: text('category').notNull(),
  payee: text('payee'),
  description: text('description').notNull(),
  amountUgx: numeric('amount_ugx', { precision: 12, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull().default('cash'),
  paymentReference: text('payment_reference'),
  verificationStatus: text('verification_status').notNull().default('verified'), // unverified | verified | rejected
  isReversal: boolean('is_reversal').notNull().default(false),
  reversedExpenseId: integer('reversed_expense_id'),
  reversalReason: text('reversal_reason'),
  isOffline: boolean('is_offline').notNull().default(false),
  recordedByName: text('recorded_by_name'),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('expenses_expense_date_idx').on(table.expenseDate),
]);

// --- Public Intake, Appointments, Contact Messages & Sync Audit Trail ---
export const serviceRequests = pgTable('service_requests', {
  id: serial('id').primaryKey(),
  bookingRef: text('booking_ref').unique(),
  clientMutationId: text('client_mutation_id').unique(),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  requestKind: text('request_kind').notNull().default('appointment'), // appointment | on_call | product_enquiry
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  location: text('location').notNull(),
  animalName: text('animal_name'),
  animalType: text('animal_type').notNull(),
  animalCount: integer('animal_count').notNull().default(1),
  serviceType: text('service_type').notNull(),
  urgency: text('urgency').notNull().default('routine'), // routine | soon | urgent | emergency
  preferredContactMethod: text('preferred_contact_method').notNull().default('phone'), // phone | whatsapp
  preferredDate: text('preferred_date'),
  notes: text('notes'),
  staffNotes: text('staff_notes'),
  declineReason: text('decline_reason'),
  assignedUserId: integer('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
  assignedToName: text('assigned_to_name'),
  respondedAt: timestamp('responded_at'),
  photoUrl: text('photo_url'),
  status: serviceRequestStatusEnum('status').notNull().default('pending'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('service_requests_customer_id_idx').on(table.customerId),
  index('service_requests_status_idx').on(table.status),
  index('service_requests_created_at_idx').on(table.createdAt),
]);

export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  bookingRef: text('booking_ref').notNull().unique(),
  clientMutationId: text('client_mutation_id').unique(),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  customerName: text('customer_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  animalName: text('animal_name').notNull(),
  animalSpecies: text('animal_species').notNull(),
  breed: text('breed'),
  animalAge: text('animal_age'),
  serviceType: text('service_type').notNull(),
  appointmentDate: text('appointment_date').notNull(), // YYYY-MM-DD
  appointmentTime: text('appointment_time').notNull(), // HH:MM
  location: text('location').notNull(),
  description: text('description').notNull(),
  additionalInfo: text('additional_info'),
  photoUrl: text('photo_url'),
  status: appointmentStatusEnum('status').notNull().default('pending'),
  staffNotes: text('staff_notes'),
  declineReason: text('decline_reason'),
  assignedUserId: integer('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
  assignedToName: text('assigned_to_name'),
  arrivedAt: timestamp('arrived_at'),
  completedAt: timestamp('completed_at'),
  hasConflict: boolean('has_conflict').notNull().default(false),
  conflictNote: text('conflict_note'),
  confirmedAt: timestamp('confirmed_at'),
  confirmedByUserId: integer('confirmed_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('appointments_customer_id_idx').on(table.customerId),
  index('appointments_appointment_date_idx').on(table.appointmentDate),
  index('appointments_status_idx').on(table.status),
]);

export const contactMessages = pgTable('contact_messages', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  status: contactMessageStatusEnum('status').notNull().default('new'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const syncLogs = pgTable('sync_logs', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').notNull(),
  deviceId: text('device_id').notNull().default('web-client'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  entityType: text('entity_type').notNull(),
  operation: text('operation').notNull(),
  status: text('status').notNull(), // applied | duplicate | conflict | error
  details: jsonb('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('sync_logs_client_mutation_id_idx').on(table.clientMutationId),
  index('sync_logs_created_at_idx').on(table.createdAt),
]);

// --- Website CMS & Veterinarian Portfolio ---
export const blogPosts = pgTable('blog_posts', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  excerpt: text('excerpt').notNull(),
  seoDescription: text('seo_description').notNull().default(''),
  content: text('content').notNull(),
  category: text('category').notNull().default('Livestock health'),
  coverImageUrl: text('cover_image_url'),
  authorName: text('author_name').notNull().default('Mukisa Isa'),
  isPublished: boolean('is_published').notNull().default(false),
  publishedAt: timestamp('published_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const testimonials = pgTable('testimonials', {
  id: serial('id').primaryKey(),
  clientName: text('client_name').notNull(),
  roleOrLocation: text('role_or_location').notNull().default(''),
  animalOrService: text('animal_or_service').notNull().default(''),
  quote: text('quote').notNull(),
  isApproved: boolean('is_approved').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const siteSettings = pgTable('site_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const portfolioEducation = pgTable('portfolio_education', {
  id: serial('id').primaryKey(),
  institution: text('institution').notNull(),
  qualification: text('qualification').notNull().default(''),
  course: text('course').notNull().default(''),
  completionYear: text('completion_year').notNull().default(''),
  certificates: text('certificates').notNull().default(''),
  entryType: text('entry_type').notNull().default('education'), // education | training | workshop
  notes: text('notes').notNull().default(''),
  isPublished: boolean('is_published').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const portfolioExperience = pgTable('portfolio_experience', {
  id: serial('id').primaryKey(),
  organization: text('organization').notNull(),
  jobTitle: text('job_title').notNull(),
  responsibilities: text('responsibilities').notNull().default(''),
  startDate: text('start_date').notNull().default(''),
  endDate: text('end_date').notNull().default(''),
  isCurrent: boolean('is_current').notNull().default(false),
  achievements: text('achievements').notNull().default(''),
  isPublished: boolean('is_published').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const portfolioPracticeAreas = pgTable('portfolio_practice_areas', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  isPublished: boolean('is_published').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const portfolioCases = pgTable('portfolio_cases', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  species: text('species').notNull(),
  presentingConcern: text('presenting_concern').notNull(),
  examinationSummary: text('examination_summary').notNull(),
  treatmentApproach: text('treatment_approach').notNull(),
  outcome: text('outcome').notNull(),
  photoUrls: jsonb('photo_urls').$type<string[]>().notNull().default([]),
  caseDate: text('case_date').notNull().default(''),
  customerConsent: boolean('customer_consent').notNull().default(false),
  isPublished: boolean('is_published').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const portfolioGallery = pgTable('portfolio_gallery', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  category: text('category').notNull().default('examination'), // examination | consultation | farm_visit | livestock | poultry | activity
  caption: text('caption').notNull().default(''),
  imageUrl: text('image_url').notNull(),
  takenDate: text('taken_date').notNull().default(''),
  isPublished: boolean('is_published').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const servicesContent = pgTable('services_content', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  category: text('category').notNull().default('Veterinary Care'),
  summary: text('summary').notNull(),
  description: text('description').notNull(),
  animalsCovered: text('animals_covered').notNull(),
  whatToExpect: jsonb('what_to_expect').$type<string[]>().notNull().default([]),
  whenToSeekHelp: jsonb('when_to_seek_help').$type<string[]>().notNull().default([]),
  imageUrl: text('image_url').notNull(),
  relatedSlugs: jsonb('related_slugs').$type<string[]>().notNull().default([]),
  isPublished: boolean('is_published').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// --- Dynamic RBAC, Active Sessions, Devices & Staff Audit Logs ---
export const rbacRoles = pgTable('rbac_roles', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  isSystem: boolean('is_system').notNull().default(false),
  isStaff: boolean('is_staff').notNull().default(true),
  permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const userSessions = pgTable('user_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  deviceId: text('device_id').notNull().default('web-client'),
  deviceLabel: text('device_label').notNull().default('Web browser'),
  userAgent: text('user_agent').notNull().default(''),
  ipAddress: text('ip_address').notNull().default(''),
  isRevoked: boolean('is_revoked').notNull().default(false),
  revokedAt: timestamp('revoked_at'),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('user_sessions_user_id_idx').on(table.userId),
]);

export const userDevices = pgTable(
  'user_devices',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    deviceId: text('device_id').notNull(),
    deviceLabel: text('device_label').notNull().default('Web browser'),
    platform: text('platform').notNull().default('Web'),
    browser: text('browser').notNull().default('Browser'),
    isTrusted: boolean('is_trusted').notNull().default(false),
    isBlocked: boolean('is_blocked').notNull().default(false),
    lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('user_devices_user_device_uniq').on(table.userId, table.deviceId)],
);

export const staffActivityLogs = pgTable('staff_activity_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  actorName: text('actor_name').notNull().default('System'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('staff_activity_logs_created_at_idx').on(table.createdAt),
]);

// --- Suppliers, Purchases, Laboratory & Extended Clinical Modules ---
export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  contactPerson: text('contact_person').notNull().default(''),
  phone: text('phone').notNull(),
  email: text('email'),
  location: text('location').notNull().default(''),
  category: text('category').notNull().default('Veterinary supplies'),
  creditTerms: text('credit_terms').notNull().default('Cash on delivery'),
  balanceUgx: numeric('balance_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const purchases = pgTable('purchases', {
  id: serial('id').primaryKey(),
  supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
  referenceNumber: text('reference_number').notNull().unique(),
  grnNumber: text('grn_number').unique(),
  supplierInvoiceNumber: text('supplier_invoice_number'),
  purchaseDate: text('purchase_date').notNull(),
  receivedDate: text('received_date'),
  totalUgx: numeric('total_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  amountPaidUgx: numeric('amount_paid_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  paymentStatus: text('payment_status').notNull().default('unpaid'), // unpaid | partial | paid
  status: text('status').notNull().default('ordered'), // ordered | received | partial | cancelled
  notes: text('notes'),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('purchases_supplier_id_idx').on(table.supplierId),
]);

export const labOrders = pgTable('lab_orders', {
  id: serial('id').primaryKey(),
  animalId: integer('animal_id').references(() => animals.id, { onDelete: 'set null' }),
  consultationId: integer('consultation_id').references(() => consultations.id, {
    onDelete: 'set null',
  }),
  patientName: text('patient_name').notNull(),
  category: text('category').notNull().default('Haematology'),
  testType: text('test_type').notNull(),
  sampleType: text('sample_type').notNull().default('Blood'),
  status: text('status').notNull().default('requested'), // requested | in_progress | completed | verified | cancelled
  resultSummary: text('result_summary'),
  attachmentUrl: text('attachment_url'),
  orderedByUserId: integer('ordered_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  verifiedByUserId: integer('verified_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  verifiedByName: text('verified_by_name'),
  verifiedAt: timestamp('verified_at'),
  orderedDate: text('ordered_date').notNull(),
  completedDate: text('completed_date'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('lab_orders_animal_id_idx').on(table.animalId),
  index('lab_orders_consultation_id_idx').on(table.consultationId),
]);

export const speciesConfigs = pgTable('species_configs', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  isSystem: boolean('is_system').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const dewormings = pgTable('dewormings', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
  productName: text('product_name').notNull(),
  batchNumber: text('batch_number'),
  dateAdministered: text('date_administered').notNull(),
  nextDueDate: text('next_due_date'),
  administeredByUserId: integer('administered_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  administeredByName: text('administered_by_name'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('dewormings_animal_id_idx').on(table.animalId),
  index('dewormings_next_due_date_idx').on(table.nextDueDate),
]);

export const surgeries = pgTable('surgeries', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  consultationId: integer('consultation_id').references(() => consultations.id, {
    onDelete: 'set null',
  }),
  procedureName: text('procedure_name').notNull(),
  surgeryDate: text('surgery_date').notNull(),
  surgeonName: text('surgeon_name').notNull().default('Mukisa Isa'),
  anaesthesiaNotes: text('anaesthesia_notes'),
  preOpNotes: text('pre_op_notes'),
  postOpNotes: text('post_op_notes'),
  outcome: text('outcome'),
  status: text('status').notNull().default('scheduled'), // scheduled | completed | cancelled
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('surgeries_animal_id_idx').on(table.animalId),
]);

export const hospitalisations = pgTable('hospitalisations', {
  id: serial('id').primaryKey(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  admissionDate: text('admission_date').notNull(),
  wardOrCage: text('ward_or_cage').notNull().default('General Ward'),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('admitted'), // admitted | discharged
  monitoringNotes: text('monitoring_notes'),
  treatmentSummary: text('treatment_summary'),
  dischargeDate: text('discharge_date'),
  dischargeInstructions: text('discharge_instructions'),
  admittedByName: text('admitted_by_name'),
  dischargedByName: text('discharged_by_name'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('hospitalisations_animal_id_idx').on(table.animalId),
]);

export const patientAttachments = pgTable('patient_attachments', {
  id: serial('id').primaryKey(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  category: text('category').notNull().default('photo'), // photo | lab | xray | document | consent | other
  title: text('title').notNull(),
  fileUrl: text('file_url').notNull(),
  notes: text('notes'),
  uploadedByName: text('uploaded_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('patient_attachments_animal_id_idx').on(table.animalId),
]);

export const followUpVisits = pgTable('follow_up_visits', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  consultationId: integer('consultation_id').references(() => consultations.id, {
    onDelete: 'set null',
  }),
  assignedToUserId: integer('assigned_to_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  assignedToName: text('assigned_to_name'),
  dueDate: text('due_date').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('scheduled'), // scheduled | completed | missed | cancelled
  contactChannel: text('contact_channel'), // phone | whatsapp | sms | in_person
  contactOutcome: text('contact_outcome'),
  lastContactedAt: timestamp('last_contacted_at'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('follow_up_visits_animal_id_idx').on(table.animalId),
  index('follow_up_visits_due_date_idx').on(table.dueDate),
]);

// --- Phase 8: Pharmacy, Shop, Batch Tracking, POS & Suppliers ---
export const productCategories = pgTable('product_categories', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const productBatches = pgTable('product_batches', {
  id: serial('id').primaryKey(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'cascade' })
    .notNull(),
  supplierId: integer('supplier_id').references(() => suppliers.id, {
    onDelete: 'set null',
  }),
  batchNumber: text('batch_number').notNull(),
  manufacturingDate: text('manufacturing_date'),
  expiryDate: text('expiry_date').notNull(),
  purchasePriceUgx: numeric('purchase_price_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  quantityReceived: integer('quantity_received').notNull().default(0),
  quantityRemaining: integer('quantity_remaining').notNull().default(0),
  location: text('location').notNull().default('Main Store'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('product_batches_product_id_idx').on(table.productId),
  index('product_batches_expiry_date_idx').on(table.expiryDate),
]);

export const saleReturns = pgTable('sale_returns', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  invoiceId: integer('invoice_id')
    .references(() => invoices.id, { onDelete: 'cascade' })
    .notNull(),
  returnNumber: text('return_number').notNull().unique(),
  returnDate: text('return_date').notNull(),
  reason: text('reason').notNull(),
  refundMethod: text('refund_method').notNull().default('cash'),
  refundAmountUgx: numeric('refund_amount_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  processedByUserId: integer('processed_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  processedByName: text('processed_by_name'),
  restocked: boolean('restocked').notNull().default(false),
  itemsJson: jsonb('items_json').$type<Array<{
    invoiceItemId?: number;
    productId: number | null;
    batchId: number | null;
    description: string;
    quantity: number;
    refundUgx: number;
  }>>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('sale_returns_invoice_id_idx').on(table.invoiceId),
  index('sale_returns_return_date_idx').on(table.returnDate),
]);

export const purchaseItems = pgTable('purchase_items', {
  id: serial('id').primaryKey(),
  purchaseId: integer('purchase_id')
    .references(() => purchases.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'restrict' })
    .notNull(),
  batchNumber: text('batch_number'),
  manufacturingDate: text('manufacturing_date'),
  expiryDate: text('expiry_date'),
  quantityOrdered: integer('quantity_ordered').notNull().default(1),
  quantityReceived: integer('quantity_received').notNull().default(0),
  unitCostUgx: numeric('unit_cost_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  lineTotalUgx: numeric('line_total_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
}, (table) => [
  index('purchase_items_purchase_id_idx').on(table.purchaseId),
  index('purchase_items_product_id_idx').on(table.productId),
]);

export const supplierPayments = pgTable('supplier_payments', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id, { onDelete: 'cascade' })
    .notNull(),
  purchaseId: integer('purchase_id').references(() => purchases.id, {
    onDelete: 'set null',
  }),
  paymentDate: text('payment_date').notNull(),
  amountUgx: numeric('amount_ugx', { precision: 12, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull().default('cash'),
  reference: text('reference'),
  verificationStatus: text('verification_status').notNull().default('verified'), // unverified | verified | rejected
  isReversal: boolean('is_reversal').notNull().default(false),
  reversedSupplierPaymentId: integer('reversed_supplier_payment_id'),
  reversalReason: text('reversal_reason'),
  isOffline: boolean('is_offline').notNull().default(false),
  notes: text('notes'),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  recordedByName: text('recorded_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('supplier_payments_supplier_id_idx').on(table.supplierId),
  index('supplier_payments_purchase_id_idx').on(table.purchaseId),
]);

// --- Phase 9: Financial Management, Payments & Cash Registers ---
export const expenseCategories = pgTable('expense_categories', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  paymentNumber: text('payment_number').notNull().unique(),
  invoiceId: integer('invoice_id').references(() => invoices.id, {
    onDelete: 'set null',
  }),
  customerId: integer('customer_id').references(() => customers.id, {
    onDelete: 'set null',
  }),
  paymentDate: text('payment_date').notNull(),
  amountUgx: numeric('amount_ugx', { precision: 12, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull().default('cash'), // cash | mtn_momo | airtel_money | bank | card | credit
  reference: text('reference'),
  verificationStatus: text('verification_status').notNull().default('unverified'), // unverified | verified | rejected
  verifiedByUserId: integer('verified_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  verifiedByName: text('verified_by_name'),
  verifiedAt: timestamp('verified_at'),
  isReversal: boolean('is_reversal').notNull().default(false),
  reversedPaymentId: integer('reversed_payment_id'),
  reversalReason: text('reversal_reason'),
  isOffline: boolean('is_offline').notNull().default(false),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  recordedByName: text('recorded_by_name'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('payments_invoice_id_idx').on(table.invoiceId),
  index('payments_customer_id_idx').on(table.customerId),
  index('payments_payment_date_idx').on(table.paymentDate),
]);

export const cashRegisters = pgTable('cash_registers', {
  id: serial('id').primaryKey(),
  registerName: text('register_name').notNull().default('Main Front Desk Register'),
  sessionCode: text('session_code').notNull().unique(),
  cashierUserId: integer('cashier_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  cashierName: text('cashier_name').notNull().default('Staff'),
  openedAt: timestamp('opened_at').defaultNow().notNull(),
  closedAt: timestamp('closed_at'),
  openingBalanceUgx: numeric('opening_balance_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  expectedClosingUgx: numeric('expected_closing_ugx', { precision: 12, scale: 2 }).notNull().default('0'),
  actualClosingUgx: numeric('actual_closing_ugx', { precision: 12, scale: 2 }),
  varianceUgx: numeric('variance_ugx', { precision: 12, scale: 2 }),
  varianceNote: text('variance_note'),
  status: text('status').notNull().default('open'), // open | closed | reconciled
  reconciledByName: text('reconciled_by_name'),
  reconciledAt: timestamp('reconciled_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const cashMovements = pgTable('cash_movements', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  registerId: integer('register_id')
    .references(() => cashRegisters.id, { onDelete: 'cascade' })
    .notNull(),
  movementType: text('movement_type').notNull(), // opening | cash_in | cash_out | float_in | bank_drop | expense | refund | adjustment | closing
  direction: text('direction').notNull().default('in'), // in | out
  amountUgx: numeric('amount_ugx', { precision: 12, scale: 2 }).notNull(),
  reference: text('reference'),
  reason: text('reason').notNull(),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  recordedByName: text('recorded_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('cash_movements_register_id_idx').on(table.registerId),
]);

// --- Append-Only Clinical Audit Trail (Immutable Medical Record History) ---
export const clinicalAuditLogs = pgTable('clinical_audit_logs', {
  id: serial('id').primaryKey(),
  entityType: text('entity_type').notNull(), // animal | consultation | prescription | vaccination | deworming | lab_order | surgery | hospitalisation | follow_up | attachment
  entityId: integer('entity_id').notNull(),
  animalId: integer('animal_id').references(() => animals.id, { onDelete: 'set null' }),
  action: text('action').notNull(), // created | updated | signed | completed | addendum | amended | authorized | dispensed | cancelled | verified | discharged | offline_synced
  previousSnapshot: jsonb('previous_snapshot'),
  newSnapshot: jsonb('new_snapshot'),
  reason: text('reason'),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('clinical_audit_logs_animal_id_idx').on(table.animalId),
]);

// --- Phase 12: Notifications, Preferences & External Delivery Tracking ---
export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  dedupeKey: text('dedupe_key').unique(),
  recipientType: text('recipient_type').notNull(), // user | customer | staff_role
  recipientUserId: integer('recipient_user_id').references(() => users.id, {
    onDelete: 'cascade',
  }),
  recipientCustomerId: integer('recipient_customer_id').references(() => customers.id, {
    onDelete: 'cascade',
  }),
  requiredPermission: text('required_permission'),
  category: text('category').notNull(),
  severity: text('severity').notNull().default('info'), // info | warning | urgent
  title: text('title').notNull(),
  previewText: text('preview_text').notNull(),
  body: text('body').notNull(),
  isConfidentialClinical: boolean('is_confidential_clinical').notNull().default(false),
  entityType: text('entity_type'),
  entityId: integer('entity_id'),
  actionModule: text('action_module'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdByName: text('created_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('notifications_recipient_user_id_idx').on(table.recipientUserId),
  index('notifications_recipient_customer_id_idx').on(table.recipientCustomerId),
  index('notifications_created_at_idx').on(table.createdAt),
]);

export const notificationReads = pgTable(
  'notification_reads',
  {
    id: serial('id').primaryKey(),
    notificationId: integer('notification_id')
      .references(() => notifications.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    readAt: timestamp('read_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('notification_reads_notif_user_idx').on(table.notificationId, table.userId),
  ],
);

export const notificationPreferences = pgTable('notification_preferences', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  inAppEnabled: boolean('in_app_enabled').notNull().default(true),
  emailEnabled: boolean('email_enabled').notNull().default(false),
  smsEnabled: boolean('sms_enabled').notNull().default(false),
  whatsappEnabled: boolean('whatsapp_enabled').notNull().default(false),
  hideClinicalPreviews: boolean('hide_clinical_previews').notNull().default(true),
  mutedCategories: jsonb('muted_categories').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const notificationDeliveries = pgTable('notification_deliveries', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  notificationId: integer('notification_id')
    .references(() => notifications.id, { onDelete: 'cascade' })
    .notNull(),
  channel: text('channel').notNull(), // in_app | email | sms | whatsapp
  recipientAddress: text('recipient_address'),
  provider: text('provider'), // in_app | resend | africas_talking | whatsapp_cloud | unconfigured
  providerMessageId: text('provider_message_id'),
  status: text('status').notNull().default('queued'), // queued | pending_provider | sent | delivered | failed | skipped_unconfigured | skipped_preference | skipped_offline
  errorMessage: text('error_message'),
  attemptCount: integer('attempt_count').notNull().default(0),
  sentAt: timestamp('sent_at'),
  deliveredAt: timestamp('delivered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('notification_deliveries_notification_id_idx').on(table.notificationId),
]);

// --- Phase 13: Herd Management, Clinical Reminders Log & Customer Feedback ---
export const herdEvents = pgTable('herd_events', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  farmId: integer('farm_id')
    .references(() => farms.id, { onDelete: 'cascade' })
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  farmVisitId: integer('farm_visit_id').references(() => farmVisits.id, {
    onDelete: 'set null',
  }),
  eventDate: text('event_date').notNull(),
  eventType: text('event_type').notNull(), // census | birth | mortality | treatment | vaccination | deworming | sale | purchase | quarantine | move
  species: text('species').notNull(),
  groupName: text('group_name').notNull().default('Main Herd'),
  headCountDelta: integer('head_count_delta').notNull().default(0),
  totalAfter: integer('total_after'),
  notes: text('notes'),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  recordedByName: text('recorded_by_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('herd_events_farm_id_idx').on(table.farmId),
  index('herd_events_customer_id_idx').on(table.customerId),
]);

export const clinicalRemindersLog = pgTable('clinical_reminders_log', {
  id: serial('id').primaryKey(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  reminderType: text('reminder_type').notNull(), // vaccination | deworming | follow_up
  sourceId: integer('source_id').notNull(),
  animalId: integer('animal_id')
    .references(() => animals.id, { onDelete: 'cascade' })
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  dueDate: text('due_date').notNull(),
  status: text('status').notNull().default('sent'), // sent | acknowledged | completed | skipped
  channel: text('channel').notNull().default('in_app'), // in_app | whatsapp | sms | phone
  notes: text('notes'),
  sentAt: timestamp('sent_at').defaultNow().notNull(),
  sentByName: text('sent_by_name'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('clinical_reminders_log_animal_id_idx').on(table.animalId),
]);

export const customerFeedback = pgTable('customer_feedback', {
  id: serial('id').primaryKey(),
  clientMutationId: text('client_mutation_id').unique(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  appointmentId: integer('appointment_id').references(() => appointments.id, {
    onDelete: 'set null',
  }),
  consultationId: integer('consultation_id').references(() => consultations.id, {
    onDelete: 'set null',
  }),
  farmVisitId: integer('farm_visit_id').references(() => farmVisits.id, {
    onDelete: 'set null',
  }),
  invoiceId: integer('invoice_id').references(() => invoices.id, {
    onDelete: 'set null',
  }),
  staffUserId: integer('staff_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  overallRating: integer('overall_rating').notNull(),
  professionalismRating: integer('professionalism_rating'),
  communicationRating: integer('communication_rating'),
  timelinessRating: integer('timeliness_rating'),
  wouldRecommend: boolean('would_recommend').notNull().default(true),
  serviceCategory: text('service_category').notNull().default('General Care'),
  comment: text('comment').notNull(),
  status: text('status').notNull().default('new'), // new | reviewed | responded | resolved
  staffResponse: text('staff_response'),
  respondedByUserId: integer('responded_by_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  respondedByName: text('responded_by_name'),
  respondedAt: timestamp('responded_at'),
  publishedAsTestimonial: boolean('published_as_testimonial').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('customer_feedback_customer_id_idx').on(table.customerId),
]);

// --- Drizzle Relational Query Definitions ---
export const customersRelations = relations(customers, ({ many }) => ({
  farms: many(farms),
  animals: many(animals),
  farmVisits: many(farmVisits),
  invoices: many(invoices),
  approvalHistory: many(customerApprovalHistory),
}));

export const customerApprovalHistoryRelations = relations(customerApprovalHistory, ({ one }) => ({
  customer: one(customers, {
    fields: [customerApprovalHistory.customerId],
    references: [customers.id],
  }),
}));

export const farmsRelations = relations(farms, ({ one, many }) => ({
  customer: one(customers, {
    fields: [farms.customerId],
    references: [customers.id],
  }),
  animals: many(animals),
}));

export const animalsRelations = relations(animals, ({ one, many }) => ({
  customer: one(customers, {
    fields: [animals.customerId],
    references: [customers.id],
  }),
  farm: one(farms, {
    fields: [animals.farmId],
    references: [farms.id],
  }),
  consultations: many(consultations),
  vaccinations: many(vaccinations),
}));

export const consultationsRelations = relations(consultations, ({ one, many }) => ({
  animal: one(animals, {
    fields: [consultations.animalId],
    references: [animals.id],
  }),
  prescriptions: many(prescriptions),
}));

export const invoicesRelations = relations(invoices, ({ many }) => ({
  items: many(invoiceItems),
}));
