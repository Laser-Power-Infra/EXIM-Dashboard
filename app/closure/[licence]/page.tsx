import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Empty, SectionTitle, StatTile, TableBox, TileGrid, Tick } from "@/components/v2/dashboard/ui";
import { getAlerts } from "@/lib/v2/rules/alerts";
import { showDate, showDaysLeft, showNum } from "@/lib/v2/rules/common";
import { getClosureChecklist } from "@/lib/v2/rules/closure";

export const dynamic = "force-dynamic";

const EXPORT_COLUMNS: TableColumn[] = [
  { name: "Sl" }, { name: "Item" }, { name: "HSN" }, { name: "Required qty" }, { name: "Met qty" }, { name: "UOM" },
  { name: "Required FOB (USD)" }, { name: "Met FOB (USD)" }, { name: "Required FOB (INR)" }, { name: "Met FOB (INR)" },
  { name: "SBs" }, { name: "Met", status: true },
];

const IMPORT_COLUMNS: TableColumn[] = [
  { name: "Sl" }, { name: "Item" }, { name: "HSN" }, { name: "Allowed qty" }, { name: "Used by BE" }, { name: "Used by invalidation" },
  { name: "Balance qty" }, { name: "UOM" }, { name: "Allowed value (CIF)" }, { name: "Used value (BE)" }, { name: "Balance value" },
  { name: "Note", status: true },
];

const SB_COLUMNS: TableColumn[] = [
  { name: "SB no", hrefColumn: 1 }, { name: "link", hidden: true }, { name: "SB date" }, { name: "FOB (INR) on this licence" },
  { name: "SB copy", status: true }, { name: "e-BRC", status: true },
];

const DOC_COLUMNS: TableColumn[] = [
  { name: "Type", status: true }, { name: "Title", hrefColumn: 2 }, { name: "link", hidden: true }, { name: "File" }, { name: "Added" },
];

const n = (v: number | null | undefined, d = 3) => showNum(v ?? null, d);

export default async function ClosurePage({ params }: { params: Promise<{ licence: string }> }) {
  const raw = decodeURIComponent((await params).licence).trim();
  const licenceNo = /^\d{8,10}$/.test(raw) ? raw.padStart(10, "0") : raw;
  const cl = await getClosureChecklist(licenceNo);

  if (!cl) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Closure checklist · {licenceNo}</h1>
        <Empty>
          No authorisation with licence no {licenceNo} in the app.{" "}
          <Link href={`/m/authorisations/new?licence_no=${encodeURIComponent(licenceNo)}`} className="text-blue-700 hover:underline">
            Add it in Module 2
          </Link>
          .
        </Empty>
      </div>
    );
  }

  const l = cl.licence;
  const alerts = (await getAlerts({ checked: "all", bands: ["overdue", "30", "60", "action", "later"] })).filter((a) => a.ref === l.licence_no);
  const done = cl.steps.filter((s) => s.done).length;
  // The first step not done is where the work is now.
  const nextStep = cl.steps.find((s) => !s.done)?.no;

  const exportRows = cl.exportLines.map((e) => [
    String(e.sl_no), e.item_name, e.hsn, n(e.required_qty), n(e.met_qty), e.uom, n(e.required_usd, 2), n(e.met_usd, 2),
    n(e.required_inr, 2), n(e.met_inr, 2), String(e.sbs), e.met ? "Met" : e.unit_problem ? "Unit cannot be converted" : "Not met",
  ]);
  const importRows = cl.importLines.map((i) => [
    String(i.sl_no), i.item_name || i.rm_name, i.hsn, n(i.allowed_qty), n(i.be_qty), n(i.invalidation_qty), n(i.balance_qty), i.uom,
    n(i.allowed_value, 2), n(i.be_value, 2), n(i.balance_value, 2),
    i.unit_problem ? "Unit cannot be converted" : (i.balance_qty ?? 0) < 0 ? "Used above licence qty" : (i.balance_qty ?? 1) <= 0 ? "Used up" : "Balance left",
  ]);
  const sbRows = cl.sbs.map((s) => [
    s.sb_no, `/m/shipping-bills/${s.sb_id}`, showDate(s.sb_date), n(s.fob_inr, 2), s.has_sb_copy ? "Attached" : "Missing", s.ebrcs ? `${s.ebrcs} e-BRC` : "Missing",
  ]);
  const docRows = cl.docs.map((d) => [d.doc_type.replace(/_/g, " "), d.title || d.file_name || `Document ${d.id}`, d.url || `/m/documents/${d.id}`, d.file_name ?? "", showDate(d.created_at)]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Closure checklist · {l.licence_no}</h1>
        <p className="text-sm text-slate-500">
          {l.company_code} · {l.auth_type === "EPCG" ? "EPCG" : l.auth_type === "AA" ? "Advance Authorisation" : l.auth_type} · status {l.status}
          {l.issued_on && ` · issued ${showDate(l.issued_on)}`} ·{" "}
          <Link href={`/m/authorisations/${l.id}`} className="text-blue-700 hover:underline">Open the licence</Link>
        </p>
        {!l.checked && (
          <p className="mt-1 rounded-md bg-amber-50 px-3 py-1.5 text-sm text-amber-800">
            This licence is awaiting check: it does not count in reports until a checker verifies it.
          </p>
        )}
      </div>

      <TileGrid>
        <StatTile label="Steps done" value={`${done} of ${cl.steps.length}`} tone={done === cl.steps.length ? "green" : "default"} />
        {l.auth_type !== "EPCG" && <StatTile label="Import valid until" value={showDate(l.import_valid_until) || "Not set"} />}
        <StatTile label="Export obligation due" value={showDate(l.eo_due_on) || "Not set"} />
        <StatTile label="Export obligation met" value={l.eo_pct === null ? "–" : `${l.eo_pct}%`} tone={l.eo_complete ? "green" : "default"} />
        {l.auth_type === "EPCG" ? (
          <StatTile label="EO value (INR)" value={showNum(l.epcg_eo_value)} sub={`Met ₹${showNum(l.eo_met_inr)}`} />
        ) : (
          <StatTile label="Import balance (value)" value={showNum(l.import_balance_value, 2)} sub={`Used ${showNum(l.import_used_value, 2)} of ${showNum(l.import_allowed_value, 2)}`} />
        )}
      </TileGrid>

      <ol className="flex flex-col gap-1.5">
        {cl.steps.map((s) => (
          <li
            key={s.no}
            className={`flex items-start gap-3 rounded-lg border bg-white px-3 py-2 ${s.no === nextStep ? "border-blue-400" : "border-slate-200"}`}
          >
            <Tick done={s.done} />
            <div>
              <div className="text-sm font-medium">
                {s.no}. {s.title}
                {s.no === nextStep && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-xs font-normal text-blue-800">Next</span>}
              </div>
              <div className="text-xs text-slate-500">{s.detail}</div>
            </div>
          </li>
        ))}
      </ol>

      {alerts.length > 0 && (
        <section className="flex flex-col gap-1">
          <SectionTitle title="Deadlines on this licence" />
          <ul className="text-sm">
            {alerts.map((a) => (
              <li key={a.kind + a.title}>
                <span className={a.band === "overdue" ? "text-red-700" : a.band === "30" ? "text-amber-700" : ""}>
                  {a.due_on ? `${showDate(a.due_on)} (${showDaysLeft(a.days_left)})` : "Now"}
                </span>{" "}
                · {a.title}
                {a.detail && <span className="text-slate-500"> · {a.detail}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {l.auth_type !== "EPCG" && (
        <section className="flex flex-col gap-2">
          <SectionTitle title="Export lines" note="Met from checked shipping bill lines that carry this licence: by quantity when both quantities are known, else by FOB." />
          {exportRows.length ? (
            <TableBox><DataTable columns={EXPORT_COLUMNS} rows={exportRows} exportName={`exim-${l.licence_no}-export`} noun="lines" /></TableBox>
          ) : (
            <Empty>No export lines on this licence.</Empty>
          )}
          <SectionTitle title="Import lines" note="Used by checked bills of entry debiting this licence (converted to the line's unit) and by checked invalidation letters." />
          {importRows.length ? (
            <TableBox><DataTable columns={IMPORT_COLUMNS} rows={importRows} exportName={`exim-${l.licence_no}-import`} noun="lines" /></TableBox>
          ) : (
            <Empty>No import lines on this licence.</Empty>
          )}
          {cl.letters.length > 0 && (
            <p className="text-sm text-slate-600">
              Invalidation letters:{" "}
              {cl.letters.map((lt, i) => (
                <span key={lt.id}>
                  {i > 0 && " · "}
                  <Link href={`/m/invalidation/${lt.id}`} className="text-blue-700 hover:underline">{lt.arn}</Link> ({lt.status}
                  {lt.lines_without_po ? `, ${lt.lines_without_po} line(s) without PO` : ""})
                </span>
              ))}
            </p>
          )}
        </section>
      )}

      {l.auth_type === "EPCG" && cl.epcgGoods.length > 0 && (
        <section className="flex flex-col gap-1">
          <SectionTitle title="Capital goods" />
          <ul className="text-sm">
            {cl.epcgGoods.map((g, i) => (
              <li key={i}>
                {g.item_name || "Item"} · BE {g.be_no ?? "missing"} · installation due {showDate(g.installation_due_on) || "not set"} ·{" "}
                {g.certificate_filed_on ? `certificate filed ${showDate(g.certificate_filed_on)}` : "certificate not filed"}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <SectionTitle title="Shipping bills on this licence" />
        {sbRows.length ? (
          <TableBox><DataTable columns={SB_COLUMNS} rows={sbRows} exportName={`exim-${l.licence_no}-sbs`} noun="shipping bills" /></TableBox>
        ) : (
          <Empty>No checked shipping bills carry this licence yet.</Empty>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <SectionTitle title="Documents of this licence" note="Attached to the licence, to its licence number, or to its compliance items (Module 9)." />
        {docRows.length ? (
          <TableBox><DataTable columns={DOC_COLUMNS} rows={docRows} exportName={`exim-${l.licence_no}-docs`} noun="documents" /></TableBox>
        ) : (
          <Empty>No documents attached yet.</Empty>
        )}
      </section>
    </div>
  );
}
