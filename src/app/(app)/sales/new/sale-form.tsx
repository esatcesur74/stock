"use client";

import { useMemo, useState } from "react";

type VariantOpt = { id: string; label: string; price: number; stock: number };
type Line = { key: number; variantId: string; quantity: string; price: string; discount: string; discountPct: string };

const nok = new Intl.NumberFormat("nb-NO", { style: "currency", currency: "NOK" });
const num = (s: string) => {
  const n = Number(s.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

let seq = 1;
const emptyLine = (): Line => ({ key: seq++, variantId: "", quantity: "1", price: "", discount: "", discountPct: "" });

export function SaleForm({
  variants,
  action,
  defaultChannel,
  today,
}: {
  variants: VariantOpt[];
  action: (fd: FormData) => void;
  defaultChannel: string;
  today: string;
}) {
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [shipping, setShipping] = useState("");
  const [filter, setFilter] = useState("");
  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants]);
  const shown = filter ? variants.filter((v) => v.label.toLowerCase().includes(filter.toLowerCase())) : variants;

  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const lineTotal = (l: Line) => {
    const v = byId.get(l.variantId);
    const price = l.price ? num(l.price) : (v?.price ?? 0);
    const gross = price * num(l.quantity);
    const disc = l.discount ? num(l.discount) : (gross * num(l.discountPct)) / 100;
    return gross - disc;
  };
  const total = lines.reduce((s, l) => s + lineTotal(l), 0) + num(shipping);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="lineCount" value={lines.length} />
      <div className="card grid gap-3 sm:grid-cols-4">
        <label className="block">
          <span className="label">Kanal</span>
          <select className="input" name="channel" defaultValue={defaultChannel}>
            <option value="POPUP">Pop-up</option>
            <option value="INVOICE">Fatura</option>
            <option value="VIPPS">Vipps (elle)</option>
            <option value="MANUAL">Elle / diğer</option>
          </select>
        </label>
        <label className="block">
          <span className="label">Tarih</span>
          <input className="input" type="date" name="soldAt" defaultValue={today} required />
        </label>
        <label className="block">
          <span className="label">Fatura / fiş no</span>
          <input className="input" name="orderNumber" />
        </label>
        <label className="block">
          <span className="label">Müşteri</span>
          <input className="input" name="customerName" />
        </label>
      </div>

      <div className="space-y-2">
        <input className="input" placeholder="Ürün ara (ad, renk, beden, SKU)" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {lines.map((l, idx) => {
          const v = byId.get(l.variantId);
          return (
            <div key={l.key} className="card grid grid-cols-2 gap-2 sm:grid-cols-[3fr_.7fr_1fr_1fr_.8fr_auto] sm:items-end">
              <label className="col-span-2 block sm:col-span-1">
                <span className="label">Ürün</span>
                <select className="input" name={`variantId_${idx}`} value={l.variantId} onChange={(e) => update(l.key, { variantId: e.target.value })} required>
                  <option value="">— seç —</option>
                  {(v && !shown.includes(v) ? [v, ...shown] : shown).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label} · stok {o.stock}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Adet</span>
                <input className="input" name={`quantity_${idx}`} inputMode="numeric" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} required />
              </label>
              <label className="block">
                <span className="label">Fiyat (MVA dahil)</span>
                <input className="input" name={`price_${idx}`} inputMode="decimal" placeholder={v ? String(v.price) : ""} value={l.price} onChange={(e) => update(l.key, { price: e.target.value })} />
              </label>
              <label className="block">
                <span className="label">İndirim NOK</span>
                <input className="input" name={`discount_${idx}`} inputMode="decimal" value={l.discount} onChange={(e) => update(l.key, { discount: e.target.value, discountPct: "" })} />
              </label>
              <label className="block">
                <span className="label">İndirim %</span>
                <input className="input" name={`discountPct_${idx}`} inputMode="decimal" value={l.discountPct} onChange={(e) => update(l.key, { discountPct: e.target.value, discount: "" })} />
              </label>
              <div className="flex items-end justify-between gap-2 sm:justify-end">
                <span className="num text-sm">{nok.format(lineTotal(l))}</span>
                {lines.length > 1 && (
                  <button type="button" className="btn-danger" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                    ×
                  </button>
                )}
              </div>
            </div>
          );
        })}
        <button type="button" className="btn-secondary" onClick={() => setLines((ls) => [...ls, emptyLine()])}>
          + Satır ekle
        </button>
      </div>

      <div className="card grid gap-3 sm:grid-cols-4">
        <label className="block">
          <span className="label">Alınan kargo (MVA dahil)</span>
          <input className="input" name="shippingChargedNok" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Ödenen kargo</span>
          <input className="input" name="shippingPaidNok" inputMode="decimal" />
        </label>
        <label className="block">
          <span className="label">Ödeme ücreti (SumUp/Vipps vb.)</span>
          <input className="input" name="paymentFeeNok" inputMode="decimal" />
        </label>
        <label className="block">
          <span className="label">Not</span>
          <input className="input" name="notes" />
        </label>
        <div className="flex items-center justify-between sm:col-span-4">
          <span className="text-lg font-semibold">Toplam: {nok.format(total)}</span>
          <button className="btn">Satışı kaydet</button>
        </div>
      </div>
    </form>
  );
}
