import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { FetchCollect } from "@/components/fetch-collect";
import { FetchUpload } from "@/components/fetch-upload";
import { Shell } from "@/components/shell";
import { EditFieldset, EditOnly } from "@/components/can-edit";
import { compareDataset, type DiffRow } from "@/lib/fetch/compare";
import { datasetByKey, FETCH_DATASETS, fieldLabel, PORTALS, type FetchDataset } from "@/lib/fetch/datasets";
import {
  getChanges,
  getDatasetStates,
  getItems,
  getRuns,
  getSessions,
  isStale,
  STALE_HOURS,
  type DatasetState,
  type SessionRow,
} from "@/lib/fetch/queries";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany, type Company } from "@/lib/queries";

export const dynamic = "force-dynamic";

const VIEWS = [
  { key: "status", label: "Status" },
  { key: "runs", label: "Run log" },
  { key: "items", label: "Fetched records" },
  { key: "changes", label: "Changes" },
  { key: "compare", label: "Compare with the sheet" },
  { key: "upload", label: "Upload a report" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const datasetLabel = (key: string) => datasetByKey(key)?.label ?? key;
const portalLabel = (key: string) => PORTALS.find((p) => p.key === key)?.label ?? key;
const linkTo = (kind: string | undefined, key: string) =>
  kind ? `/link/${kind}/${encodeURIComponent(key)}` : "";

const pill = (on: boolean) =>
  `rounded-md px-2.5 py-1 text-sm ${
    on ? "bg-blue-700 font-medium text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
  }`;

export default async function FetchPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; dataset?: string; saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const view: View = VIEWS.some((v) => v.key === params.view) ? (params.view as View) : "status";
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const shown = company === ALL_COMPANIES ? companies : companies.filter((c) => c.code === company);
  const [sessions, states] = await Promise.all([getSessions(), getDatasetStates()]);
  const loginNeeded = sessions.filter(
    (s) => s.state === "login-needed" && shown.some((c) => c.code === s.company_code),
  );

  return (
    <Shell active="fetch">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">DGFT and ICEGATE fetch</h1>
        <p className="text-sm text-slate-500">
          What the portals say, read once a day per IEC by the collector on the office PC, or
          uploaded from a downloaded report. Read-only: nothing is filed from here, and no portal
          password, OTP or DSC PIN is stored anywhere.
        </p>
      </div>

      {loginNeeded.map((s) => (
        <p
          key={`${s.portal}:${s.company_code}`}
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          <strong>
            Login needed: {portalLabel(s.portal)} for {s.company_code}.
          </strong>{" "}
          Ask {s.nominated_person || "the nominated person (not set yet, add one below)"}
          {s.nominated_contact ? ` (${s.nominated_contact})` : ""} to log in once in the office
          browser. The fetch has been waiting since {formatIst(s.state_since)}.
          {s.note ? ` Collector note: ${s.note}` : ""}
        </p>
      ))}

      <nav aria-label="Fetch views" className="flex shrink-0 flex-wrap gap-1.5">
        {VIEWS.map((v) => (
          <Link
            key={v.key}
            href={v.key === "status" ? "/fetch" : `/fetch?view=${v.key}`}
            aria-current={view === v.key ? "page" : undefined}
            className={pill(view === v.key)}
          >
            {v.label}
          </Link>
        ))}
      </nav>

      {view === "status" && (
        <div className="grid shrink-0 gap-3">
          {shown.map((c) => (
            <EditOnly key={c.code} quiet>
              <FetchCollect company={c.code} iec={c.iec} />
            </EditOnly>
          ))}
        </div>
      )}
      {view === "status" && (
        <StatusCards companies={shown} sessions={sessions} states={states} saved={params.saved} error={params.error} />
      )}
      {view === "runs" && <Runs company={company} />}
      {view === "items" && <Items company={company} picked={params.dataset} />}
      {view === "changes" && <Changes company={company} />}
      {view === "compare" && <Compare companies={shown} states={states} picked={params.dataset} />}
      {view === "upload" && (
        <div className="min-h-0 flex-1 overflow-auto">
          <p className="mb-3 max-w-3xl text-sm text-slate-600">
            When the collector cannot run, download the report from the portal by hand and upload it
            here as CSV. It is stored exactly like a collector fetch: new records are added, changed
            fields are logged under Changes, and the upload appears in the run log.
          </p>
          <EditOnly>
          <FetchUpload
            datasets={FETCH_DATASETS.map((d) => ({
              key: d.key,
              label: d.label,
              portal: portalLabel(d.portal),
              columns: d.fields.map((f) => f.label).join(", "),
            }))}
            companies={companies.map((c) => ({ code: c.code, name: c.name }))}
            defaultCompany={company === ALL_COMPANIES ? companies[0].code : company}
          />
          </EditOnly>
        </div>
      )}
    </Shell>
  );
}

function DatasetPicker({ view, picked, withAll }: { view: View; picked: string; withAll?: boolean }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      <span className="text-xs font-medium text-slate-500">Dataset</span>
      {withAll && (
        <Link href={`/fetch?view=${view}`} className={pill(picked === "")}>
          All
        </Link>
      )}
      {FETCH_DATASETS.map((d) => (
        <Link key={d.key} href={`/fetch?view=${view}&dataset=${d.key}`} className={pill(picked === d.key)}>
          {d.label.startsWith(portalLabel(d.portal)) ? d.label : `${portalLabel(d.portal)}: ${d.label}`}
        </Link>
      ))}
    </div>
  );
}

function StatusCards({
  companies,
  sessions,
  states,
  saved,
  error,
}: {
  companies: Company[];
  sessions: SessionRow[];
  states: DatasetState[];
  saved?: string;
  error?: string;
}) {
  const input =
    "h-8 rounded-md border border-slate-300 px-2 text-sm font-normal text-slate-900 outline-none focus:border-blue-500";
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="grid gap-3 xl:grid-cols-2">
        {companies.flatMap((c) =>
          PORTALS.map((p) => {
            const card = `${c.code}:${p.key}`;
            const session = sessions.find((s) => s.portal === p.key && s.company_code === c.code);
            const state = session?.state ?? "unknown";
            const datasets = FETCH_DATASETS.filter((d) => d.portal === p.key).map((d) => ({
              d,
              s: states.find((x) => x.dataset === d.key && x.company_code === c.code),
            }));
            const lastOk = datasets
              .map((x) => x.s?.last_ok ?? null)
              .filter((d): d is Date => d !== null)
              .sort((a, b) => b.getTime() - a.getTime())[0];
            const stale = datasets.filter((x) => isStale(x.s?.last_ok ?? null));
            return (
              <section key={card} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold">
                    {c.code} · {p.label}
                  </h2>
                  <span className="text-xs text-slate-500">IEC {c.iec || "not set (add it under Companies and IEC)"}</span>
                  <span
                    className={`ml-auto rounded-full px-2 py-0.5 text-xs font-medium ${
                      state === "ok"
                        ? "bg-green-100 text-green-800"
                        : state === "login-needed"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {state === "ok"
                      ? "Session working"
                      : state === "login-needed"
                        ? "Login needed"
                        : "Session not reported yet"}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  {lastOk
                    ? `Last successful fetch ${formatIst(lastOk)}.`
                    : "Nothing fetched yet for this company and portal."}
                  {session && state !== "unknown" ? ` Session state since ${formatIst(session.state_since)}.` : ""}
                </p>
                {state === "login-needed" && (
                  <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Login needed: ask {session?.nominated_person || "the nominated person (not set yet)"}
                    {session?.nominated_contact ? ` (${session.nominated_contact})` : ""} to log in to{" "}
                    {p.label} in the office browser.{session?.note ? ` ${session.note}` : ""}
                  </p>
                )}
                {stale.length > 0 && (
                  <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
                    Stale: {stale.map((x) => x.d.label).join(", ")} not fetched successfully for more
                    than {STALE_HOURS} hours. The daily fetch was missed.
                  </p>
                )}
                <ul className="mt-3 divide-y divide-slate-100 text-sm">
                  {datasets.map(({ d, s }) => (
                    <li key={d.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
                      <Link href={`/fetch?view=items&dataset=${d.key}`} className="font-medium text-blue-700 hover:underline">
                        {d.label}
                      </Link>
                      <span className="tabular-nums text-slate-500">
                        {(s?.items ?? 0).toLocaleString("en-IN")} records
                      </span>
                      <span className="ml-auto text-right text-slate-600">
                        {!s?.last_run ? (
                          "Never fetched"
                        ) : s.last_run_ok === false ? (
                          <span className="text-red-700">
                            Last fetch failed {formatIst(s.last_run)}: {s.last_error}
                          </span>
                        ) : (
                          `Fetched ${formatIst(s.last_ok ?? s.last_run)}`
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                <EditFieldset>
                <form
                  action="/api/fetch/nominee"
                  method="post"
                  className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3"
                >
                  <input type="hidden" name="company" value={c.code} />
                  <input type="hidden" name="portal" value={p.key} />
                  <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
                    Nominated person for the login
                    <input name="person" defaultValue={session?.nominated_person ?? ""} maxLength={120} className={input} />
                  </label>
                  <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
                    Email or phone for the alert
                    <input name="contact" defaultValue={session?.nominated_contact ?? ""} maxLength={120} className={input} />
                  </label>
                  <button
                    type="submit"
                    className="h-8 rounded-md border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50"
                  >
                    Save
                  </button>
                  {saved === card && (
                    <span role="status" className="pb-1.5 text-sm text-green-700">
                      Saved
                    </span>
                  )}
                  {error === card && (
                    <span role="alert" className="pb-1.5 text-sm text-red-700">
                      Not saved. The contact must be an email address or a phone number.
                    </span>
                  )}
                </form>
                </EditFieldset>
              </section>
            );
          }),
        )}
      </div>
    </div>
  );
}

const RUN_COLUMNS: TableColumn[] = [
  { name: "Finished" },
  { name: "Company", status: true },
  { name: "Portal", status: true },
  { name: "Dataset", status: true },
  { name: "Result", status: true },
  { name: "Rows received" },
  { name: "New" },
  { name: "Changed" },
  { name: "Skipped (no number)" },
  { name: "Source", status: true },
  { name: "Error" },
  { name: "Started" },
];

async function Runs({ company }: { company: string }) {
  const runs = await getRuns(company);
  return (
    <DataTable
      key={`runs:${company}`}
      columns={RUN_COLUMNS}
      rows={runs.map((r) => [
        r.finished_at ? formatIst(r.finished_at) : "",
        r.company_code,
        portalLabel(r.portal),
        datasetLabel(r.dataset),
        r.ok ? "OK" : "Failed",
        String(r.rows_received),
        String(r.rows_new),
        String(r.rows_changed),
        String(r.rows_skipped),
        r.source === "collector" ? "Collector" : r.source === "api" ? "Portal API" : r.source === "public-enquiry" ? "Public enquiry" : "Manual upload",
        r.error ?? "",
        formatIst(r.started_at),
      ])}
      exportName="exim-fetch-runs"
      noun="fetch runs"
    />
  );
}

async function Items({ company, picked }: { company: string; picked?: string }) {
  const dataset: FetchDataset = datasetByKey(picked ?? "") ?? FETCH_DATASETS[0];
  const items = await getItems(dataset.key, company);
  const known = new Set(dataset.fields.map((f) => f.name));
  const extras = [...new Set(items.flatMap((i) => Object.keys(i.data)))].filter((k) => !known.has(k)).sort();
  const columns: TableColumn[] = [
    { name: "Company", status: true },
    ...dataset.fields.map((f) => ({
      name: f.label,
      status: f.status,
      keyKind:
        f.name === dataset.keyField ? dataset.keyKind : f.name === dataset.sheetField ? dataset.sheetKind : undefined,
    })),
    ...extras.map((name) => ({ name })),
    { name: "First seen" },
    { name: "Last fetched" },
    { name: "Last changed" },
  ];
  return (
    <>
      <DatasetPicker view="items" picked={dataset.key} />
      <DataTable
        key={`items:${dataset.key}:${company}`}
        columns={columns}
        rows={items.map((i) => [
          i.company_code,
          ...dataset.fields.map((f) => (f.name === dataset.keyField ? i.key : (i.data[f.name] ?? ""))),
          ...extras.map((k) => i.data[k] ?? ""),
          formatIst(i.first_seen),
          formatIst(i.last_seen),
          formatIst(i.last_changed),
        ])}
        exportName={`exim-fetch-${dataset.key}`}
        noun={`${dataset.label.toLowerCase()} fetched from ${portalLabel(dataset.portal)}`}
      />
    </>
  );
}

const CHANGE_COLUMNS: TableColumn[] = [
  { name: "When" },
  { name: "Company", status: true },
  { name: "Dataset", status: true },
  { name: "Document no", hrefColumn: 10 },
  { name: "Change", status: true },
  { name: "Field", status: true },
  { name: "Before" },
  { name: "After" },
  { name: "Fetch", status: true },
  { name: "Source", status: true },
  { name: "href", hidden: true },
];

async function Changes({ company }: { company: string }) {
  const changes = await getChanges(company);
  return (
    <>
      <p className="shrink-0 text-sm text-slate-500">
        Every field that a fetch found different from the fetch before it, newest first. Filter
        Fetch to “Latest fetch” for what changed since the previous one.
      </p>
      <DataTable
        key={`changes:${company}`}
        columns={CHANGE_COLUMNS}
        rows={changes.map((c) => {
          const d = datasetByKey(c.dataset);
          const added = c.field === "(new)";
          return [
            formatIst(c.changed_at),
            c.company_code,
            datasetLabel(c.dataset),
            c.key,
            added ? "New record" : "Changed",
            added ? "" : d ? fieldLabel(d, c.field) : c.field,
            c.old ?? "",
            c.new ?? "",
            c.latest ? "Latest fetch" : "Earlier fetch",
            c.source === "manual-upload" ? "Manual upload" : c.source === "collector" ? "Collector" : c.source === "api" ? "Portal API" : c.source === "public-enquiry" ? "Public enquiry" : "",
            d?.sheetField ? "" : linkTo(d?.keyKind, c.key),
          ];
        })}
        exportName="exim-fetch-changes"
        noun="changes"
      />
    </>
  );
}

const DIFF_COLUMNS: TableColumn[] = [
  { name: "Company", status: true },
  { name: "Dataset", status: true },
  { name: "Difference", status: true },
  { name: "Document no", hrefColumn: 8 },
  { name: "Sheet tab", status: true },
  { name: "Field (portal / sheet column)", status: true },
  { name: "Portal says" },
  { name: "Sheet says" },
  { name: "href", hidden: true },
];

async function Compare({
  companies,
  states,
  picked,
}: {
  companies: Company[];
  states: DatasetState[];
  picked?: string;
}) {
  const one = datasetByKey(picked ?? "");
  const datasets = one ? [one] : FETCH_DATASETS;
  const fetched = (d: FetchDataset, c: Company) =>
    states.some((s) => s.dataset === d.key && s.company_code === c.code && s.items > 0);
  const pairs = datasets.flatMap((d) => companies.map((c) => ({ d, c })));
  const ready = pairs.filter((p) => fetched(p.d, p.c));
  const waiting = pairs.filter((p) => !fetched(p.d, p.c));
  const diffs: DiffRow[] = (await Promise.all(ready.map((p) => compareDataset(p.d, p.c.code)))).flat();
  const count = (kind: DiffRow["kind"]) => diffs.filter((d) => d.kind === kind).length;

  return (
    <>
      <DatasetPicker view="compare" picked={one?.key ?? ""} withAll />
      <p className="shrink-0 text-sm text-slate-500">
        {ready.length === 0
          ? "Nothing to compare yet: no portal data has been fetched or uploaded for this selection."
          : `${count("In portal, not in sheet")} in the portal but not in the sheet, ${count("In sheet, not in portal")} in the sheet but not in the portal, ${count("Value differs")} values that differ. ` +
            "Sheet records dated outside the period the fetch covers are not counted as missing."}
        {ready.length > 0 && waiting.length > 0
          ? ` Not fetched yet, so not compared: ${waiting.map((p) => `${p.d.label} (${p.c.code})`).join(", ")}.`
          : ""}
      </p>
      <DataTable
        key={`compare:${one?.key ?? "all"}:${companies.map((c) => c.code).join()}`}
        columns={DIFF_COLUMNS}
        rows={diffs.map((d) => [
          d.company,
          datasetLabel(d.dataset),
          d.kind,
          d.key,
          d.tab,
          d.field,
          d.portal,
          d.sheet,
          linkTo(d.keyKind, d.key),
        ])}
        exportName="exim-fetch-vs-sheet"
        noun="differences between portal and sheet"
      />
    </>
  );
}
