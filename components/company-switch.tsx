"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Mirrors lib/auth.ts COMPANY_COOKIE; that module is server-only (node:crypto). */
const COMPANY_COOKIE = "exim_company";

export function CompanySwitch({
  value,
  options,
}: {
  value: string;
  options: { code: string; label: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const pick = (code: string) => {
    document.cookie = `${COMPANY_COOKIE}=${encodeURIComponent(code)}; path=/; max-age=31536000; samesite=lax`;
    startTransition(() => router.refresh());
  };

  return (
    <div
      role="group"
      aria-label="Company"
      className={`flex rounded-lg border border-slate-300 bg-slate-100 p-0.5 ${pending ? "opacity-60" : ""}`}
    >
      {options.map((o) => (
        <button
          key={o.code}
          type="button"
          aria-pressed={o.code === value}
          onClick={() => pick(o.code)}
          className={`rounded-md px-3 py-1 text-sm ${
            o.code === value
              ? "bg-white font-semibold text-slate-900 shadow-sm"
              : "text-slate-600 hover:text-slate-900"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
