-- AlterTable
ALTER TABLE "products" ADD COLUMN     "image_path" TEXT,
ADD COLUMN     "image_url" TEXT,
ADD COLUMN     "sample_only" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "cost_source" TEXT NOT NULL DEFAULT 'ACTUAL';

-- CreateTable
CREATE TABLE "payment_transactions" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'VIPPS',
    "psp_reference" TEXT NOT NULL,
    "reference" TEXT,
    "entry_type" TEXT NOT NULL,
    "amount_nok" DECIMAL(12,2) NOT NULL,
    "fee_nok" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "ledger_date" TEXT,
    "sale_id" UUID,
    "match" "MatchStatus" NOT NULL DEFAULT 'NONE',
    "raw" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_transactions_company_id_sale_id_idx" ON "payment_transactions"("company_id", "sale_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_transactions_company_id_provider_psp_reference_entr_key" ON "payment_transactions"("company_id", "provider", "psp_reference", "entry_type");

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;
