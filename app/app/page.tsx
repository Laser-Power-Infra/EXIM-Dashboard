import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Empty, LinkTabs, SectionTitle, StatTile, TableBox, TileGrid } from "@/components/v2/dashboard/ui";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { BAND_LABELS } from "@/lib/v2/rules/alerts";
import { showDate, showDaysLeft, showNum } from "@/lib/v2/rules/common";
import { getDashboard } from "@/lib/v2/rules/dashboard";

export const dynamic = "force-dynamic";

const ALERT_COLUMNS: TableColumn[] = [
  { name: "When", status: true },
  { name: "Due date" },
  { name: "Days" },
  { name: "Company", status: true },
  { name: "Subject", status: true },
  { name: "Ref", hrefColumn: 7 },
  { name: "What" },
  { name: "link", hidden: true },
  { name: "Detail" },
];

const LICENCE_COLUMNS: TableColumn[] = [
  { name: "Licence", hrefColumn: 1 },
  { name: "closure", hidden: true },
  { name: "Company", status: true },
  { name: "Type", status: true },
  { name: "Status", status: true },
  { name: "Issued" },
  { name: "Import valid until" },
  { name: "EO due" },
  { name: "EO met %" },
  { name: "Export lines met" },
  { name: "Import lines used up" },
  { name: "Import balance (value)" },
];

const BLOCK_COLUMNS: TableColumn[] = [
  { name: "Licence", hrefColumn: 1 },
  { name: "closure", hidden: true },
  { name: "Company", status: true },
  { name: "Block" },
  { name: "From" },
  { name: "To" },
  { name: "EO required (INR)" },
  { name: "EO met (INR)" },
  { name: "Shortfall (INR)" },
];

const SCRIP_COLUMNS: TableColumn[] = [
  { name: "Scrip", hrefColumn: 1 },
  { name: "link", hidden: true },
  { name: "Company", status: true },
  { name: "Benefit", status: true },
  { name: "Issued" },
  { name: "Expires" },
  { name: "Duty credit" },
  { name: "Used" },
  { name: "Balance" },
  { name: "Status", status: true },
];

const SYNC_COLUMNS: TableColumn[] = [
  { name: "Source" },
  { name: "Company", status: true },
  { name: "Last run" },
  { name: "Result", status: true },
  { name: "Detail" },
];

export default async function CompanyDashboard({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const companies = await getCompanies();
  const asked = ((await searchParams).company ?? "").toUpperCase();
  const company = asked === ALL_COMPANIES || companies.some((c) => c.code === asked) ? asked : await getCurrentCompany(companies);
  const d = await getDashboard(company);
  const label = company === ALL_COMPANIES ? "All companies" : companies.find((c) => c.code === company)?.name ?? company;
  const tabs = [
    ...companies.map((c) => ({ key: c.code, label: c.code, href: `/app?company=${c.code}` })),
    { key: ALL_COMPANIES, label: "All", href: `/app?company=${ALL_COMPANIES}` },
  ];

  const alertRows = d.alerts.map((a) => [
    BAND_LABELS[a.band],
    a.due_on ? showDate(a.due_on) : "",
    a.band === "action" ? "" : showDaysLeft(a.days_left),
    a.company_code,
    a.subject,
    a.ref,
    a.title,
    a.link,
    a.detail ?? "",
  ]);
  const openLicences = d.licences.filter((l) => !l.is_final);
  const licenceRows = d.licences.map((l) => [
    l.licence_no,
    `/closure/${l.licence_no}`,
    l.company_code,
    l.auth_type,
    l.status,
    showDate(l.issued_on),
    showDate(l.import_valid_until),
    showDate(l.eo_due_on),
    l.eo_pct === null ? "" : String(l.eo_pct),
    l.auth_type === "EPCG" ? "" : `${l.export_lines_met} of ${l.export_lines}`,
    l.auth_type === "EPCG" ? "" : `${l.import_lines_done} of ${l.import_lines}`,
    l.auth_type === "EPCG" ? "" : showNum(l.import_balance_value, 2),
  ]);
  const blockRows = d.epcgBlocks.map((b) => [
    b.licence_no,
    `/closure/${b.licence_no}`,
    b.company_code,
    String(b.block_no),
    showDate(b.from_date),
    showDate(b.to_date),
    showNum(b.eo_required),
    showNum(b.eo_met),
    showNum(Math.max(0, b.shortfall ?? 0)),
  ]);
  const scripRows = d.scrips.map((s) => [
    s.scrip_no,
    `/m/scrips/${s.id}`,
    s.company_code,
    s.benefit,
    showDate(s.issued_on),
    showDate(s.expires_on),
    showNum(s.duty_credit),
    showNum(s.used),
    showNum(s.balance),
    s.status,
  ]);
  const syncRows = d.sync.map((s) => [
    s.source,
    s.company_code ?? "All",
    s.last_run ? formatIst(new Date(s.last_run)) : "Never",
    s.ok === null ? "Running or stopped" : s.ok ? "OK" : "Failed",
    s.error ? `${s.error}` : s.detail,
  ]);
  const unchecked30 = d.uncheckedAlertCounts.overdue + d.uncheckedAlertCounts["30"];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Company dashboard</h1>
        <p className="text-sm text-slate-500">
          {label} · worked out at {formatIst(new Date(d.generatedAt))}. Only checked records are counted; records
          awaiting check are shown under Data health. Time limits come from{" "}
          <Link href="/masters/schemes" className="text-blue-700 hover:underline">M7 settings</Link>.
        </p>
      </div>

      <LinkTabs tabs={tabs} active={company} label="Company" />

      {/* ---------- Benefits ---------- */}
      <section className="flex flex-col gap-2">
        <SectionTitle id="benefits" title="Benefits" note="Shipping bills with the drawback or RoDTEP scheme, by where their claim stands." />
        <TileGrid>
          {d.benefits.map((b) => {
            const name = b.benefit === "DRAWBACK" ? "Drawback" : "RoDTEP";
            return [
              <StatTile key={`${b.benefit}-p`} label={`${name}: pending to claim`} value={b.pending_to_claim} tone={b.pending_to_claim ? "amber" : "muted"} sub="Shipping bills" />,
              <StatTile key={`${b.benefit}-s`} label={`${name}: sanctioned`} value={b.sanctioned} sub={`₹${showNum(b.sanctioned_amount)}`} />,
              <StatTile key={`${b.benefit}-c`} label={`${name}: credited`} value={b.credited} tone="green" sub={`₹${showNum(b.credited_amount)}`} />,
            ];
          })}
        </TileGrid>
        <TileGrid>
          <StatTile label="Scrip balance" value={`₹${showNum(d.scripBalance)}`} sub={`${d.scrips.length} scrip(s) with balance`} />
          <StatTile label="Scrips expiring in 60 days" value={d.scripsExpiringIn60} tone={d.scripsExpiringIn60 ? "amber" : "muted"} />
          <StatTile
            label="BRC open"
            value={d.brc.open}
            sub={d.brc.due_amount_by_currency.map((x) => `${x.currency} ${showNum(x.amount)}`).join(", ") || undefined}
          />
          <StatTile label="BRC overdue" value={d.brc.overdue} tone={d.brc.overdue ? "red" : "muted"} />
          <StatTile label="BRC due in 60 days" value={d.brc.due_in_60} tone={d.brc.due_in_60 ? "amber" : "muted"} />
        </TileGrid>
        {scripRows.length > 0 && (
          <TableBox>
            <DataTable key={`scrips:${company}`} columns={SCRIP_COLUMNS} rows={scripRows} exportName={`exim-scrips-${company}`} noun="scrips" />
          </TableBox>
        )}
      </section>

      {/* ---------- Obligations ---------- */}
      <section className="flex flex-col gap-2">
        <SectionTitle
          id="obligations"
          title="Obligations"
          note="Licences with export obligation met and import balance, worked out from checked shipping bills, bills of entry and invalidation letters. Click a licence for its closure checklist."
        />
        <TileGrid>
          <StatTile label="Open licences" value={openLicences.length} />
          <StatTile label="Export obligation met" value={openLicences.filter((l) => l.eo_complete).length} tone="green" />
          <StatTile
            label="Ready for closure"
            value={openLicences.filter((l) => l.eo_complete && l.import_complete && l.status !== "Applied for closure").length}
            sub="Obligations completed, closure not filed"
          />
          <StatTile label="Applied for closure" value={openLicences.filter((l) => l.status === "Applied for closure").length} />
          <StatTile label="Closed / surrendered" value={d.licences.length - openLicences.length} tone="muted" />
          <StatTile label="Licences awaiting check" value={d.licencesAwaitingCheck} tone={d.licencesAwaitingCheck ? "amber" : "muted"} href="/pending#awaiting_check" />
        </TileGrid>
        {d.licencesByStatus.length > 0 && (
          <p className="text-sm text-slate-600">
            By status:{" "}
            {d.licencesByStatus.map((s, i) => (
              <span key={`${s.auth_type}|${s.status}`}>
                {i > 0 && " · "}
                {s.auth_type} {s.status} <b className="tabular-nums">{s.count}</b>
              </span>
            ))}
          </p>
        )}
        {licenceRows.length ? (
          <TableBox>
            <DataTable key={`lic:${company}`} columns={LICENCE_COLUMNS} rows={licenceRows} exportName={`exim-licences-${company}`} noun="licences" />
          </TableBox>
        ) : (
          <Empty>No checked licences yet.</Empty>
        )}
        {blockRows.length > 0 && (
          <>
            <h3 className="text-sm font-semibold">EPCG export obligation by block</h3>
            <TableBox>
              <DataTable key={`blocks:${company}`} columns={BLOCK_COLUMNS} rows={blockRows} exportName={`exim-epcg-blocks-${company}`} noun="blocks" />
            </TableBox>
          </>
        )}
      </section>

      {/* ---------- Due in 30 / 60 days ---------- */}
      <section className="flex flex-col gap-2">
        <SectionTitle
          id="due"
          title="Due in 30 / 60 days"
          note="Every subject of Section 6: licences, EPCG, invalidation letters, drawback, RoDTEP, scrips, BRC, DGFT deficiency, AEO and CE certificates. Overdue first, then the nearest date."
        />
        <TileGrid>
          <StatTile label="Overdue" value={d.alertCounts.overdue} tone={d.alertCounts.overdue ? "red" : "muted"} />
          <StatTile label={BAND_LABELS["30"]} value={d.alertCounts["30"]} tone={d.alertCounts["30"] ? "amber" : "muted"} />
          <StatTile label={BAND_LABELS["60"]} value={d.alertCounts["60"]} />
          <StatTile label={BAND_LABELS.action} value={d.alertCounts.action} />
          <StatTile label="On records awaiting check" value={unchecked30} sub="Overdue or due in 30 days, not counted above" tone={unchecked30 ? "amber" : "muted"} />
        </TileGrid>
        {alertRows.length ? (
          <TableBox>
            <DataTable key={`alerts:${company}`} columns={ALERT_COLUMNS} rows={alertRows} exportName={`exim-due-${company}`} noun="items" />
          </TableBox>
        ) : (
          <Empty>Nothing overdue or due in the next 60 days.</Empty>
        )}
      </section>

      {/* ---------- Data health ---------- */}
      <section className="flex flex-col gap-2">
        <SectionTitle id="health" title="Data health" />
        <TileGrid>
          <StatTile label="Pending entry" value={d.pending.total} tone={d.pending.total ? "amber" : "green"} href="/pending" />
          <StatTile label="Records awaiting check" value={d.awaitingCheckTotal} tone={d.awaitingCheckTotal ? "amber" : "green"} href="/pending#awaiting_check" />
          <StatTile label="Open migration exceptions" value={d.pending.migrationExceptionsOpen} tone={d.pending.migrationExceptionsOpen ? "amber" : "muted"} href="/migration" />
          <StatTile
            label="Time limits not yet confirmed"
            value={d.rules.unconfirmed.length}
            sub={d.rules.missing.length ? `${d.rules.missing.length} missing` : "By the DGFT consultant"}
            tone={d.rules.missing.length ? "red" : d.rules.unconfirmed.length ? "amber" : "green"}
            href="/masters/schemes"
          />
        </TileGrid>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
          {d.awaitingCheck.filter((a) => a.count > 0).map((a) => (
            <Link key={a.label} href={`/m/${a.module}`} className="hover:underline">
              {a.label}: <b className="tabular-nums">{a.count.toLocaleString("en-IN")}</b> awaiting check
            </Link>
          ))}
        </div>
        <h3 className="text-sm font-semibold">Last sync per source</h3>
        {syncRows.length ? (
          <TableBox>
            <DataTable key={`sync:${company}`} columns={SYNC_COLUMNS} rows={syncRows} exportName="exim-sync" noun="sources" />
          </TableBox>
        ) : (
          <Empty>No sync has run yet.</Empty>
        )}
      </section>
    </div>
  );
}
