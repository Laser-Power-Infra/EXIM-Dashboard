import Link from "next/link";
import { headers } from "next/headers";
import { DataTable, type TableColumn } from "@/components/data-table";
import { EditOnly } from "@/components/can-edit";
import { Shell } from "@/components/shell";
import { PostButton, SampleTick } from "@/components/v2/feeds/actions";
import { listSamples, runAcceptance, SAMPLE_MODULES, selfOrigin, type CheckResult } from "@/lib/v2/acceptance";
import { formatIst } from "@/lib/format";
import { can, currentUser } from "@/lib/v2/roles";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const VIEWS = [
  { key: "checks", label: "The 11 checks" },
  { key: "licences", label: "Totals per licence" },
  { key: "years", label: "Totals per year" },
  { key: "samples", label: "Random records for the checker" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const pill = (on: boolean) =>
  `rounded-md px-2.5 py-1 text-sm ${on ? "bg-blue-700 font-medium text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`;

const fmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

function Badge({ pass }: { pass: boolean | null }) {
  if (pass === true) return <span className="rounded bg-green-100 px-2 py-0.5 text-sm font-medium text-green-800">Pass</span>;
  if (pass === false) return <span className="rounded bg-red-100 px-2 py-0.5 text-sm font-medium text-red-800">Fail</span>;
  return <span className="rounded bg-amber-100 px-2 py-0.5 text-sm font-medium text-amber-800">Confirm by hand</span>;
}

function SmallTable({ rows }: { rows: Record<string, unknown>[] }) {
  if (!rows.length) return null;
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : v === null || v === undefined ? "—" : typeof v === "number" ? fmt(v) : String(v));
  return (
    <div className="mt-2 max-h-80 overflow-auto rounded border border-slate-200">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
          <tr>{cols.map((c) => <th key={c} className="px-2 py-1">{c.replace(/([A-Z])/g, " $1").toLowerCase()}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={`border-t border-slate-100 ${r.ok === false ? "bg-red-50" : ""}`}>
              {cols.map((c) => <td key={c} className="px-2 py-1">{cell(r[c])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Check({ c }: { c: CheckResult }) {
  return (
    <details className="rounded-md border border-slate-200 bg-white p-3" open={c.pass === false && !!c.rows?.length && c.rows.length <= 30}>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2">
        <span className="w-6 text-right font-semibold text-slate-500">{c.no}</span>
        <Badge pass={c.pass} />
        <span className="font-medium">{c.title}</span>
      </summary>
      <p className="mt-2 text-sm text-slate-700">{c.summary}</p>
      {c.manual && <p className="text-sm text-amber-800">By hand: {c.manual}</p>}
      {c.rows && <SmallTable rows={c.rows} />}
    </details>
  );
}

export default async function AcceptancePage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const params = await searchParams;
  const view: View = VIEWS.some((v) => v.key === params.view) ? (params.view as View) : "checks";
  const h = await headers();
  const host = h.get("host");
  const origin = selfOrigin(host ? `http://${host}` : null);
  const user = await currentUser();
  const report = view === "samples" ? null : await runAcceptance({ origin });

  return (
    <Shell active="acceptance">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Go-live checks</h1>
        <p className="max-w-4xl text-sm text-slate-500">
          The acceptance checks of Section 8, worked out live from the app and the synced sheet. The sheet stays live
          until every check passes; then it is set to view-only and the app becomes the only entry point.
          {report && ` ${report.passed} of ${report.total} pass (as of ${formatIst(new Date(report.generatedAt))}).`} The
          same data is at GET /api/v2/acceptance; tools/compare-sheet-app.mjs prints every mismatch.
        </p>
      </div>
      <nav aria-label="Check views" className="flex shrink-0 flex-wrap gap-1.5">
        {VIEWS.map((v) => (
          <Link key={v.key} href={v.key === "checks" ? "/acceptance" : `/acceptance?view=${v.key}`} aria-current={view === v.key ? "page" : undefined} className={pill(view === v.key)}>
            {v.label}
          </Link>
        ))}
      </nav>

      {view === "checks" && report && (
        <div className="min-h-0 flex-1 space-y-2 overflow-auto">
          {report.checks.map((c) => <Check key={c.no} c={c} />)}
        </div>
      )}

      {view === "licences" && report && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <p className="text-sm text-slate-500">
            Sheet: EXPORT DETAILS (FOB INR), IMPORT DETAILS (VALUE CIF INR), INV LETTER (QTY). App: export obligation lines,
            import entitlement lines, invalidation letter lines (quantity as on the letter).
          </p>
          <DataTable
            columns={(["Licence", "Export FOB sheet", "Export FOB app", "Import CIF sheet", "Import CIF app", "Inv qty sheet", "Inv qty app", "Match"] as const).map((n) => ({ name: n, keyKind: n === "Licence" ? "licence" : undefined, status: n === "Match" }) as TableColumn)}
            rows={report.licenceTotals.map((l) => [l.licence, String(l.exportFobSheet), String(l.exportFobApp), String(l.importCifSheet), String(l.importCifApp), String(l.invQtySheet), String(l.invQtyApp), l.ok ? "Yes" : "No"])}
            exportName="acceptance-licence-totals"
            noun="licences"
          />
        </div>
      )}

      {view === "years" && report && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <p className="text-sm text-slate-500">
            Financial years (April–March). Sheet: MASTER-ICEGATE-BOE (BE count, duty), SHIPPING BILL + MASTER-ICEGATE-SB
            (SB count, FOB, drawback), RODTEP VS SHIPPING BILL, E-BRC (realised, foreign currency). One value per document.
          </p>
          <DataTable
            columns={[{ name: "Year", status: true }, { name: "Figure", status: true }, { name: "Sheet" }, { name: "App" }, { name: "Difference" }, { name: "Match", status: true }]}
            rows={report.yearTotals.map((y) => [y.year, y.metric, String(y.sheet), String(y.app), String(Math.round((y.app - y.sheet) * 100) / 100), y.ok ? "Yes" : "No"])}
            exportName="acceptance-year-totals"
            noun="totals"
          />
        </div>
      )}

      {view === "samples" && <Samples canCheck={can(user, "check")} />}
    </Shell>
  );
}

async function Samples({ canCheck }: { canCheck: boolean }) {
  const samples = await listSamples();
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto">
      <p className="max-w-4xl text-sm text-slate-500">
        Check 6: for each module, 10 records picked at random. The checker opens each one, compares it with the source
        document (licence copy, BE/SB PDF, e-BRC, letter) and ticks it. The check passes when every sample matches.
      </p>
      {SAMPLE_MODULES.map((m) => {
        const mine = samples.filter((s) => s.module === m.key);
        return (
          <section key={m.key} className="rounded-md border border-slate-200 bg-white p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">
                {m.title}{" "}
                <span className="text-sm font-normal text-slate-500">
                  {mine.length} picked, {mine.filter((s) => s.result === "match").length} match, {mine.filter((s) => s.result === "mismatch").length} differ
                </span>
              </h2>
              <EditOnly quiet>
                {canCheck && mine.length < 10 && <PostButton url="/api/v2/acceptance/samples" body={{ module: m.key }} label={mine.length ? "Pick more to make 10" : "Pick 10 at random"} busyLabel="Picking…" />}
              </EditOnly>
            </div>
            {mine.length > 0 && (
              <ul className="divide-y divide-slate-100 text-sm">
                {mine.map((s) => (
                  <li key={`${s.entity_table}:${s.entity_id}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                    <span>
                      <Link href={s.href} className="font-medium text-blue-700 hover:underline">
                        {s.label}
                      </Link>{" "}
                      <span className="text-slate-500">{s.company}</span>
                      {s.checked_by && <span className="ml-2 text-xs text-slate-500">ticked by {s.checked_by}{s.checked_at ? ` on ${formatIst(s.checked_at)}` : ""}</span>}
                    </span>
                    {canCheck ? (
                      <EditOnly quiet>
                        <SampleTick table={s.entity_table} id={s.entity_id} result={s.result} note={s.note} />
                      </EditOnly>
                    ) : (
                      <span className={s.result === "match" ? "text-green-700" : s.result === "mismatch" ? "text-red-700" : "text-slate-500"}>{s.result ?? "not ticked"}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
