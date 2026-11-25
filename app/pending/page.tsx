import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Empty, SectionTitle, StatTile, TableBox, TileGrid } from "@/components/v2/dashboard/ui";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { showDate } from "@/lib/v2/rules/common";
import { getPendingEntries, PENDING_SECTIONS } from "@/lib/v2/rules/pending";

export const dynamic = "force-dynamic";

const COLUMNS: TableColumn[] = [
  { name: "Ref" },
  { name: "Company", status: true },
  { name: "Module", status: true },
  { name: "Date" },
  { name: "Detail" },
  { name: "Fix", hrefColumn: 6 },
  { name: "link", hidden: true },
];

const NOTES: Record<string, string> = {
  be_missing: "Found by the ICEGATE fetch or in the sheet's MASTER-ICEGATE-BOE tab, but no bill of entry with this number in Module 4.",
  sb_missing: "Found by the ICEGATE fetch or in the sheet's MASTER-ICEGATE-SB tab, but no shipping bill with this number in Module 5.",
  licence_missing: "Found by the DGFT fetch, but no authorisation with this licence number in Module 2.",
  licence_no_lines: "Open licences with no export obligation lines or no import entitlement lines (EPCG: no capital goods). Balances cannot be worked out without them.",
  letter_no_po: "Issued invalidation letters where no line carries an ERP PO number.",
  awaiting_check: "Entered but not yet checked. They do not count in reports, claims or the dashboard until a checker verifies them.",
  status_no_proof: "The record's status needs a proof document (M8 status list) that is not attached to it. Usually records brought over from the sheet.",
};

export default async function PendingEntryPage() {
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const report = await getPendingEntries(company);
  const label = company === ALL_COMPANIES ? "All companies" : company;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Pending entry</h1>
        <p className="text-sm text-slate-500">
          {label} · {formatIst(new Date())}. The daily list that replaces the MASTER SHEET: what is still to be
          entered, linked or checked. Each row links to where to fix it.
        </p>
      </div>

      <TileGrid>
        {PENDING_SECTIONS.map((s) => (
          <StatTile
            key={s.key}
            label={s.title}
            value={report.counts[s.key]}
            tone={report.counts[s.key] ? "amber" : "muted"}
            href={`#${s.key}`}
          />
        ))}
        <StatTile
          label="Open migration exceptions"
          value={report.migrationExceptionsOpen}
          tone={report.migrationExceptionsOpen ? "amber" : "muted"}
          href="/migration"
          sub="All companies"
        />
      </TileGrid>

      {PENDING_SECTIONS.map((s) => {
        const rows = report.rows
          .filter((r) => r.section === s.key)
          .map((r) => [r.ref, r.company_code, r.module, showDate(r.date), r.detail, s.fix, r.link]);
        return (
          <section key={s.key} className="flex shrink-0 flex-col gap-2">
            <SectionTitle
              id={s.key}
              title={`${s.title} · ${report.counts[s.key].toLocaleString("en-IN")}`}
              note={
                <>
                  {NOTES[s.key]}
                  {report.truncated[s.key] > 0 && ` The newest ${rows.length.toLocaleString("en-IN")} are listed.`}
                </>
              }
            />
            {rows.length ? (
              <TableBox>
                <DataTable key={`${s.key}:${company}`} columns={COLUMNS} rows={rows} exportName={`exim-pending-${s.key}`} noun="records" />
              </TableBox>
            ) : (
              <Empty>Nothing pending here.</Empty>
            )}
          </section>
        );
      })}

      <p className="text-xs text-slate-500">
        Migration exceptions are listed on the <Link href="/migration" className="text-blue-700 hover:underline">sheet migration</Link> page.
      </p>
    </div>
  );
}
