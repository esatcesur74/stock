import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { date, dec, int, str } from "@/lib/form";
import { createManualSale, type ManualLine } from "@/modules/sales/manual";
import type { SaleChannel } from "@/generated/prisma/client";
import { PageHeader } from "@/components/ui";
import { SaleForm } from "./sale-form";

async function saveSale(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const count = int(fd, "lineCount") ?? 0;
  const lines: ManualLine[] = [];
  for (let i = 0; i < count; i++) {
    const variantId = str(fd, `variantId_${i}`);
    const quantity = int(fd, `quantity_${i}`) ?? 0;
    if (!variantId || quantity <= 0) continue;
    lines.push({ variantId, quantity, listPriceNok: dec(fd, `price_${i}`), discountNok: dec(fd, `discount_${i}`), discountPct: dec(fd, `discountPct_${i}`) });
  }
  if (lines.length === 0) throw new Error("Add at least one product line");

  // Saat bilgisi olmadan girilen tarihi Oslo öğlen saatine sabitle (gün kaymasın)
  const day = date(fd, "soldAt") ?? new Date();
  const soldAt = new Date(day.getTime() + 12 * 3600 * 1000);

  const sale = await db.$transaction(
    (tx) =>
      createManualSale(tx, ctx.companyId, ctx.userId, {
        channel: (str(fd, "channel") ?? "POPUP") as SaleChannel,
        soldAt,
        orderNumber: str(fd, "orderNumber"),
        customerName: str(fd, "customerName"),
        shippingChargedNok: dec(fd, "shippingChargedNok"),
        shippingPaidNok: dec(fd, "shippingPaidNok"),
        paymentFeeNok: dec(fd, "paymentFeeNok"),
        notes: str(fd, "notes"),
        lines,
      }),
    { timeout: 20_000 },
  );
  redirect(`/sales/${sale.id}`);
}

export default async function NewSalePage({ searchParams }: { searchParams: Promise<{ channel?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const variants = await db.variant.findMany({
    where: { companyId: ctx.companyId, archived: false, product: { archived: false } },
    include: { product: true },
    orderBy: [{ product: { name: "asc" } }, { color: "asc" }, { size: "asc" }],
  });
  const opts = variants.map((v) => ({
    id: v.id,
    label: `${v.product.name} · ${[v.color, v.size].filter(Boolean).join(" / ")} (${v.sku})`,
    price: Number(v.salePriceNok),
    stock: v.stockQty,
  }));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" });

  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader title="New sale" sub="Pop-up, Vipps, invoice or manual sale. Shopify orders arrive automatically." back="/sales" />
      <SaleForm variants={opts} action={saveSale} defaultChannel={sp.channel ?? "POPUP"} today={today} />
    </div>
  );
}
