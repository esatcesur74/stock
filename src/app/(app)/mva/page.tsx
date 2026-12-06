import Link from "next/link";
import { t } from "@/i18n";
import { getContext } from "@/lib/auth";
import { formatNok } from "@/lib/money";
import { mvaTermin } from "@/modules/mva/mva";
import { terminSummary } from "@/modules/mva/summary";
import { PageHeader, Stat, TableWrap } from "@/components/ui";
import { AskClaude } from "@/components/ask-claude";

const TERMIN_LABEL = ["", "Jan–Feb", "Mar–Apr", "May–Jun", "Jul–Aug", "Sep–Oct", "Nov–Dec"];
// Skatteetaten deadlines: the 10th of the second month after the term; 31 August for May–June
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
        title="VAT (MVA)"
        sub={`Registered: ${reg ? day(reg) : "not set (Settings)"} · rate ${String(ctx.company.mvaRatePct)}%`}
        actions={
          <div className="flex flex-wrap gap-2 text-sm">
            <AskClaude
              prompt={`Help me check my Norwegian MVA-melding for term ${termin} (${TERMIN_LABEL[termin]}) ${year}: sales base excl. VAT ${formatNok(s.outputBase)}, output VAT ${formatNok(s.outputMva)}, import VAT ${formatNok(s.importMva)}, input VAT on shipping ${formatNok(s.inputMvaShipping)}, net payable ${formatNok(s.netPayable)}, sales before registration/exempt ${formatNok(s.exemptSales)}. Which boxes (poster) do these go in, and is anything missing?`}
              label="Ask Claude to check"
            />
            <Link href={`/mva?year=${year - 1}&termin=${termin}`} className="btn-secondary">← {year - 1}</Link>
            <Link href={`/mva?year=${year + 1}&termin=${termin}`} className="btn-secondary">{year + 1} →</Link>
          </div>
        }
      />

      <TableWrap>
        <table className="table min-w-[700px]">
          <thead>
            <tr>
              <th>Term {year}</th>
              <th className="num">Output VAT</th>
              <th className="num">Import VAT</th>
              <th className="num">Input VAT (shipping)</th>
              <th className="num">To pay / refund</th>
              <th>Due</th>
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
        Term {termin} ({day(s.from)} – {day(new Date(s.to.getTime() - 86400000))})
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Sales (excl. VAT, 25%)" value={formatNok(s.outputBase)} />
        <Stat label="Output VAT 25%" value={formatNok(s.outputMva)} />
        <Stat label="Import VAT (deductible)" value={formatNok(s.importMva)} />
        <Stat
          label={s.netPayable.isNeg() ? "Refund" : "To pay"}
          value={formatNok(s.netPayable.abs())}
          tone={s.netPayable.isNeg() ? "pos" : undefined}
        />
      </div>

      <section className="card space-y-2 text-sm">
        <h3 className="font-medium">Output VAT by channel</h3>
        {s.byChannel.length === 0 ? (
          <p className="text-neutral-500">No VAT sales in this term.</p>
        ) : (
          <ul className="space-y-1">
            {s.byChannel.map((c) => (
              <li key={c.channel} className="flex justify-between">
                <span>{t.channels[c.channel]} ({c.count} sales)</span>
                <span className="num">{formatNok(c.base)} + {formatNok(c.mva)}</span>
              </li>
            ))}
          </ul>
        )}
        {!s.exemptSales.isZero() && (
          <p className="text-neutral-500">Sales before registration / without VAT: {formatNok(s.exemptSales)} (no VAT)</p>
        )}
      </section>

      <section className="card space-y-2 text-sm">
        <h3 className="font-medium">Import VAT from purchases</h3>
        {s.importOrders.length === 0 ? (
          <p className="text-neutral-500">No import VAT in this term.</p>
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
          Import VAT is placed in the term of the purchase’s received date (or order date). In the MVA-melding import VAT is reported both as calculated and deducted; the net effect is shown here.
        </p>
      </section>

      <p className="text-xs text-neutral-500">
        This summary helps you prepare the return; compare it with the MVA-melding in Altinn before you submit it to Skatteetaten. Payment fees (Vipps/Shopify) are VAT-exempt financial services, so they are not deducted.
      </p>
    </div>
  );
}
