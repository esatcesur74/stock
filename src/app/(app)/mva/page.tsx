import Link from "next/link";
import { t } from "@/i18n";
import { getContext } from "@/lib/auth";
import { formatNok } from "@/lib/money";
import { mvaTermin } from "@/modules/mva/mva";
import { terminSummary } from "@/modules/mva/summary";
import { PageHeader, Stat, TableWrap } from "@/components/ui";

const TERMIN_LABEL = ["", "Oca–Şub", "Mar–Nis", "May–Haz", "Tem–Ağu", "Eyl–Eki", "Kas–Ara"];
// Skatteetaten son günleri: terminin bitişinden sonraki ikinci ayın 10'u; Mayıs–Haziran için 31 Ağustos
const DUE = ["", "10.04", "10.06", "31.08", "10.10", "10.12", "10.02"];

function now() {
  return new Date();
}

export default async function MvaPage({ searchParams }: { searchParams: Promise<{ year?: string; termin?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const cur = mvaTermin(now());
  const year = Number(sp.year) || cur.year;
  const termin = Math.min(6, Math.max(1, Number(sp.termin) || cur.termin));
  const all = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => terminSummary(ctx.companyId, year, n)));
  const s = all[termin - 1];
  const reg = ctx.company.mvaRegisteredFrom;
  const day = (dt: Date) => dt.toLocaleDateString("nb-NO", { timeZone: "UTC" });

  return (
    <div className="space-y-4">
      <PageHeader
        title="MVA termin özeti"
        actions={
          <div className="flex gap-1 text-sm">
            <Link href={`/mva?year=${year - 1}&termin=${termin}`} className="btn-secondary">← {year - 1}</Link>
            <Link href={`/mva?year=${year + 1}&termin=${termin}`} className="btn-secondary">{year + 1} →</Link>
          </div>
        }
      />
      <p className="text-sm text-neutral-600">
        MVA kaydı: {reg ? day(reg) : "girilmemiş (Ayarlar)"} · oran %{String(ctx.company.mvaRatePct)}
      </p>

      <TableWrap>
        <table className="table min-w-[700px]">
          <thead>
            <tr>
              <th>Termin {year}</th>
              <th className="num">Utgående MVA</th>
              <th className="num">Innførsels-MVA</th>
              <th className="num">Inngående (kargo)</th>
              <th className="num">Ödenecek / iade</th>
              <th>Son gün</th>
            </tr>
          </thead>
          <tbody>
            {all.map((x) => (
              <tr key={x.termin} className={x.termin === termin ? "bg-neutral-100" : ""}>
                <td>
                  <Link href={`/mva?year=${year}&termin=${x.termin}`} className="font-medium hover:underline">
                    {x.termin}. {TERMIN_LABEL[x.termin]}
                  </Link>
                </td>
                <td className="num">{formatNok(x.outputMva)}</td>
                <td className="num">{formatNok(x.importMva)}</td>
                <td className="num">{formatNok(x.inputMvaShipping)}</td>
                <td className={`num font-medium ${x.netPayable.isNeg() ? "text-green-700" : ""}`}>{formatNok(x.netPayable)}</td>
                <td>{DUE[x.termin]}.{x.termin === 6 ? year + 1 : year}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>

      <h2 className="font-semibold">
        {termin}. termin ({day(s.from)} – {day(new Date(s.to.getTime() - 86400000))})
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Satış (MVA hariç, %25)" value={formatNok(s.outputBase)} />
        <Stat label="Utgående MVA %25" value={formatNok(s.outputMva)} />
        <Stat label="Innførsels-MVA (indirilebilir)" value={formatNok(s.importMva)} />
        <Stat
          label={s.netPayable.isNeg() ? "Geri alınacak" : "Ödenecek"}
          value={formatNok(s.netPayable.abs())}
          tone={s.netPayable.isNeg() ? "pos" : undefined}
        />
      </div>

      <section className="card space-y-2 text-sm">
        <h3 className="font-medium">Utgående MVA – kanala göre</h3>
        {s.byChannel.length === 0 ? (
          <p className="text-neutral-500">Bu terminde MVA’lı satış yok.</p>
        ) : (
          <ul className="space-y-1">
            {s.byChannel.map((c) => (
              <li key={c.channel} className="flex justify-between">
                <span>{t.channels[c.channel]} ({c.count} satış)</span>
                <span className="num">{formatNok(c.base)} + {formatNok(c.mva)}</span>
              </li>
            ))}
          </ul>
        )}
        {!s.exemptSales.isZero() && (
          <p className="text-neutral-500">MVA kaydı öncesi / MVA’sız satışlar: {formatNok(s.exemptSales)} (MVA hesaplanmaz)</p>
        )}
      </section>

      <section className="card space-y-2 text-sm">
        <h3 className="font-medium">Innførsels-MVA – satın almalar</h3>
        {s.importOrders.length === 0 ? (
          <p className="text-neutral-500">Bu terminde ithalat MVA’sı yok.</p>
        ) : (
          <ul className="space-y-1">
            {s.importOrders.map((o) => (
              <li key={o.id} className="flex justify-between">
                <Link href={`/purchases/${o.id}`} className="hover:underline">
                  {day(o.date)} · {o.reference ?? o.id.slice(0, 8)}
                </Link>
                <span className="num">{formatNok(o.mva)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-neutral-500">
          İthalat MVA’sı satın almanın teslim tarihine (yoksa sipariş tarihine) göre termine yazılır. MVA-meldingen’de innførsels-MVA hem hesaplanan hem indirilen olarak beyan edilir; burada net etkisi gösterilir.
        </p>
      </section>

      <p className="text-xs text-neutral-500">
        Bu özet beyanı hazırlamak için yardımcıdır; Skatteetaten’e göndermeden önce Altinn’deki MVA-meldingen ile karşılaştır. Satış ücretleri (Vipps/Shopify) MVA’dan muaf finans hizmeti sayıldığı için indirime girmez.
      </p>
    </div>
  );
}
