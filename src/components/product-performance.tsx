"use client";

import { useState } from "react";

export interface ProductRow {
  id: string;
  name: string;
  units: number;
  revenue: number;
  profit: number;
}

const SORTS = [
  { key: "profit", label: "Profit" },
  { key: "units", label: "Sold" },
  { key: "margin", label: "Margin" },
] as const;
type SortKey = (typeof SORTS)[number]["key"];

const kr = (n: number) => new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 }).format(n);
const margin = (p: ProductRow) => (p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0);

/** Compact product ranking: switch between profit, units sold and margin. */
export function ProductPerformance({ rows }: { rows: ProductRow[] }) {
  const [sort, setSort] = useState<SortKey>("profit");
  if (rows.length === 0) return <div className="mt-3 text-sm text-neutral-500">No sales in this period yet.</div>;

  const value = (p: ProductRow) => (sort === "units" ? p.units : sort === "margin" ? margin(p) : p.profit);
  const sorted = [...rows].sort((a, b) => value(b) - value(a));
  const top = sorted.slice(0, 5);
  const max = Math.max(1, ...top.map((p) => Math.abs(value(p))));
  const worst = [...rows].sort((a, b) => a.profit - b.profit)[0];
  const totalUnits = rows.reduce((s, p) => s + p.units, 0);

  return (
    <div className="mt-2">
      <div className="mb-2 flex gap-1">
        {SORTS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setSort(s.key)}
            className={`rounded-full px-2.5 py-0.5 text-xs ${sort === s.key ? "bg-neutral-900 text-neutral-50" : "bg-neutral-100 text-neutral-600 hover:text-neutral-900"}`}
          >
            {s.label}
          </button>
        ))}
        <span className="ml-auto self-center text-xs text-neutral-500">{totalUnits} sold</span>
      </div>
      <div className="space-y-2">
        {top.map((p, i) => (
          <div key={p.id} className="text-sm">
            <div className="flex items-baseline gap-2">
              <span className="w-3 text-xs text-neutral-400">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-xs text-neutral-500">{p.units} pcs</span>
              <b className={`w-20 text-right ${sort === "margin" ? "" : p.profit < 0 ? "text-red-700" : "text-profit"}`}>
                {sort === "margin" ? `${margin(p).toFixed(0)} %` : sort === "units" ? `${kr(p.revenue)} kr` : `${kr(p.profit)} kr`}
              </b>
            </div>
            <div className="ml-5 mt-1 h-1 overflow-hidden rounded-full bg-neutral-100">
              <i className="block h-full rounded-full bg-[var(--online)]" style={{ width: `${(Math.abs(value(p)) / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
      {rows.length > 1 && (
        <div className="mt-3 flex items-baseline justify-between gap-2 border-t border-neutral-100 pt-2 text-xs text-neutral-500">
          <span className="truncate">
            Least profitable: <span className="text-neutral-800">{worst.name}</span>
          </span>
          <span className="whitespace-nowrap">
            {kr(worst.profit)} kr · {margin(worst).toFixed(0)} %
          </span>
        </div>
      )}
      <p className="mt-1 text-[11px] text-neutral-400">Product profit, excl. VAT, before shipping and fees.</p>
    </div>
  );
}
