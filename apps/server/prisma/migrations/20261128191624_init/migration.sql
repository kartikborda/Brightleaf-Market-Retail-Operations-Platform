-- CreateTable
CREATE TABLE "stores" (
    "store_id" TEXT NOT NULL,
    "store_name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,

    CONSTRAINT "stores_pkey" PRIMARY KEY ("store_id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" SERIAL NOT NULL,
    "store_id" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "device_type" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff" (
    "id" SERIAL NOT NULL,
    "store_id" TEXT NOT NULL,
    "staff_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,

    CONSTRAINT "staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "default_tax_group" TEXT NOT NULL,
    "min_age" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "tax_groups" (
    "code" TEXT NOT NULL,
    "rate_percent" DECIMAL(5,2) NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "tax_groups_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "price_list_items" (
    "id" SERIAL NOT NULL,
    "store_id" TEXT NOT NULL,
    "item_code" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "department_code" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "tax_group" TEXT NOT NULL,
    "min_age" INTEGER NOT NULL DEFAULT 0,
    "unit" TEXT NOT NULL DEFAULT 'EA',
    "containers" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "price_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_files" (
    "id" SERIAL NOT NULL,
    "filename" TEXT NOT NULL,
    "file_type" TEXT NOT NULL,
    "format_version" TEXT,
    "store_id" TEXT,
    "content_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "file_timestamp" TIMESTAMP(3),
    "records_accepted" INTEGER NOT NULL DEFAULT 0,
    "records_duplicate" INTEGER NOT NULL DEFAULT 0,
    "records_flagged" INTEGER NOT NULL DEFAULT 0,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "error_details" TEXT,
    "quarantine_reason" TEXT,

    CONSTRAINT "processed_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" SERIAL NOT NULL,
    "store_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "device_id" TEXT NOT NULL,
    "staff_id" TEXT NOT NULL,
    "shift_no" INTEGER NOT NULL,
    "business_date" DATE NOT NULL,
    "start_time" TIMESTAMP(3) NOT NULL,
    "end_time" TIMESTAMP(3) NOT NULL,
    "original_seq" INTEGER,
    "net_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "gift_card_loads" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "grand_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flag_reasons" JSONB,
    "processed_file_id" INTEGER,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_lines" (
    "id" SERIAL NOT NULL,
    "transaction_id" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "line_type" TEXT NOT NULL,
    "item_code" TEXT,
    "variant" TEXT,
    "description" TEXT NOT NULL,
    "department_code" TEXT,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "tax_group" TEXT,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flag_reason" TEXT,

    CONSTRAINT "transaction_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_tenders" (
    "id" SERIAL NOT NULL,
    "transaction_id" INTEGER NOT NULL,
    "tender_type" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "tendered" DECIMAL(12,2),
    "change" DECIMAL(12,2),
    "card_type" TEXT,
    "last_four" TEXT,
    "auth_code" TEXT,
    "wallet" TEXT,
    "account_id" TEXT,
    "card_suffix" TEXT,

    CONSTRAINT "transaction_tenders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_taxes" (
    "id" SERIAL NOT NULL,
    "transaction_id" INTEGER NOT NULL,
    "tax_group" TEXT NOT NULL,
    "taxable" DECIMAL(12,2) NOT NULL,
    "tax_amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "transaction_taxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gift_card_activity" (
    "id" SERIAL NOT NULL,
    "transaction_id" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "card_last_four" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "gift_card_activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_drops" (
    "id" SERIAL NOT NULL,
    "transaction_id" INTEGER NOT NULL,
    "envelope_no" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL,

    CONSTRAINT "cash_drops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_summaries" (
    "id" SERIAL NOT NULL,
    "store_id" TEXT NOT NULL,
    "business_date" DATE NOT NULL,
    "shift_no" INTEGER NOT NULL,
    "closed_at" TIMESTAMP(3) NOT NULL,
    "opening_float" DECIMAL(12,2) NOT NULL,
    "counted_cash" DECIMAL(12,2) NOT NULL,
    "tenders" JSONB NOT NULL,
    "gift_cards" JSONB NOT NULL,
    "cash_drops" JSONB NOT NULL,
    "exceptions" JSONB NOT NULL,
    "account_charges" JSONB NOT NULL,
    "processed_file_id" INTEGER,

    CONSTRAINT "shift_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eod_summaries" (
    "id" SERIAL NOT NULL,
    "store_id" TEXT NOT NULL,
    "business_date" DATE NOT NULL,
    "closed_at" TIMESTAMP(3) NOT NULL,
    "reported_transactions" INTEGER NOT NULL,
    "reported_net_sales" DECIMAL(12,2) NOT NULL,
    "reported_tax" DECIMAL(12,2) NOT NULL,
    "reported_gift_card_loads" DECIMAL(12,2) NOT NULL,
    "reported_grand_total" DECIMAL(12,2) NOT NULL,
    "departments" JSONB NOT NULL,
    "taxes" JSONB NOT NULL,
    "tenders" JSONB NOT NULL,
    "gift_cards" JSONB NOT NULL,
    "cash_drops" JSONB NOT NULL,
    "exceptions" JSONB NOT NULL,
    "account_charges" JSONB NOT NULL,
    "processed_file_id" INTEGER,

    CONSTRAINT "eod_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_files" (
    "id" SERIAL NOT NULL,
    "change_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),
    "overall_result" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "filename" TEXT NOT NULL,

    CONSTRAINT "change_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_file_items" (
    "id" SERIAL NOT NULL,
    "change_file_id" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "item_code" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "description" TEXT,
    "department_code" TEXT,
    "tax_group" TEXT,
    "min_age" INTEGER,
    "unit" TEXT,
    "containers" INTEGER,
    "old_price" DECIMAL(12,2),
    "new_price" DECIMAL(12,2),
    "result" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,

    CONSTRAINT "change_file_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_accounts" (
    "account_id" TEXT NOT NULL,
    "business_name" TEXT NOT NULL,
    "home_store" TEXT NOT NULL,
    "credit_limit" DECIMAL(12,2) NOT NULL,
    "terms" TEXT NOT NULL,
    "status" TEXT NOT NULL,

    CONSTRAINT "business_accounts_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "account_charges" (
    "id" SERIAL NOT NULL,
    "account_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "transaction_seq" INTEGER NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "business_date" DATE NOT NULL,

    CONSTRAINT "account_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" SERIAL NOT NULL,
    "supplier_name" TEXT,
    "invoice_number" TEXT,
    "invoice_date" DATE,
    "fees" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discounts" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "invoice_total" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "original_filename" TEXT NOT NULL,
    "stored_file_path" TEXT NOT NULL,
    "ai_extraction" JSONB,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMP(3),

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" SERIAL NOT NULL,
    "invoice_id" INTEGER NOT NULL,
    "line_no" INTEGER NOT NULL,
    "extracted_item_code" TEXT,
    "extracted_description" TEXT NOT NULL,
    "case_quantity" DECIMAL(12,3) NOT NULL,
    "units_per_case" INTEGER NOT NULL,
    "case_cost" DECIMAL(12,2) NOT NULL,
    "line_total" DECIMAL(12,2) NOT NULL,
    "unit_cost" DECIMAL(12,4) NOT NULL,
    "matched_item_code" TEXT,
    "matched_variant" TEXT,
    "match_confidence" DECIMAL(5,4),
    "match_status" TEXT NOT NULL DEFAULT 'UNMATCHED',
    "selling_price" DECIMAL(12,2),
    "margin_percent" DECIMAL(7,2),

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ask_query_logs" (
    "id" SERIAL NOT NULL,
    "question" TEXT NOT NULL,
    "selected_tool" TEXT NOT NULL,
    "validated_params" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "asked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ask_query_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "devices_store_id_device_id_key" ON "devices"("store_id", "device_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_store_id_staff_id_key" ON "staff"("store_id", "staff_id");

-- CreateIndex
CREATE INDEX "price_list_items_store_id_department_code_idx" ON "price_list_items"("store_id", "department_code");

-- CreateIndex
CREATE UNIQUE INDEX "price_list_items_store_id_item_code_variant_key" ON "price_list_items"("store_id", "item_code", "variant");

-- CreateIndex
CREATE UNIQUE INDEX "processed_files_content_hash_key" ON "processed_files"("content_hash");

-- CreateIndex
CREATE INDEX "processed_files_filename_idx" ON "processed_files"("filename");

-- CreateIndex
CREATE INDEX "processed_files_status_idx" ON "processed_files"("status");

-- CreateIndex
CREATE INDEX "transactions_store_id_business_date_idx" ON "transactions"("store_id", "business_date");

-- CreateIndex
CREATE INDEX "transactions_store_id_business_date_shift_no_idx" ON "transactions"("store_id", "business_date", "shift_no");

-- CreateIndex
CREATE INDEX "transactions_type_status_idx" ON "transactions"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_store_id_seq_key" ON "transactions"("store_id", "seq");

-- CreateIndex
CREATE INDEX "transaction_lines_transaction_id_idx" ON "transaction_lines"("transaction_id");

-- CreateIndex
CREATE INDEX "transaction_lines_department_code_idx" ON "transaction_lines"("department_code");

-- CreateIndex
CREATE INDEX "transaction_tenders_transaction_id_idx" ON "transaction_tenders"("transaction_id");

-- CreateIndex
CREATE INDEX "transaction_tenders_tender_type_idx" ON "transaction_tenders"("tender_type");

-- CreateIndex
CREATE INDEX "transaction_taxes_transaction_id_idx" ON "transaction_taxes"("transaction_id");

-- CreateIndex
CREATE INDEX "gift_card_activity_transaction_id_idx" ON "gift_card_activity"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_drops_transaction_id_key" ON "cash_drops"("transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_summaries_store_id_business_date_shift_no_key" ON "shift_summaries"("store_id", "business_date", "shift_no");

-- CreateIndex
CREATE UNIQUE INDEX "eod_summaries_store_id_business_date_key" ON "eod_summaries"("store_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "change_files_change_id_key" ON "change_files"("change_id");

-- CreateIndex
CREATE INDEX "change_files_store_id_status_idx" ON "change_files"("store_id", "status");

-- CreateIndex
CREATE INDEX "change_file_items_change_file_id_idx" ON "change_file_items"("change_file_id");

-- CreateIndex
CREATE INDEX "account_charges_account_id_business_date_idx" ON "account_charges"("account_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "account_charges_store_id_transaction_seq_account_id_key" ON "account_charges"("store_id", "transaction_seq", "account_id");

-- CreateIndex
CREATE INDEX "invoice_lines_invoice_id_idx" ON "invoice_lines"("invoice_id");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff" ADD CONSTRAINT "staff_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("store_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_processed_file_id_fkey" FOREIGN KEY ("processed_file_id") REFERENCES "processed_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_lines" ADD CONSTRAINT "transaction_lines_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_tenders" ADD CONSTRAINT "transaction_tenders_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_taxes" ADD CONSTRAINT "transaction_taxes_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gift_card_activity" ADD CONSTRAINT "gift_card_activity_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_drops" ADD CONSTRAINT "cash_drops_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_summaries" ADD CONSTRAINT "shift_summaries_processed_file_id_fkey" FOREIGN KEY ("processed_file_id") REFERENCES "processed_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eod_summaries" ADD CONSTRAINT "eod_summaries_processed_file_id_fkey" FOREIGN KEY ("processed_file_id") REFERENCES "processed_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_file_items" ADD CONSTRAINT "change_file_items_change_file_id_fkey" FOREIGN KEY ("change_file_id") REFERENCES "change_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_charges" ADD CONSTRAINT "account_charges_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "business_accounts"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
