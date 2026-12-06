import Link from "next/link";
import { getContext } from "@/lib/auth";
import { formatNok, formatPct, formatNum } from "@/lib/money";
import { salesStats, shopifyTraffic, type Row } from "@/modules/stats/queries";
import { Empty, PageHeader, Stat, TableWrap } from "@/components/ui";

const PERIODS = [
  { key: "30", label: "30 gün", days: 30 },
  { key: "90", label: "90 gün", days: 90 },
  { key: "365", label: "1 yıl", days: 365 },
  { key: "all", label: "Tümü", days: null },
] as const;

const CHANNEL: Record<string, string> = { SHOPIFY: "Shopify", VIPPS: "Vipps", POPUP: "Pop-up", MANUAL: "Elle", INVOICE: "Fatura" };

function daysAgo(n: number) {
  return new Date(Date.now() - n * 24 * 3600 * 1000);
}

function Bars({ title, rows, label = (k: string) => k }: { title: string; rows: Row[]; label?: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.orders));
  return (
    <div className="card space-y-2">
      <div className="text-sm font-medium">{title}</div>
      {rows.length === 0 ? (
        <div className="text-xs text-neutral-500">Veri yok</div>
      ) : (
        rows.map((r) => (
          <div key={r.key} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="truncate">{label(r.key)}</span>
              <span className="whitespace-nowrap text-neutral-500">
                {r.orders} · {formatNok(r.revenue)}
              </span>
            </div>
            <div className="mt-0.5 h-1.5 rounded bg-neutral-100">
              <div className="h-1.5 rounded bg-neutral-800" style={{ width: `${(r.orders / max) * 100}%` }} />
            </div>
          </div>
        ))
      )}
    </div>
  );
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
/** ShopifyQL oranları 0-1 veya 0-100 gelebilir */
const pct = (v: unknown) => {
  const n = num(v);
  if (n === null || Number.isNaN(n)) return "—";
  return formatPct(n <= 1 ? n * 100 : n);
};

export default async function StatsPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const period = PERIODS.find((x) => x.key === sp.p) ?? PERIODS[0];
  const from = period.days ? daysAgo(period.days) : undefined;

  const [s, traffic] = await Promise.all([salesStats(ctx.companyId, from), shopifyTraffic(ctx.companyId, period.days ?? 365)]);
  const returningPct = s.newCustomers + s.returningOrders ? (s.returningOrders / (s.newCustomers + s.returningOrders)) * 100 : 0;

  return (
    <div className="space-y-4">
      <PageHeader title="İstatistik" />
      <div className="flex gap-2 text-sm">
        {PERIODS.map((x) => (
          <Link key={x.key} href={`/stats?p=${x.key}`} className={`rounded px-2 py-1 ${x.key === period.key ? "bg-neutral-900 text-white" : "bg-white"}`}>
            {x.label}
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Sipariş" value={formatNum(s.orders)} />
        <Stat label="Ciro (MVA dahil)" value={formatNok(s.revenue)} sub={`Kâr ${formatNok(s.profit)}`} />
        <Stat label="Sepet ortalaması" value={formatNok(s.aov)} />
        <Stat
          label="Müşteri"
          value={formatNum(s.customers)}
          sub={`${s.newCustomers} yeni · ${s.returningOrders} tekrar sipariş (${formatPct(returningPct)})`}
        />
      </div>

      <div className="space-y-2">
        <div className="text-sm font-medium">
          Web sitesi trafiği (Shopify{period.days ? `, son ${period.days} gün` : ", son 1 yıl"})
        </div>
        {"error" in traffic ? (
          <Empty>{traffic.error}</Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="Ziyaret (oturum)" value={formatNum(num(traffic.totals.sessions) ?? 0)} />
              <Stat label="Conversion rate" value={pct(traffic.totals.conversion_rate)} />
              <Stat label="Sepete ekleyen" value={formatNum(num(traffic.totals.sessions_with_cart_additions) ?? 0)} />
              <Stat label="Ödemeye geçen" value={formatNum(num(traffic.totals.sessions_that_reached_checkout) ?? 0)} />
              <Stat label="Satın alan" value={formatNum(num(traffic.totals.sessions_that_completed_checkout) ?? 0)} />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {[
                { title: "Trafik kaynağı", rows: traffic.bySource, key: "referrer_source" },
                { title: "Cihaz", rows: traffic.byDevice, key: "session_device_type" },
              ].map((t) => (
                <TableWrap key={t.title}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{t.title}</th>
                        <th className="num">Ziyaret</th>
                        <th className="num">Conversion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.rows.map((r, i) => (
                        <tr key={i}>
                          <td>{String(r[t.key] ?? "—")}</td>
                          <td className="num">{formatNum(num(r.sessions) ?? 0)}</td>
                          <td className="num">{pct(r.conversion_rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <Bars title="Şehir (Shopify)" rows={s.cities} />
        <Bars title="Bölge / fylke (Shopify)" rows={s.regions} />
        <Bars title="Ülke (Shopify)" rows={s.countries} />
        <Bars title="Satış kanalı" rows={s.channels} label={(k) => CHANNEL[k] ?? k} />
        <Bars title="Siparişin geldiği site (Shopify)" rows={s.sources} />
        <Bars title="Haftanın günü" rows={s.weekdays} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Bars title="Aylık (son 12 ay)" rows={s.months} />
        <div className="card space-y-1">
          <div className="text-sm font-medium">En çok satan ürünler (adet)</div>
          {s.topProducts.length === 0 ? (
            <div className="text-xs text-neutral-500">Veri yok</div>
          ) : (
            s.topProducts.map((p) => (
              <div key={p.title} className="flex justify-between gap-2 text-sm">
                <span className="truncate">{p.title}</span>
                <span className="text-neutral-500">{p.units}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <p className="text-xs text-neutral-500">
        Cinsiyet bilgisi Shopify ve Vipps’te tutulmadığı için gösterilemiyor. Müşteri sayısı Shopify müşteri kaydı, e-posta veya isimle hesaplanır; isimsiz Vipps/pop-up satışları sayılmaz{s.unknownCustomer ? ` (${s.unknownCustomer} sipariş)` : ""}. {s.repeatCustomers} müşteri birden fazla sipariş verdi.
      </p>
    </div>
  );
}
