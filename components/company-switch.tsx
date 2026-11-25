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
    <div role="group" aria-label="Company" className={`flex items-center gap-1 ${pending ? "opacity-60" : ""}`}>
      {options.map((o) => (
        <button
          key={o.code}
          type="button"
          aria-pressed={o.code === value}
          onClick={() => pick(o.code)}
          className={`cursor-pointer border-b-2 px-2 py-1 text-sm ${
            o.code === value
              ? "border-blue-700 font-semibold text-blue-700"
              : "border-transparent text-slate-600 hover:text-slate-900"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
