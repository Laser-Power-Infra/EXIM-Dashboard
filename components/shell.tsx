import Link from "next/link";
import { headers } from "next/headers";
import { CanEditProvider } from "./can-edit";
import {
  ALL_COMPANIES,
  getCompanies,
  getCurrentCompany,
  getSessionEmail,
  getTabCounts,
} from "@/lib/queries";
import { TAB_GROUPS, TABS, tabLabel } from "@/lib/tabs";
import { CompanySwitch } from "./company-switch";
import { NavLinks, type NavSection } from "./nav-links";

/** Pages built on top of the sheet data. */
const FEATURE_PAGES = [
  { href: "/alerts", key: "alerts", label: "Alerts and linking" },
  { href: "/claims", key: "claims", label: "Claims pending" },
  { href: "/expenses", key: "expenses", label: "Clearing expenses" },
  { href: "/erp", key: "erp", label: "ERP, payments, LC and BG" },
  { href: "/fetch", key: "fetch", label: "DGFT and ICEGATE fetch" },
  { href: "/reports", key: "reports", label: "Power BI reports" },
];

const TONES = ["bg-violet-500", "bg-amber-500", "bg-emerald-500", "bg-rose-500", "bg-cyan-500", "bg-slate-400"];

/**
 * Header with the company switch, the side menu, then the page. Rendered once by the root
 * layout for every page, so the header and menu stay in place while pages change. Signed out,
 * the header offers Sign in and Sign up and the pages are view only.
 */
export async function AppChrome({ children }: { children: React.ReactNode }) {
  // Sign in and sign up are shown bare. proxy.ts passes the path on as x-exim-path.
  const path = (await headers()).get("x-exim-path");
  if (path === "/login" || path === "/signup") return <>{children}</>;

  // Signed out, the dashboard is still shown, view only.
  const email = await getSessionEmail();

  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const counts = await getTabCounts(company);
  const current = companies.find((c) => c.code === company);

  const sections: NavSection[] = [
    { title: "Dashboards", tone: "bg-blue-600", items: [{ href: "/", key: "overview", label: "Overview" }, ...FEATURE_PAGES] },
    ...TAB_GROUPS.map((group, n) => ({
      title: group,
      tone: TONES[n % TONES.length],
      items: TABS.filter((t) => t.group === group).map((t) => ({
        href: `/t/${t.key}`,
        key: t.key,
        label: tabLabel(t),
        count: counts.get(t.key) ?? 0,
      })),
    })),
    { title: "Settings", tone: "bg-slate-400", items: [{ href: "/settings", key: "settings", label: "Companies and IEC" }] },
  ];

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
        {email ? (
          <form action="/api/logout" method="post" className="ml-auto flex items-center gap-3">
            <span className="text-xs text-slate-500">{email}</span>
            <button type="submit" className="text-sm text-slate-700 hover:underline">
              Sign out
            </button>
          </form>
        ) : (
          <div className="ml-auto flex items-center gap-2">
            <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">View only</span>
            <Link
              href="/login"
              className="h-8 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium leading-8 hover:bg-slate-50"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="h-8 rounded-md bg-blue-700 px-3 text-sm font-medium leading-8 text-white hover:bg-blue-800"
            >
              Sign up
            </Link>
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        <NavLinks sections={sections} />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-4">
          <CanEditProvider value={!!email}>{children}</CanEditProvider>
        </main>
      </div>
    </div>
  );
}

/**
 * Kept so pages can go on wrapping themselves in <Shell>. The header and menu now come from
 * the root layout (AppChrome); the menu works out the open page from the address, so
 * `active` is no longer used.
 */
export function Shell({ children }: { active: string; children: React.ReactNode }) {
  return <>{children}</>;
}
