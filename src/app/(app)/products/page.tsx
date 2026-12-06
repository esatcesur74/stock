import Link from "next/link";
import Image from "next/image";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { formatMoney, formatNok } from "@/lib/money";
import { Empty, PageHeader, PRODUCT_TABS, TableWrap, Tabs } from "@/components/ui";
import { Submit } from "@/components/submit";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ drop?: string; q?: string; archived?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const [company, drops, products] = await Promise.all([
    db.company.findUniqueOrThrow({ where: { id: ctx.companyId }, select: { shopCurrency: true } }),
    db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
    db.product.findMany({
      where: {
        companyId: ctx.companyId,
        archived: sp.archived === "1",
        ...(sp.drop ? { dropId: sp.drop === "none" ? null : sp.drop } : {}),
        ...(sp.q ? { OR: [{ name: { contains: sp.q, mode: "insensitive" } }, { variants: { some: { sku: { contains: sp.q, mode: "insensitive" } } } }] } : {}),
      },
      include: { drop: true, variants: { where: { archived: false } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title={t.products.title}
        actions={
          <Link href="/products/new" className="btn">
            + {t.products.new}
          </Link>
        }
      />
      <Tabs items={PRODUCT_TABS} active="/products" />
      <form className="flex flex-wrap gap-2">
        <input className="input max-w-xs" name="q" placeholder={`${t.common.search} (name / SKU)`} defaultValue={sp.q} />
        <select className="input max-w-xs" name="drop" defaultValue={sp.drop ?? ""}>
          <option value="">{t.common.all}</option>
          <option value="none">{t.drops.none}</option>
          {drops.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" value="1" defaultChecked={sp.archived === "1"} /> Archived / samples
        </label>
        <Submit className="btn-secondary">{t.common.search}</Submit>
      </form>

      {products.length === 0 ? (
        <Empty>{t.common.empty}</Empty>
      ) : (
        <TableWrap>
          <table className="table">
            <thead>
              <tr>
                <th>{t.products.name}</th>
                <th>{t.products.drop}</th>
                <th className="num">{t.products.variants}</th>
                <th className="num">{t.products.stock}</th>
                <th className="num">{t.products.salePrice}</th>
                <th className="num">{t.products.estimatedCost}</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const stock = p.variants.reduce((s, v) => s + v.stockQty, 0);
                const prices = p.variants.map((v) => Number(v.salePriceNok));
                const shopPrices = p.variants.filter((v) => v.shopPrice != null).map((v) => Number(v.shopPrice));
                return (
                  <tr key={p.id}>
                    <td>
                      <Link href={`/products/${p.id}`} className="flex items-center gap-3 hover:underline">
                        {p.imageUrl ? (
                          <Image src={p.imageUrl} alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded object-cover" />
                        ) : (
                          <span className="h-10 w-10 shrink-0 rounded bg-neutral-100" />
                        )}
                        <span>
                          <span className="font-medium">{p.name}</span>
                          {p.sampleOnly && <span className="badge ml-1 bg-neutral-100">sample only</span>}
                          {p.category && <span className="block text-xs text-neutral-500">{p.category}</span>}
                        </span>
                      </Link>
                    </td>
                    <td>{p.drop?.name ?? t.common.none}</td>
                    <td className="num">{p.variants.length}</td>
                    <td className="num">{stock}</td>
                    <td className="num">
                      {prices.length ? formatNok(Math.min(...prices)) : t.common.none}
                      {shopPrices.length > 0 && company.shopCurrency && company.shopCurrency !== "NOK" && (
                        <span className="block text-xs text-neutral-500">web {formatMoney(Math.min(...shopPrices), company.shopCurrency)}</span>
                      )}
                    </td>
                    <td className="num">{p.estimatedUnitCostNok ? formatNok(p.estimatedUnitCostNok) : t.common.none}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
