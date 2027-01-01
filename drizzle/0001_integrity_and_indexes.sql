-- A sign-in may only belong to one customer record. Where older data links several, keep the
-- approved (then oldest) record linked and note the change on the others. No customer is deleted.
WITH ranked AS (
  SELECT id, user_id, row_number() OVER (
    PARTITION BY user_id ORDER BY (approval_status = 'approved') DESC, id
  ) AS position FROM customers WHERE user_id IS NOT NULL
)
UPDATE customers c
SET user_id = NULL,
    notes = concat_ws(E'\n', c.notes, 'Unlinked from sign-in account ' || ranked.user_id || ' because another customer record already uses it.')
FROM ranked WHERE ranked.id = c.id AND ranked.position > 1;--> statement-breakpoint
-- Returned goods lower what is owed. Earlier versions re-opened the debt after a refund.
UPDATE invoices i
SET outstanding_ugx = GREATEST(0, i.total_ugx - r.returned - i.amount_paid_ugx)
FROM (SELECT invoice_id, sum(refund_amount_ugx) AS returned FROM sale_returns GROUP BY invoice_id) r
WHERE r.invoice_id = i.id AND i.status <> 'void' AND i.is_reversed = false;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD COLUMN "invoice_id" integer;--> statement-breakpoint
ALTER TABLE "user_sessions" ADD COLUMN "revoked_at" timestamp;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "animals_customer_id_idx" ON "animals" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "animals_farm_id_idx" ON "animals" USING btree ("farm_id");--> statement-breakpoint
CREATE INDEX "appointments_customer_id_idx" ON "appointments" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "appointments_appointment_date_idx" ON "appointments" USING btree ("appointment_date");--> statement-breakpoint
CREATE INDEX "appointments_status_idx" ON "appointments" USING btree ("status");--> statement-breakpoint
CREATE INDEX "cash_movements_register_id_idx" ON "cash_movements" USING btree ("register_id");--> statement-breakpoint
CREATE INDEX "clinical_audit_logs_animal_id_idx" ON "clinical_audit_logs" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "clinical_reminders_log_animal_id_idx" ON "clinical_reminders_log" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "consultations_animal_id_idx" ON "consultations" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "consultations_visit_date_idx" ON "consultations" USING btree ("visit_date");--> statement-breakpoint
CREATE INDEX "customer_approval_history_customer_id_idx" ON "customer_approval_history" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_feedback_customer_id_idx" ON "customer_feedback" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customers_phone_idx" ON "customers" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "customers_approval_status_idx" ON "customers" USING btree ("approval_status");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_user_id_uniq" ON "customers" USING btree ("user_id") WHERE user_id is not null;--> statement-breakpoint
CREATE INDEX "dewormings_animal_id_idx" ON "dewormings" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "dewormings_next_due_date_idx" ON "dewormings" USING btree ("next_due_date");--> statement-breakpoint
CREATE INDEX "expenses_expense_date_idx" ON "expenses" USING btree ("expense_date");--> statement-breakpoint
CREATE INDEX "farm_visits_customer_id_idx" ON "farm_visits" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "farm_visits_farm_id_idx" ON "farm_visits" USING btree ("farm_id");--> statement-breakpoint
CREATE INDEX "farm_visits_visit_date_idx" ON "farm_visits" USING btree ("visit_date");--> statement-breakpoint
CREATE INDEX "farms_customer_id_idx" ON "farms" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "follow_up_visits_animal_id_idx" ON "follow_up_visits" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "follow_up_visits_due_date_idx" ON "follow_up_visits" USING btree ("due_date");--> statement-breakpoint
CREATE INDEX "herd_events_farm_id_idx" ON "herd_events" USING btree ("farm_id");--> statement-breakpoint
CREATE INDEX "herd_events_customer_id_idx" ON "herd_events" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "hospitalisations_animal_id_idx" ON "hospitalisations" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "invoice_items_invoice_id_idx" ON "invoice_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_items_product_id_idx" ON "invoice_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "invoices_customer_id_idx" ON "invoices" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "invoices_consultation_id_idx" ON "invoices" USING btree ("consultation_id");--> statement-breakpoint
CREATE INDEX "invoices_issue_date_idx" ON "invoices" USING btree ("issue_date");--> statement-breakpoint
CREATE INDEX "invoices_status_idx" ON "invoices" USING btree ("status");--> statement-breakpoint
CREATE INDEX "lab_orders_animal_id_idx" ON "lab_orders" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "lab_orders_consultation_id_idx" ON "lab_orders" USING btree ("consultation_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_notification_id_idx" ON "notification_deliveries" USING btree ("notification_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_user_id_idx" ON "notifications" USING btree ("recipient_user_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_customer_id_idx" ON "notifications" USING btree ("recipient_customer_id");--> statement-breakpoint
CREATE INDEX "notifications_created_at_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "patient_attachments_animal_id_idx" ON "patient_attachments" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "payments_invoice_id_idx" ON "payments" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "payments_customer_id_idx" ON "payments" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "payments_payment_date_idx" ON "payments" USING btree ("payment_date");--> statement-breakpoint
CREATE INDEX "prescriptions_consultation_id_idx" ON "prescriptions" USING btree ("consultation_id");--> statement-breakpoint
CREATE INDEX "prescriptions_animal_id_idx" ON "prescriptions" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "prescriptions_product_id_idx" ON "prescriptions" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "prescriptions_invoice_id_idx" ON "prescriptions" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "prescriptions_status_idx" ON "prescriptions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "product_batches_product_id_idx" ON "product_batches" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "product_batches_expiry_date_idx" ON "product_batches" USING btree ("expiry_date");--> statement-breakpoint
CREATE INDEX "purchase_items_purchase_id_idx" ON "purchase_items" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "purchase_items_product_id_idx" ON "purchase_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "purchases_supplier_id_idx" ON "purchases" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "sale_returns_invoice_id_idx" ON "sale_returns" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "sale_returns_return_date_idx" ON "sale_returns" USING btree ("return_date");--> statement-breakpoint
CREATE INDEX "service_requests_customer_id_idx" ON "service_requests" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "service_requests_status_idx" ON "service_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "service_requests_created_at_idx" ON "service_requests" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "staff_activity_logs_created_at_idx" ON "staff_activity_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "stock_transactions_product_id_idx" ON "stock_transactions" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "stock_transactions_batch_id_idx" ON "stock_transactions" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "stock_transactions_reference_idx" ON "stock_transactions" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "stock_transactions_created_at_idx" ON "stock_transactions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "supplier_payments_supplier_id_idx" ON "supplier_payments" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_payments_purchase_id_idx" ON "supplier_payments" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "surgeries_animal_id_idx" ON "surgeries" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "sync_logs_client_mutation_id_idx" ON "sync_logs" USING btree ("client_mutation_id");--> statement-breakpoint
CREATE INDEX "sync_logs_created_at_idx" ON "sync_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "user_sessions_user_id_idx" ON "user_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "vaccinations_animal_id_idx" ON "vaccinations" USING btree ("animal_id");--> statement-breakpoint
CREATE INDEX "vaccinations_next_due_date_idx" ON "vaccinations" USING btree ("next_due_date");