-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "tracking_no" TEXT;

-- AlterTable
ALTER TABLE "shipping_costs" ADD COLUMN     "description" TEXT,
ADD COLUMN     "gross_nok" DECIMAL(12,2);

-- CreateIndex
CREATE INDEX "sales_company_id_tracking_no_idx" ON "sales"("company_id", "tracking_no");

-- CreateIndex
CREATE INDEX "shipping_costs_company_id_order_ref_idx" ON "shipping_costs"("company_id", "order_ref");
