import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { EditOnly } from "@/components/can-edit";
import { Shell } from "@/components/shell";
import { ErpLinkForm, PostButton } from "@/components/v2/feeds/actions";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { can, currentUser } from "@/lib/v2/roles";
import { ERP_TABS } from "@/lib/v2/feeds/erp-tabs";
import { listReviews, REVIEW_TABLES } from "@/lib/v2/feeds/review";
import { getFeedStatus, recentRuns, type FeedRunRow } from "@/lib/v2/feeds/status";

export const dynamic = "force-dynamic";

const VIEWS = [
  { key: "status", label: "Status" },
  { key: "review", label: "Review list" },
  { key: "decided", label: "Decided" },
  { key: "runs", label: "Run log" },
  { key: "erp", label: "ERP sheet links" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const pill = (on: boolean) =>
  `rounded-md px-2.5 py-1 text-sm ${on ? "bg-blue-700 font-medium text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`;

const when = (d: Date | string | null | undefined) => (d ? formatIst(new Date(d)) : "—");

/** "inserted 3, updated 1, review 2" from a run's counts, whatever its shape. */
function countText(counts: Record<string, unknown>): string {
  const total: Record<string, number> = {};
  const walk = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (typeof v === "number" && ["inserted", "updated", "review", "rows", "skipped", "errors"].includes(k)) total[k] = (total[k] ?? 0) + v;
      else if (typeof v === "object") walk(v);
    }
  };
  walk(counts);
  const parts = Object.entries(total).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v.toLocaleString("en-IN")}`);
  return parts.join(", ") || "nothing new";
}

export default async function FeedsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const params = await searchParams;
  const view: View = VIEWS.some((v) => v.key === params.view) ? (params.view as View) : "status";
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const user = await currentUser();
  const isAdmin = user.roles.includes("admin");
  const status = await getFeedStatus();

  return (
    <Shell active="feeds">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Feeds and review list</h1>
        <p className="max-w-4xl text-sm text-slate-500">
          ERP (twice a day), DGFT and ICEGATE (daily, per IEC) and the Smartsheet LC &amp; BG list (daily) are read
          into the app. Every run is logged with its counts. A fetched value never overwrites a checked value: the
          difference waits in the review list until a checker accepts or rejects it. ERP values are not edited here;
          corrections go back to ERP through Vikas.
        </p>
      </div>

      {status.alerts.filter((a) => a.type === "login-needed").map((a) => (
        <p key={`${a.feed}:${a.company}`} role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <strong>Login needed.</strong> {a.message}
        </p>
      ))}

      <nav aria-label="Feed views" className="flex shrink-0 flex-wrap gap-1.5">
        {VIEWS.map((v) => (
          <Link key={v.key} href={v.key === "status" ? "/feeds" : `/feeds?view=${v.key}`} aria-current={view === v.key ? "page" : undefined} className={pill(view === v.key)}>
            {v.label}
            {v.key === "review" && status.openReviews > 0 ? ` (${status.openReviews})` : ""}
          </Link>
        ))}
      </nav>

      {view === "status" && <StatusView status={status} isAdmin={isAdmin} company={company} />}
      {view === "review" && <ReviewView company={company} open />}
      {view === "decided" && <ReviewView company={company} open={false} />}
      {view === "runs" && <RunsView />}
      {view === "erp" && <ErpLinksView isAdmin={isAdmin} />}
      {!can(user, "check") && view === "review" && (
        <p className="text-sm text-slate-500">Accepting or rejecting needs the Checker or Approver role.</p>
      )}
    </Shell>
  );
}

function StatusView({ status, isAdmin, company }: { status: Awaited<ReturnType<typeof getFeedStatus>>; isAdmin: boolean; company: string }) {
  const feeds = status.feeds.filter((f) => company === ALL_COMPANIES || f.company === null || f.company === company);
  const iecs = status.iecs.filter((i) => company === ALL_COMPANIES || i.company === company);
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-auto">
      <section>
        <h2 className="mb-2 font-medium">Last run per feed</h2>
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2">Feed</th>
                <th className="px-3 py-2">Company</th>
                <th className="px-3 py-2">Last run</th>
                <th className="px-3 py-2">Result</th>
                <th className="px-3 py-2">Counts</th>
                <th className="px-3 py-2">Last good run</th>
                <th className="px-3 py-2">Next run (schedule)</th>
              </tr>
            </thead>
            <tbody>
              {feeds.map((f) => (
                <tr key={`${f.feed}:${f.company}`} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 font-medium">{f.label}</td>
                  <td className="px-3 py-2">{f.company ?? "All"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{when(f.lastRun?.finished_at ?? f.lastRun?.started_at)}</td>
                  <td className="px-3 py-2">
                    {f.note ? (
                      <span className="text-amber-800">{f.note}</span>
                    ) : !f.lastRun ? (
                      <span className="text-slate-500">Never run</span>
                    ) : f.lastRun.ok ? (
                      <span className="text-green-700">OK</span>
                    ) : f.lastRun.ok === false ? (
                      <span className="text-red-700">Failed: {f.lastRun.error}</span>
                    ) : (
                      <span className="text-slate-500">Running…</span>
                    )}
                    {f.stale && <span className="ml-1 text-red-700">(overdue)</span>}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{f.lastRun ? countText(f.lastRun.counts) : "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{when(f.lastOk)}</td>
                  <td className="px-3 py-2">
                    <div className="whitespace-nowrap">{when(f.nextRun)}</div>
                    <div className="text-xs text-slate-500">{f.schedule}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 font-medium">Portal login per IEC</h2>
        <p className="mb-2 max-w-4xl text-sm text-slate-500">
          When a portal asks for password and OTP, the nominated person of that IEC (M1 Company and IEC) logs in once in
          the office browser; the fetch then runs on that session. No password or OTP is stored anywhere.
        </p>
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="px-3 py-2">Company</th>
                <th className="px-3 py-2">IEC</th>
                <th className="px-3 py-2">Portal</th>
                <th className="px-3 py-2">Session</th>
                <th className="px-3 py-2">Who is alerted</th>
              </tr>
            </thead>
            <tbody>
              {iecs.map((i) => (
                <tr key={`${i.company}:${i.portal}`} className="border-t border-slate-100">
                  <td className="px-3 py-2">{i.company}</td>
                  <td className="px-3 py-2">{i.iec || <span className="text-red-700">not entered</span>}</td>
                  <td className="px-3 py-2">{i.portal.toUpperCase()}</td>
                  <td className="px-3 py-2">
                    {i.needsLogin ? <span className="font-medium text-amber-800">Login needed since {when(i.since)}</span> : i.state === "ok" ? <span className="text-green-700">Working</span> : <span className="text-slate-500">Not known yet</span>}
                  </td>
                  <td className="px-3 py-2">
                    {i.alertPerson || i.alertEmail ? `${i.alertPerson}${i.alertEmail ? ` (${i.alertEmail})` : ""}` : <span className="text-red-700">Nobody nominated: set it in M1 Company and IEC</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 font-medium">Run now</h2>
        <p className="mb-2 text-sm text-slate-500">
          The scheduler calls these with the API key (see GET /api/v2/feeds/status for what to alert). An admin can also run them here.
        </p>
        <EditOnly>
          {isAdmin ? (
            <div className="flex flex-wrap gap-3">
              <PostButton url="/api/v2/feeds/erp/run" label="Run ERP feed" busyLabel="Reading ERP…" tone="primary" />
              <PostButton url="/api/v2/feeds/portal/run" label="Run DGFT + ICEGATE mapping" busyLabel="Mapping…" tone="primary" />
              <PostButton url="/api/v2/feeds/smartsheet/run" label="Run Smartsheet LC & BG" busyLabel="Reading Smartsheet…" tone="primary" />
            </div>
          ) : (
            <p className="text-sm text-slate-500">Only an admin can start a run by hand.</p>
          )}
        </EditOnly>
      </section>
    </div>
  );
}

async function ReviewView({ company, open }: { company: string; open: boolean }) {
  const rows = await listReviews({ open, company: company === ALL_COMPANIES ? undefined : company });
  const columns: TableColumn[] = [
    { name: "Found" },
    { name: "Feed", status: true },
    { name: "Company", status: true },
    { name: "Record", status: true },
    { name: "Key", hrefColumn: 9 },
    { name: "Field", status: true },
    { name: "App value" },
    { name: "Fetched value" },
    { name: open ? "Decide" : "Decision", hrefColumn: open ? 10 : undefined, status: !open },
    { name: "record href", hidden: true },
    { name: "decide href", hidden: true },
  ];
  if (!open) columns.push({ name: "By" }, { name: "On" });
  const data = rows.map((r) => {
    const t = REVIEW_TABLES[r.entity_table];
    const base = [
      formatIst(r.found_at),
      r.feed.toUpperCase(),
      r.company_code ?? "",
      t?.label ?? r.entity_table,
      r.key_value,
      r.field,
      r.app_value ?? "(blank)",
      r.fetched_value ?? "(blank)",
      open ? "Accept / Reject" : (r.decision ?? ""),
      t && r.entity_id ? t.href(r.entity_id) : "",
      `/feeds/review/${r.id}`,
    ];
    return open ? base : [...base, r.decided_by ?? "", r.decided_at ? formatIst(r.decided_at) : ""];
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <p className="text-sm text-slate-500">
        {open
          ? "Values a feed found that differ from a checked record (or from a master edited in the app). Open a row to accept the fetched value (written with your name in the audit log) or reject it (the app value stays and the same value is not raised again)."
          : "Review rows already decided, newest first."}
      </p>
      <DataTable columns={columns} rows={data} exportName={open ? "feed-review-open" : "feed-review-decided"} noun="differences" />
    </div>
  );
}

async function RunsView() {
  const runs: FeedRunRow[] = await recentRuns(500);
  const columns: TableColumn[] = [{ name: "Run" }, { name: "Feed", status: true }, { name: "Company", status: true }, { name: "Started" }, { name: "Finished" }, { name: "Result", status: true }, { name: "Counts" }, { name: "Error" }];
  const data = runs.map((r) => [
    String(r.id),
    r.feed.toUpperCase(),
    r.company_code ?? "All",
    formatIst(r.started_at),
    r.finished_at ? formatIst(r.finished_at) : "",
    r.ok === null ? "Running / stopped" : r.ok ? "OK" : "Failed",
    countText(r.counts),
    r.error ?? "",
  ]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DataTable columns={columns} rows={data} exportName="feed-runs" noun="runs" />
    </div>
  );
}

async function ErpLinksView({ isAdmin }: { isAdmin: boolean }) {
  const pool = await db();
  const { rows } = await pool.query<{ feed: string; source_url: string | null; last_sync: Date | null; ok: boolean; error: string | null; warning: string | null; row_count: number }>(
    "SELECT feed, source_url, last_sync, ok, error, warning, row_count FROM erp_feed_sources",
  );
  const workbook = !!process.env.ERP_FEED_SHEET_URL;
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto">
      <p className="max-w-4xl text-sm text-slate-500">
        The 10 tabs of Vikas&apos;s automated sheet (Section 9). Each tab is read from its own link below; a tab without a
        link is read by name from the whole sheet when the server has ERP_FEED_SHEET_URL
        {workbook ? " (set)" : " (not set)"}. The column names each tab must carry are in docs/erp-feed-v2.md. A tab that
        cannot be read keeps its last good rows.
      </p>
      {ERP_TABS.map((t) => {
        const s = rows.find((r) => r.feed === t.def.key);
        return (
          <div key={t.def.key} className="rounded-md border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-medium">
                {t.no}. {t.sheetTab} <span className="text-sm font-normal text-slate-500">→ {t.usedFor}</span>
              </h3>
              <span className="text-sm">
                {s?.last_sync ? (
                  <>
                    {s.row_count.toLocaleString("en-IN")} rows, read {formatIst(s.last_sync)}{" "}
                    {s.ok ? <span className="text-green-700">OK</span> : <span className="text-red-700">last read failed</span>}
                  </>
                ) : (
                  <span className="text-slate-500">Never read</span>
                )}
              </span>
            </div>
            {s?.error && <p className="text-sm text-red-700">{s.error}</p>}
            {s?.warning && <p className="text-sm text-amber-800">{s.warning}</p>}
            <p className="mb-2 text-xs text-slate-500">Columns: {t.def.columns.map((c) => `${c.name}${c.required ? "*" : ""}`).join(", ")}</p>
            <EditOnly quiet>{isAdmin ? <ErpLinkForm tab={t.def.key} label={t.sheetTab} url={s?.source_url ?? null} /> : null}</EditOnly>
          </div>
        );
      })}
    </div>
  );
}
