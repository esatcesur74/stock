import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({ title, actions, back, sub }: { title: ReactNode; actions?: ReactNode; back?: string; sub?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="flex items-center gap-3">
        {back && (
          <Link href={back} className="icon-btn" aria-label="Back">
            ←
          </Link>
        )}
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {sub && <div className="mt-0.5 text-sm text-neutral-500">{sub}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Sub-navigation for pages that belong together (Sales · Vipps · Shipping …). */
export function Tabs({ items, active }: { items: { href: string; label: string }[]; active: string }) {
  return (
    <div className="mb-4 inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-neutral-100 bg-white p-1">
      {items.map((i) => (
        <Link key={i.href} href={i.href} className={`tab ${i.href === active ? "tab-on" : ""}`}>
          {i.label}
        </Link>
      ))}
    </div>
  );
}

export const SALES_TABS = [
  { href: "/sales", label: "Sales" },
  { href: "/sales/vipps", label: "Vipps payments" },
  { href: "/shipping", label: "Shipping costs" },
];
export const PRODUCT_TABS = [
  { href: "/products", label: "Products" },
  { href: "/drops", label: "Drops" },
];
export const STOCK_TABS = [
  { href: "/stock", label: "Stock" },
  { href: "/stock/movements", label: "Movements" },
];

export function Field({
  label,
  name,
  defaultValue,
  type = "text",
  required,
  step,
  placeholder,
  hint,
  className,
}: {
  label: string;
  name: string;
  defaultValue?: string | number | null;
  type?: string;
  required?: boolean;
  step?: string;
  placeholder?: string;
  hint?: string;
  className?: string;
}) {
  return (
    <label className={`block ${className ?? ""}`}>
      <span className="label">{label}</span>
      <input
        className="input"
        name={name}
        type={type}
        step={step ?? (type === "number" ? "any" : undefined)}
        defaultValue={defaultValue ?? undefined}
        required={required}
        placeholder={placeholder}
        inputMode={type === "number" ? "decimal" : undefined}
      />
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  );
}

export function Select({
  label,
  name,
  defaultValue,
  options,
  className,
}: {
  label: string;
  name: string;
  defaultValue?: string | null;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <label className={`block ${className ?? ""}`}>
      <span className="label">{label}</span>
      <select className="input" name={name} defaultValue={defaultValue ?? ""}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "pos" | "neg" }) {
  return (
    <div className="card">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className={`mt-2 text-2xl font-semibold tracking-tight num text-left ${tone === "neg" ? "text-red-700" : tone === "pos" ? "text-profit" : ""}`}>
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-neutral-500">{sub}</div>}
    </div>
  );
}

/** File download link (full page request to a route handler). */
export function DownloadLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="btn-secondary" download>
      {children}
    </a>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card py-8 text-center text-sm text-neutral-500">{children}</div>;
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="card overflow-x-auto p-0 sm:p-2">{children}</div>;
}
