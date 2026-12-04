import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { createPurchase } from "../actions";
import { PurchaseHeaderFields } from "../header-fields";
import { Submit } from "@/components/submit";

export default async function NewPurchasePage() {
  const ctx = await getContext();
  const [drops, suppliers] = await Promise.all([
    db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
    db.supplier.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
  ]);
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title={t.purchases.new} back="/purchases" />
      <form action={createPurchase} className="card grid gap-3 sm:grid-cols-3">
        <PurchaseHeaderFields drops={drops} suppliers={suppliers} defaultRate={ctx.company.defaultUsdNok.toString()} />
        <div className="sm:col-span-3">
          <Submit className="btn">{t.common.save}</Submit>
        </div>
      </form>
    </div>
  );
}
