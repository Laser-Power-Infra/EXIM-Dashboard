"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface NavItem {
  href: string;
  key: string;
  label: string;
  count?: number;
}

export interface NavSection {
  title: string;
  /** Tailwind background class of the section's colour square. */
  tone: string;
  items: NavItem[];
}

/** Which menu entry a page address belongs to. */
function activeKey(pathname: string): string {
  if (pathname === "/") return "overview";
  const [first, second] = pathname.split("/").filter(Boolean);
  if (first === "t") return decodeURIComponent(second ?? "");
  if (first === "m" || first === "masters" || first === "admin") return `${first === "m" ? "m" : first}:${second ?? ""}`;
  return first === "link" ? "" : (first ?? "");
}

/**
 * The side menu. It lives in the root layout, so it stays mounted while pages change:
 * its scroll position is kept and only the highlight moves.
 */
export function NavLinks({ sections }: { sections: NavSection[] }) {
  const active = activeKey(usePathname());

  return (
    <nav aria-label="Sections" className="w-64 shrink-0 overflow-y-auto border-r border-slate-200 bg-white px-3 py-4">
      {sections.map((section) => (
        <section key={section.title} className="mt-4 first:mt-0">
          <h2 className="flex items-center gap-2 px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span aria-hidden className={`size-2 rounded-sm ${section.tone}`} />
            {section.title}
          </h2>
          {/* The pages of a section hang under its heading on one line. */}
          <div className="ml-2 space-y-px border-l border-slate-200 pl-1.5">
            {section.items.map((item) => {
              const on = active === item.key;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  title={item.label}
                  aria-current={on ? "page" : undefined}
                  className={`relative flex items-center justify-between gap-2 rounded-md py-1.5 pl-3 pr-2 text-[13px] leading-snug transition-colors ${
                    on ? "bg-blue-50 font-medium text-blue-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  {on && <span aria-hidden className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-blue-600" />}
                  <span className="min-w-0 break-words">{item.label}</span>
                  {item.count !== undefined && (
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-px text-[11px] tabular-nums ${
                        on ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {item.count.toLocaleString("en-IN")}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </nav>
  );
}
