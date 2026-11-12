import Link from "next/link";
import {
  ALL_COMPANIES,
  getCompanies,
  getCurrentCompany,
  getSessionEmail,
  getTabCounts,
} from "@/lib/queries";
import { TAB_GROUPS, TABS, tabLabel } from "@/lib/tabs";
import { CompanySwitch } from "./company-switch";

/** Pages built on top of the sheet data. `key` is what the page passes as `active`. */
const FEATURE_PAGES = [
  { href: "/alerts", key: "alerts", label: "Alerts and linking" },
  { href: "/claims", key: "claims", label: "Claims pending" },
  { href: "/expenses", key: "expenses", label: "Clearing expenses" },
  { href: "/erp", key: "erp", label: "ERP, payments, LC and BG" },
  { href: "/fetch", key: "fetch", label: "DGFT and ICEGATE fetch" },
  { href: "/reports", key: "reports", label: "Power BI reports" },
];

/** Header with the company switch, the tab menu, then the page. */
export async function Shell({
  active,
  children,
}: {
  /** Tab key, or "overview" / "settings". */
  active: string;
  children: React.ReactNode;
}) {
  const companies = await getCompanies();
  const [company, email] = await Promise.all([getCurrentCompany(companies), getSessionEmail()]);
  const counts = await getTabCounts(company);
  const current = companies.find((c) => c.code === company);

  const item = (href: string, key: string, label: string, count?: number) => (
    <Link
      key={key}
      href={href}
      aria-current={active === key ? "page" : undefined}
      className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm ${
        active === key
          ? "bg-blue-50 font-semibold text-blue-800"
          : "text-slate-700 hover:bg-slate-100"
      }`}
    >
      <span className="truncate">{label}</span>
      {count !== undefined && (
        <span className="shrink-0 text-xs tabular-nums text-slate-400">
          {count.toLocaleString("en-IN")}
        </span>
      )}
    </Link>
  );

  return (
    <div className="flex h-screen flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 bg-white px-4 py-2">
        <Link href="/" className="text-base font-semibold tracking-tight">
          EXIM Dashboard
        </Link>
        <CompanySwitch
          value={company}
          options={[
            { code: ALL_COMPANIES, label: "All companies" },
            ...companies.map((c) => ({ code: c.code, label: c.code })),
          ]}
        />
        <span className="text-xs text-slate-500">
          {current
            ? `${current.name} · IEC ${current.iec || "not set"}`
            : "Laser, GMD and Dailmer together"}
        </span>
        <form action="/api/logout" method="post" className="ml-auto flex items-center gap-3">
          <span className="text-xs text-slate-500">{email}</span>
          <button type="submit" className="text-sm text-slate-700 hover:underline">
            Sign out
          </button>
        </form>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Sections"
          className="w-64 shrink-0 overflow-y-auto border-r border-slate-200 bg-white p-2"
        >
          {item("/", "overview", "Overview")}
          {FEATURE_PAGES.map((p) => item(p.href, p.key, p.label))}
          {TAB_GROUPS.map((group) => (
            <div key={group} className="mt-3">
              <div className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
                {group}
              </div>
              {TABS.filter((t) => t.group === group).map((t) =>
                item(`/t/${t.key}`, t.key, tabLabel(t), counts.get(t.key) ?? 0),
              )}
            </div>
          ))}
          <div className="mt-3 border-t border-slate-100 pt-2">
            {item("/settings", "settings", "Companies and IEC")}
          </div>
        </nav>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-4">{children}</main>
      </div>
    </div>
  );
}
