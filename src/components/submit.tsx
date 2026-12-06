"use client";

import { useEffect, useState, type ButtonHTMLAttributes } from "react";
import { useFormStatus } from "react-dom";

/**
 * Form butonu: işlem sürerken devre dışı kalır ve dönen bir gösterge çıkar,
 * böylece tıklamanın alındığı görülür.
 */
export function Submit({ children, disabled, formAction, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { pending, action } = useFormStatus();
  // With several buttons in a form, only the pressed one shows the spinner
  const mine = pending && (!formAction || typeof formAction !== "function" || action === formAction);
  return (
    <button {...rest} formAction={formAction} disabled={disabled || pending} aria-busy={mine || undefined}>
      {mine && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

/** Sayfanın neresinde olursan ol görünen sonuç mesajı; birkaç saniye sonra kaybolur. */
export function Flash({ message, tone = "info" }: { message?: string; tone?: "info" | "warn" }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setOpen(false), 8000);
    return () => clearTimeout(id);
  }, [message]);
  if (!message || !open) return null;
  const error = /^(hata|error)/i.test(message);
  return (
    <div
      role="status"
      className={`fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-3 rounded-lg border p-3 text-sm shadow-lg ${
        error ? "border-red-200 bg-red-50 text-red-800" : tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-green-200 bg-green-50 text-green-900"
      }`}
    >
      <span className="flex-1">{message}</span>
      <button type="button" onClick={() => setOpen(false)} className="text-current opacity-60 hover:opacity-100" aria-label="Close">
        ✕
      </button>
    </div>
  );
}
