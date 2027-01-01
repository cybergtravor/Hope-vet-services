CREATE TYPE "public"."appointment_status" AS ENUM('pending', 'approved', 'confirmed', 'rescheduled', 'in_progress', 'completed', 'cancelled', 'declined', 'no_show');--> statement-breakpoint
CREATE TYPE "public"."contact_message_status" AS ENUM('new', 'read', 'replied');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'unpaid', 'partial', 'paid', 'void');--> statement-breakpoint
CREATE TYPE "public"."service_request_status" AS ENUM('pending', 'accepted', 'scheduled', 'completed', 'declined', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."stock_transaction_type" AS ENUM('purchase', 'sale', 'dispensed', 'adjustment', 'expired', 'return', 'transfer', 'damaged', 'stocktake');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'veterinarian', 'pharmacist', 'receptionist', 'field_officer', 'customer');--> statement-breakpoint
CREATE TABLE "animals" (
	"id" serial PRIMARY KEY NOT NULL,
	"animal_code" text,
	"client_mutation_id" text,
	"customer_id" integer NOT NULL,
	"farm_id" integer,
	"tag_or_name" text NOT NULL,
	"species" text NOT NULL,
	"breed" text,
	"sex" text DEFAULT 'unknown' NOT NULL,
	"date_of_birth" text,
	"estimated_age" text,
	"weight_kg" numeric(10, 2),
	"color_or_markings" text,
	"identification_marks" text,
	"microchip_or_tag" text,
	"photo_url" text,
	"registration_date" text,
	"is_group_or_flock" boolean DEFAULT false NOT NULL,
	"head_count" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"allergies" text,
	"medical_warnings" text,
	"medical_history_summary" text,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "animals_animal_code_unique" UNIQUE("animal_code"),
	CONSTRAINT "animals_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "appointments" (
	"id" serial PRIMARY KEY NOT NULL,
	"booking_ref" text NOT NULL,
	"client_mutation_id" text,
	"customer_id" integer,
	"customer_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"animal_name" text NOT NULL,
	"animal_species" text NOT NULL,
	"breed" text,
	"animal_age" text,
	"service_type" text NOT NULL,
	"appointment_date" text NOT NULL,
	"appointment_time" text NOT NULL,
	"location" text NOT NULL,
	"description" text NOT NULL,
	"additional_info" text,
	"photo_url" text,
	"status" "appointment_status" DEFAULT 'pending' NOT NULL,
	"staff_notes" text,
	"decline_reason" text,
	"assigned_user_id" integer,
	"assigned_to_name" text,
	"arrived_at" timestamp,
	"completed_at" timestamp,
	"has_conflict" boolean DEFAULT false NOT NULL,
	"conflict_note" text,
	"confirmed_at" timestamp,
	"confirmed_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "appointments_booking_ref_unique" UNIQUE("booking_ref"),
	CONSTRAINT "appointments_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "blog_posts" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"excerpt" text NOT NULL,
	"seo_description" text DEFAULT '' NOT NULL,
	"content" text NOT NULL,
	"category" text DEFAULT 'Livestock health' NOT NULL,
	"cover_image_url" text,
	"author_name" text DEFAULT 'Mukisa Isa' NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"published_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "blog_posts_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "cash_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"register_id" integer NOT NULL,
	"movement_type" text NOT NULL,
	"direction" text DEFAULT 'in' NOT NULL,
	"amount_ugx" numeric(12, 2) NOT NULL,
	"reference" text,
	"reason" text NOT NULL,
	"recorded_by_user_id" integer,
	"recorded_by_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cash_movements_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "cash_registers" (
	"id" serial PRIMARY KEY NOT NULL,
	"register_name" text DEFAULT 'Main Front Desk Register' NOT NULL,
	"session_code" text NOT NULL,
	"cashier_user_id" integer,
	"cashier_name" text DEFAULT 'Staff' NOT NULL,
	"opened_at" timestamp DEFAULT now() NOT NULL,
	"closed_at" timestamp,
	"opening_balance_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"expected_closing_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"actual_closing_ugx" numeric(12, 2),
	"variance_ugx" numeric(12, 2),
	"variance_note" text,
	"status" text DEFAULT 'open' NOT NULL,
	"reconciled_by_name" text,
	"reconciled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cash_registers_session_code_unique" UNIQUE("session_code")
);
--> statement-breakpoint
CREATE TABLE "clinical_audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" integer NOT NULL,
	"animal_id" integer,
	"action" text NOT NULL,
	"previous_snapshot" jsonb,
	"new_snapshot" jsonb,
	"reason" text,
	"actor_user_id" integer,
	"actor_name" text NOT NULL,
	"actor_role" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinical_reminders_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"reminder_type" text NOT NULL,
	"source_id" integer NOT NULL,
	"animal_id" integer NOT NULL,
	"customer_id" integer NOT NULL,
	"due_date" text NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"channel" text DEFAULT 'in_app' NOT NULL,
	"notes" text,
	"sent_at" timestamp DEFAULT now() NOT NULL,
	"sent_by_name" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_reminders_log_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "consultations" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"animal_id" integer NOT NULL,
	"attending_user_id" integer,
	"attending_vet_name" text,
	"visit_date" text NOT NULL,
	"presenting_complaint" text NOT NULL,
	"symptoms" text,
	"medical_history" text,
	"clinical_findings" text,
	"temperature_c" text,
	"pulse_bpm" text,
	"respiratory_rate_rpm" text,
	"weight_kg" numeric(10, 2),
	"other_observations" text,
	"diagnosis" text,
	"treatment_plan" text,
	"follow_up_date" text,
	"follow_up_recommendations" text,
	"doctor_notes" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"signed_at" timestamp,
	"signed_by_name" text,
	"consultation_fee_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "consultations_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "contact_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"subject" text NOT NULL,
	"message" text NOT NULL,
	"status" "contact_message_status" DEFAULT 'new' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "contact_messages_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "customer_approval_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"previous_status" text,
	"new_status" text NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	"actor_user_id" integer,
	"actor_name" text NOT NULL,
	"actor_role" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_feedback" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"customer_id" integer NOT NULL,
	"appointment_id" integer,
	"consultation_id" integer,
	"farm_visit_id" integer,
	"invoice_id" integer,
	"staff_user_id" integer,
	"overall_rating" integer NOT NULL,
	"professionalism_rating" integer,
	"communication_rating" integer,
	"timeliness_rating" integer,
	"would_recommend" boolean DEFAULT true NOT NULL,
	"service_category" text DEFAULT 'General Care' NOT NULL,
	"comment" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"staff_response" text,
	"responded_by_user_id" integer,
	"responded_by_name" text,
	"responded_at" timestamp,
	"published_as_testimonial" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "customer_feedback_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"user_id" integer,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"location" text DEFAULT '' NOT NULL,
	"customer_type" text DEFAULT 'individual' NOT NULL,
	"notes" text,
	"approval_status" text DEFAULT 'approved' NOT NULL,
	"phone_normalized" text,
	"alt_contact_name" text,
	"alt_contact_phone" text,
	"preferred_contact_method" text DEFAULT 'phone' NOT NULL,
	"privacy_accepted_at" timestamp,
	"terms_accepted_at" timestamp,
	"contact_verified" boolean DEFAULT false NOT NULL,
	"contact_verified_at" timestamp,
	"contact_verified_by_name" text,
	"registration_source" text DEFAULT 'staff' NOT NULL,
	"decision_reason" text,
	"info_request_response" text,
	"reviewed_by_user_id" integer,
	"reviewed_by_name" text,
	"reviewed_at" timestamp,
	"approved_at" timestamp,
	"suspended_at" timestamp,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "customers_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "dewormings" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"animal_id" integer NOT NULL,
	"product_id" integer,
	"product_name" text NOT NULL,
	"batch_number" text,
	"date_administered" text NOT NULL,
	"next_due_date" text,
	"administered_by_user_id" integer,
	"administered_by_name" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "dewormings_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "expense_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "expense_categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"reference_number" text,
	"expense_date" text NOT NULL,
	"category" text NOT NULL,
	"payee" text,
	"description" text NOT NULL,
	"amount_ugx" numeric(12, 2) NOT NULL,
	"payment_method" text DEFAULT 'cash' NOT NULL,
	"payment_reference" text,
	"verification_status" text DEFAULT 'verified' NOT NULL,
	"is_reversal" boolean DEFAULT false NOT NULL,
	"reversed_expense_id" integer,
	"reversal_reason" text,
	"is_offline" boolean DEFAULT false NOT NULL,
	"recorded_by_name" text,
	"recorded_by_user_id" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "expenses_reference_number_unique" UNIQUE("reference_number")
);
--> statement-breakpoint
CREATE TABLE "farm_visits" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"report_number" text,
	"customer_id" integer NOT NULL,
	"farm_id" integer,
	"assigned_user_id" integer,
	"visit_date" text NOT NULL,
	"purpose" text NOT NULL,
	"location" text NOT NULL,
	"findings" text,
	"recommendations" text,
	"herd_size_seen" integer,
	"sick_count" integer,
	"mortality_count" integer,
	"treatments_summary" text,
	"next_visit_due_date" text,
	"vet_signature_name" text,
	"status" "service_request_status" DEFAULT 'scheduled' NOT NULL,
	"fee_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "farm_visits_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "farm_visits_report_number_unique" UNIQUE("report_number")
);
--> statement-breakpoint
CREATE TABLE "farms" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"customer_id" integer NOT NULL,
	"farm_name" text NOT NULL,
	"location" text NOT NULL,
	"primary_species" text DEFAULT 'cattle' NOT NULL,
	"size_description" text,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "farms_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "follow_up_visits" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"animal_id" integer NOT NULL,
	"consultation_id" integer,
	"assigned_to_user_id" integer,
	"assigned_to_name" text,
	"due_date" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"contact_channel" text,
	"contact_outcome" text,
	"last_contacted_at" timestamp,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "follow_up_visits_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "herd_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"farm_id" integer NOT NULL,
	"customer_id" integer NOT NULL,
	"farm_visit_id" integer,
	"event_date" text NOT NULL,
	"event_type" text NOT NULL,
	"species" text NOT NULL,
	"group_name" text DEFAULT 'Main Herd' NOT NULL,
	"head_count_delta" integer DEFAULT 0 NOT NULL,
	"total_after" integer,
	"notes" text,
	"recorded_by_user_id" integer,
	"recorded_by_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "herd_events_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "hospitalisations" (
	"id" serial PRIMARY KEY NOT NULL,
	"animal_id" integer NOT NULL,
	"admission_date" text NOT NULL,
	"ward_or_cage" text DEFAULT 'General Ward' NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'admitted' NOT NULL,
	"monitoring_notes" text,
	"treatment_summary" text,
	"discharge_date" text,
	"discharge_instructions" text,
	"admitted_by_name" text,
	"discharged_by_name" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" integer NOT NULL,
	"product_id" integer,
	"batch_id" integer,
	"batch_number" text,
	"revenue_stream" text DEFAULT 'shop_sales' NOT NULL,
	"description" text NOT NULL,
	"pricing_tier" text DEFAULT 'retail' NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"cost_price_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"unit_price_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"discount_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"line_total_ugx" numeric(12, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"invoice_number" text NOT NULL,
	"invoice_type" text DEFAULT 'sale' NOT NULL,
	"customer_id" integer,
	"consultation_id" integer,
	"farm_visit_id" integer,
	"issued_by_user_id" integer,
	"cashier_user_id" integer,
	"cashier_name" text,
	"issue_date" text NOT NULL,
	"subtotal_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"discount_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"tax_rate_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"tax_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"total_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"amount_paid_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"outstanding_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"amount_tendered_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"change_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"due_date" text,
	"payment_method" text DEFAULT 'cash' NOT NULL,
	"credit_approved_by" text,
	"status" "invoice_status" DEFAULT 'unpaid' NOT NULL,
	"reconciliation_flag" boolean DEFAULT false NOT NULL,
	"reconciliation_note" text,
	"is_offline_sale" boolean DEFAULT false NOT NULL,
	"is_reversed" boolean DEFAULT false NOT NULL,
	"reversal_of_invoice_id" integer,
	"reversal_reason" text,
	"notes" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "invoices_invoice_number_unique" UNIQUE("invoice_number")
);
--> statement-breakpoint
CREATE TABLE "lab_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"animal_id" integer,
	"consultation_id" integer,
	"patient_name" text NOT NULL,
	"category" text DEFAULT 'Haematology' NOT NULL,
	"test_type" text NOT NULL,
	"sample_type" text DEFAULT 'Blood' NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"result_summary" text,
	"attachment_url" text,
	"ordered_by_user_id" integer,
	"verified_by_user_id" integer,
	"verified_by_name" text,
	"verified_at" timestamp,
	"ordered_date" text NOT NULL,
	"completed_date" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"notification_id" integer NOT NULL,
	"channel" text NOT NULL,
	"recipient_address" text,
	"provider" text,
	"provider_message_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"error_message" text,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp,
	"delivered_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"in_app_enabled" boolean DEFAULT true NOT NULL,
	"email_enabled" boolean DEFAULT false NOT NULL,
	"sms_enabled" boolean DEFAULT false NOT NULL,
	"whatsapp_enabled" boolean DEFAULT false NOT NULL,
	"hide_clinical_previews" boolean DEFAULT true NOT NULL,
	"muted_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "notification_reads" (
	"id" serial PRIMARY KEY NOT NULL,
	"notification_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"read_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"dedupe_key" text,
	"recipient_type" text NOT NULL,
	"recipient_user_id" integer,
	"recipient_customer_id" integer,
	"required_permission" text,
	"category" text NOT NULL,
	"severity" text DEFAULT 'info' NOT NULL,
	"title" text NOT NULL,
	"preview_text" text NOT NULL,
	"body" text NOT NULL,
	"is_confidential_clinical" boolean DEFAULT false NOT NULL,
	"entity_type" text,
	"entity_id" integer,
	"action_module" text,
	"created_by_user_id" integer,
	"created_by_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "notifications_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "patient_attachments" (
	"id" serial PRIMARY KEY NOT NULL,
	"animal_id" integer NOT NULL,
	"category" text DEFAULT 'photo' NOT NULL,
	"title" text NOT NULL,
	"file_url" text NOT NULL,
	"notes" text,
	"uploaded_by_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"payment_number" text NOT NULL,
	"invoice_id" integer,
	"customer_id" integer,
	"payment_date" text NOT NULL,
	"amount_ugx" numeric(12, 2) NOT NULL,
	"payment_method" text DEFAULT 'cash' NOT NULL,
	"reference" text,
	"verification_status" text DEFAULT 'unverified' NOT NULL,
	"verified_by_user_id" integer,
	"verified_by_name" text,
	"verified_at" timestamp,
	"is_reversal" boolean DEFAULT false NOT NULL,
	"reversed_payment_id" integer,
	"reversal_reason" text,
	"is_offline" boolean DEFAULT false NOT NULL,
	"recorded_by_user_id" integer,
	"recorded_by_name" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "payments_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "payments_payment_number_unique" UNIQUE("payment_number")
);
--> statement-breakpoint
CREATE TABLE "portfolio_cases" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"species" text NOT NULL,
	"presenting_concern" text NOT NULL,
	"examination_summary" text NOT NULL,
	"treatment_approach" text NOT NULL,
	"outcome" text NOT NULL,
	"photo_urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"case_date" text DEFAULT '' NOT NULL,
	"customer_consent" boolean DEFAULT false NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_education" (
	"id" serial PRIMARY KEY NOT NULL,
	"institution" text NOT NULL,
	"qualification" text DEFAULT '' NOT NULL,
	"course" text DEFAULT '' NOT NULL,
	"completion_year" text DEFAULT '' NOT NULL,
	"certificates" text DEFAULT '' NOT NULL,
	"entry_type" text DEFAULT 'education' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"is_published" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_experience" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization" text NOT NULL,
	"job_title" text NOT NULL,
	"responsibilities" text DEFAULT '' NOT NULL,
	"start_date" text DEFAULT '' NOT NULL,
	"end_date" text DEFAULT '' NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"achievements" text DEFAULT '' NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_gallery" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'examination' NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"image_url" text NOT NULL,
	"taken_date" text DEFAULT '' NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portfolio_practice_areas" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"is_published" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prescriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"consultation_id" integer NOT NULL,
	"animal_id" integer NOT NULL,
	"product_id" integer,
	"medication_name" text NOT NULL,
	"strength" text,
	"dosage" text NOT NULL,
	"route" text,
	"frequency" text NOT NULL,
	"duration" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"dispensed_qty" integer DEFAULT 0 NOT NULL,
	"batch_id" integer,
	"batch_number" text,
	"expiry_date" text,
	"withdrawal_period" text,
	"instructions" text,
	"parent_prescription_id" integer,
	"amendment_reason" text,
	"prescription_date" text,
	"prescribed_by_user_id" integer,
	"prescribed_by_name" text,
	"requires_vet_auth" boolean DEFAULT false NOT NULL,
	"authorized_by_user_id" integer,
	"authorized_by_name" text,
	"authorized_at" timestamp,
	"status" text DEFAULT 'pending' NOT NULL,
	"dispensed_by_user_id" integer,
	"dispensed_by_name" text,
	"dispensed_at" timestamp,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "prescriptions_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "product_batches" (
	"id" serial PRIMARY KEY NOT NULL,
	"product_id" integer NOT NULL,
	"supplier_id" integer,
	"batch_number" text NOT NULL,
	"manufacturing_date" text,
	"expiry_date" text NOT NULL,
	"purchase_price_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"quantity_received" integer DEFAULT 0 NOT NULL,
	"quantity_remaining" integer DEFAULT 0 NOT NULL,
	"location" text DEFAULT 'Main Store' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_categories" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "product_categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"sku" text NOT NULL,
	"barcode" text,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"image_url" text,
	"unit" text DEFAULT 'unit' NOT NULL,
	"cost_price_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"sell_price_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"wholesale_price_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"price_approved" boolean DEFAULT false NOT NULL,
	"stock_qty" integer DEFAULT 0 NOT NULL,
	"reorder_level" integer DEFAULT 5 NOT NULL,
	"expiry_date" text,
	"batch_number" text,
	"requires_prescription" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "products_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "products_sku_unique" UNIQUE("sku"),
	CONSTRAINT "products_barcode_unique" UNIQUE("barcode")
);
--> statement-breakpoint
CREATE TABLE "purchase_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"purchase_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"batch_number" text,
	"manufacturing_date" text,
	"expiry_date" text,
	"quantity_ordered" integer DEFAULT 1 NOT NULL,
	"quantity_received" integer DEFAULT 0 NOT NULL,
	"unit_cost_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"line_total_ugx" numeric(12, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchases" (
	"id" serial PRIMARY KEY NOT NULL,
	"supplier_id" integer,
	"reference_number" text NOT NULL,
	"grn_number" text,
	"supplier_invoice_number" text,
	"purchase_date" text NOT NULL,
	"received_date" text,
	"total_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"amount_paid_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"payment_status" text DEFAULT 'unpaid' NOT NULL,
	"status" text DEFAULT 'ordered' NOT NULL,
	"notes" text,
	"recorded_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "purchases_reference_number_unique" UNIQUE("reference_number"),
	CONSTRAINT "purchases_grn_number_unique" UNIQUE("grn_number")
);
--> statement-breakpoint
CREATE TABLE "rbac_roles" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_staff" boolean DEFAULT true NOT NULL,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "rbac_roles_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "sale_returns" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"invoice_id" integer NOT NULL,
	"return_number" text NOT NULL,
	"return_date" text NOT NULL,
	"reason" text NOT NULL,
	"refund_method" text DEFAULT 'cash' NOT NULL,
	"refund_amount_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"processed_by_user_id" integer,
	"processed_by_name" text,
	"restocked" boolean DEFAULT false NOT NULL,
	"items_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "sale_returns_client_mutation_id_unique" UNIQUE("client_mutation_id"),
	CONSTRAINT "sale_returns_return_number_unique" UNIQUE("return_number")
);
--> statement-breakpoint
CREATE TABLE "service_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"booking_ref" text,
	"client_mutation_id" text,
	"customer_id" integer,
	"request_kind" text DEFAULT 'appointment' NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"location" text NOT NULL,
	"animal_name" text,
	"animal_type" text NOT NULL,
	"animal_count" integer DEFAULT 1 NOT NULL,
	"service_type" text NOT NULL,
	"urgency" text DEFAULT 'routine' NOT NULL,
	"preferred_contact_method" text DEFAULT 'phone' NOT NULL,
	"preferred_date" text,
	"notes" text,
	"staff_notes" text,
	"decline_reason" text,
	"assigned_user_id" integer,
	"assigned_to_name" text,
	"responded_at" timestamp,
	"photo_url" text,
	"status" "service_request_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "service_requests_booking_ref_unique" UNIQUE("booking_ref"),
	CONSTRAINT "service_requests_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "services_content" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'Veterinary Care' NOT NULL,
	"summary" text NOT NULL,
	"description" text NOT NULL,
	"animals_covered" text NOT NULL,
	"what_to_expect" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"when_to_seek_help" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image_url" text NOT NULL,
	"related_slugs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_published" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "services_content_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "site_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "site_settings_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "species_configs" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "species_configs_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "staff_activity_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"actor_name" text DEFAULT 'System' NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"summary" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"product_id" integer NOT NULL,
	"batch_id" integer,
	"transaction_type" "stock_transaction_type" NOT NULL,
	"quantity_change" integer NOT NULL,
	"balance_after" integer,
	"unit_cost_ugx" numeric(12, 2),
	"from_location" text,
	"to_location" text,
	"reason" text,
	"reference" text,
	"notes" text,
	"recorded_by_user_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transactions_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"supplier_id" integer NOT NULL,
	"purchase_id" integer,
	"payment_date" text NOT NULL,
	"amount_ugx" numeric(12, 2) NOT NULL,
	"payment_method" text DEFAULT 'cash' NOT NULL,
	"reference" text,
	"verification_status" text DEFAULT 'verified' NOT NULL,
	"is_reversal" boolean DEFAULT false NOT NULL,
	"reversed_supplier_payment_id" integer,
	"reversal_reason" text,
	"is_offline" boolean DEFAULT false NOT NULL,
	"notes" text,
	"recorded_by_user_id" integer,
	"recorded_by_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payments_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"contact_person" text DEFAULT '' NOT NULL,
	"phone" text NOT NULL,
	"email" text,
	"location" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'Veterinary supplies' NOT NULL,
	"credit_terms" text DEFAULT 'Cash on delivery' NOT NULL,
	"balance_ugx" numeric(12, 2) DEFAULT '0' NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "surgeries" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"animal_id" integer NOT NULL,
	"consultation_id" integer,
	"procedure_name" text NOT NULL,
	"surgery_date" text NOT NULL,
	"surgeon_name" text DEFAULT 'Mukisa Isa' NOT NULL,
	"anaesthesia_notes" text,
	"pre_op_notes" text,
	"post_op_notes" text,
	"outcome" text,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "surgeries_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
CREATE TABLE "sync_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text NOT NULL,
	"device_id" text DEFAULT 'web-client' NOT NULL,
	"user_id" integer,
	"entity_type" text NOT NULL,
	"operation" text NOT NULL,
	"status" text NOT NULL,
	"details" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "testimonials" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_name" text NOT NULL,
	"role_or_location" text DEFAULT '' NOT NULL,
	"animal_or_service" text DEFAULT '' NOT NULL,
	"quote" text NOT NULL,
	"is_approved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_devices" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"device_id" text NOT NULL,
	"device_label" text DEFAULT 'Web browser' NOT NULL,
	"platform" text DEFAULT 'Web' NOT NULL,
	"browser" text DEFAULT 'Browser' NOT NULL,
	"is_trusted" boolean DEFAULT false NOT NULL,
	"is_blocked" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"device_id" text DEFAULT 'web-client' NOT NULL,
	"device_label" text DEFAULT 'Web browser' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"ip_address" text DEFAULT '' NOT NULL,
	"is_revoked" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"full_name" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"role" "user_role" DEFAULT 'customer' NOT NULL,
	"role_slug" text DEFAULT 'customer' NOT NULL,
	"job_title" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp,
	"deactivated_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
CREATE TABLE "vaccinations" (
	"id" serial PRIMARY KEY NOT NULL,
	"client_mutation_id" text,
	"animal_id" integer NOT NULL,
	"product_id" integer,
	"vaccine_name" text NOT NULL,
	"batch_number" text,
	"date_administered" text NOT NULL,
	"next_due_date" text,
	"administered_by_user_id" integer,
	"administered_by_name" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "vaccinations_client_mutation_id_unique" UNIQUE("client_mutation_id")
);
--> statement-breakpoint
ALTER TABLE "animals" ADD CONSTRAINT "animals_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "animals" ADD CONSTRAINT "animals_farm_id_farms_id_fk" FOREIGN KEY ("farm_id") REFERENCES "public"."farms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_register_id_cash_registers_id_fk" FOREIGN KEY ("register_id") REFERENCES "public"."cash_registers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_registers" ADD CONSTRAINT "cash_registers_cashier_user_id_users_id_fk" FOREIGN KEY ("cashier_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ADD CONSTRAINT "clinical_audit_logs_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_audit_logs" ADD CONSTRAINT "clinical_audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_reminders_log" ADD CONSTRAINT "clinical_reminders_log_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_reminders_log" ADD CONSTRAINT "clinical_reminders_log_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_attending_user_id_users_id_fk" FOREIGN KEY ("attending_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_approval_history" ADD CONSTRAINT "customer_approval_history_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_approval_history" ADD CONSTRAINT "customer_approval_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_consultation_id_consultations_id_fk" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_farm_visit_id_farm_visits_id_fk" FOREIGN KEY ("farm_visit_id") REFERENCES "public"."farm_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_staff_user_id_users_id_fk" FOREIGN KEY ("staff_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_feedback" ADD CONSTRAINT "customer_feedback_responded_by_user_id_users_id_fk" FOREIGN KEY ("responded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dewormings" ADD CONSTRAINT "dewormings_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dewormings" ADD CONSTRAINT "dewormings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dewormings" ADD CONSTRAINT "dewormings_administered_by_user_id_users_id_fk" FOREIGN KEY ("administered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_visits" ADD CONSTRAINT "farm_visits_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_visits" ADD CONSTRAINT "farm_visits_farm_id_farms_id_fk" FOREIGN KEY ("farm_id") REFERENCES "public"."farms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farm_visits" ADD CONSTRAINT "farm_visits_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "farms" ADD CONSTRAINT "farms_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_visits" ADD CONSTRAINT "follow_up_visits_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_visits" ADD CONSTRAINT "follow_up_visits_consultation_id_consultations_id_fk" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_visits" ADD CONSTRAINT "follow_up_visits_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "herd_events" ADD CONSTRAINT "herd_events_farm_id_farms_id_fk" FOREIGN KEY ("farm_id") REFERENCES "public"."farms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "herd_events" ADD CONSTRAINT "herd_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "herd_events" ADD CONSTRAINT "herd_events_farm_visit_id_farm_visits_id_fk" FOREIGN KEY ("farm_visit_id") REFERENCES "public"."farm_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "herd_events" ADD CONSTRAINT "herd_events_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hospitalisations" ADD CONSTRAINT "hospitalisations_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_consultation_id_consultations_id_fk" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_farm_visit_id_farm_visits_id_fk" FOREIGN KEY ("farm_visit_id") REFERENCES "public"."farm_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_by_user_id_users_id_fk" FOREIGN KEY ("issued_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cashier_user_id_users_id_fk" FOREIGN KEY ("cashier_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_consultation_id_consultations_id_fk" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_ordered_by_user_id_users_id_fk" FOREIGN KEY ("ordered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lab_orders" ADD CONSTRAINT "lab_orders_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_reads" ADD CONSTRAINT "notification_reads_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_reads" ADD CONSTRAINT "notification_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_customer_id_customers_id_fk" FOREIGN KEY ("recipient_customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_attachments" ADD CONSTRAINT "patient_attachments_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_consultation_id_consultations_id_fk" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_prescribed_by_user_id_users_id_fk" FOREIGN KEY ("prescribed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_authorized_by_user_id_users_id_fk" FOREIGN KEY ("authorized_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_dispensed_by_user_id_users_id_fk" FOREIGN KEY ("dispensed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_processed_by_user_id_users_id_fk" FOREIGN KEY ("processed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_assigned_user_id_users_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_activity_logs" ADD CONSTRAINT "staff_activity_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "surgeries" ADD CONSTRAINT "surgeries_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "surgeries" ADD CONSTRAINT "surgeries_consultation_id_consultations_id_fk" FOREIGN KEY ("consultation_id") REFERENCES "public"."consultations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_logs" ADD CONSTRAINT "sync_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vaccinations" ADD CONSTRAINT "vaccinations_animal_id_animals_id_fk" FOREIGN KEY ("animal_id") REFERENCES "public"."animals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vaccinations" ADD CONSTRAINT "vaccinations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vaccinations" ADD CONSTRAINT "vaccinations_administered_by_user_id_users_id_fk" FOREIGN KEY ("administered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_reads_notif_user_idx" ON "notification_reads" USING btree ("notification_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_devices_user_device_uniq" ON "user_devices" USING btree ("user_id","device_id");