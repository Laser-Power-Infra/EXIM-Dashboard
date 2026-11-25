import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/components/shell";
import { Attachments } from "@/components/v2/modules/attachments";
import { LinesSection } from "@/components/v2/modules/lines-section";
import { RecordActions, RecordForm, type Perms } from "@/components/v2/modules/record-form";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { can, currentUser } from "@/lib/v2/roles";
import { MODULE_BY_SLUG, moduleDef, recordLabel, shown, statusListKey } from "@/lib/v2/modules/defs";
import { fmtAmount, fmtDate, fmtDateTime } from "@/lib/v2/modules/format";
import {
  getChildRecords,
  getRecord,
  getSectionRows,
  linkedRecords,
  masterLabels,
  parentLabels,
  statusOptions,
  getDocumentTypes,
  stripRestricted,
  type Row,
} from "@/lib/v2/modules/server";
import { docKeyOf } from "@/lib/v2/modules/save";

export const dynamic = "force-dynamic";

const KEY_LABEL = { licence: "Licence", arn: "ARN", be: "BE", sb: "SB" } as const;

/** A module record: header form, line sections, documents, linked records. "new" opens an empty form. */
export default async function ModuleRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ module: string; id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { module: slug, id: rawId } = await params;
  const query = await searchParams;
  const def = moduleDef(slug);
  if (!def) notFound();
  const isNew = rawId === "new";
  if (!isNew && !/^\d+$/.test(rawId)) notFound();

  const [companies, user, statusLists, docTypes] = await Promise.all([getCompanies(), currentUser(), statusOptions(), getDocumentTypes()]);
  const headerCompany = await getCurrentCompany(companies);
  const perms: Perms = { edit: can(user, "edit"), check: can(user, "check"), approve: can(user, "approve"), seeFees: can(user, "seeFees") };

  let record: Row;
  if (isNew) {
    record = {};
    // A record opened from its parent (Add scrip on a claim) starts linked to it.
    for (const f of def.fields) if (f.kind === "parentRef" && query[f.name] && /^\d+$/.test(query[f.name]!)) record[f.name] = Number(query[f.name]);
    // Links from the pending-entry list carry the key to enter (be_no, sb_no, licence_no, arn, …), its date and the company.
    const PREFILL = new Set(["licence", "arn", "be", "sb", "scrip", "letter", "key", "date", "text"]);
    for (const f of def.fields) {
      const v = query[f.name];
      if (v && PREFILL.has(f.kind) && v.length <= 80) record[f.name] = v;
    }
    if (query.company && companies.some((c) => c.code === query.company)) record.company_code = query.company;
    if (def.slug === "scrips" && record.claim_id) {
      const claim = await getRecord(MODULE_BY_SLUG.get("benefits")!, Number(record.claim_id));
      if (claim) {
        record.company_code = claim.company_code;
        if (claim.benefit === "RODTEP" || claim.benefit === "MEIS") record.benefit = claim.benefit;
      }
    }
  } else {
    const found = await getRecord(def, Number(rawId));
    if (!found) notFound();
    record = found;
  }
  const id = Number(record.id ?? 0);
  const safe = stripRestricted(def.fields, record, perms.seeFees);
  const labels = { ...(await masterLabels(def.fields, [record])), ...(await parentLabels(def.fields, [record])) };
  const company = String(record.company_code ?? (headerCompany === ALL_COMPANIES ? "" : headerCompany));
  const title = isNew ? `New ${def.singular}` : `${def.singular.charAt(0).toUpperCase()}${def.singular.slice(1)} ${recordLabel(def, record)}`;

  const recordForm = (
    <RecordForm
      key={isNew ? "new" : `${id}:${String(record.updated_at)}`}
      slug={def.slug}
      row={isNew ? { ...safe, company_code: safe.company_code ?? company } : safe}
      labels={labels}
      companies={companies}
      headerCompany={company}
      isNew={isNew}
      perms={perms}
      statusLists={statusLists}
      docTypes={docTypes}
    />
  );

  if (isNew) {
    return (
      <Shell active={`m:${def.slug}`}>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
          <div>
            <Link href={`/m/${def.slug}`} className="text-sm text-blue-700 hover:underline">
              ← {def.title}
            </Link>
            <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
            <p className="text-sm text-slate-500">Lines and more documents are added after the first save.</p>
          </div>
          {recordForm}
        </div>
      </Shell>
    );
  }

  // Line sections the person may see, with the labels of their master fields.
  const sections = await Promise.all(
    def.sections
      .filter((s) => (!s.restricted || perms.seeFees) && shown(s.showIf, record))
      .map(async (s) => {
        const rows = (await getSectionRows(s, id)).map((r) => stripRestricted(s.fields, r, perms.seeFees));
        return { s, rows, labels: await masterLabels(s.fields, rows) };
      }),
  );
  const lineOptionsFor = (fields: typeof def.sections[number]["fields"]) => {
    const out: Record<string, { value: string; label: string }[]> = {};
    for (const f of fields) {
      if (f.kind !== "lineRef") continue;
      const src = sections.find((x) => x.s.key === f.lineSection);
      out[f.name] = (src?.rows ?? []).map((r) => ({
        value: String(r.id),
        label: `Line ${r[f.lineLabel ?? "id"]}${r.item_name ? ` · ${r.item_name}` : ""}`,
      }));
    }
    return out;
  };

  const children = await Promise.all(
    (def.childModules ?? []).map(async (cm) => ({ cm, child: MODULE_BY_SLUG.get(cm.module)!, rows: await getChildRecords(cm.module, cm.fk, id) })),
  );

  const linkKeys = (def.linkKeys ?? []).filter((k) => record[k.field]);
  const linked = await Promise.all(
    linkKeys.map(async (k) => ({ k, value: String(record[k.field]), records: await linkedRecords(k.kind, String(record[k.field]), { slug: def.slug, id }) })),
  );

  const statusField = def.fields.find((f) => f.kind === "status");
  const listKey = statusField ? statusListKey(statusField.statusList, record) : null;
  const needed = [...new Set((listKey ? statusLists[listKey] ?? [] : []).map((s) => s.proof).filter((p): p is string => !!p))];
  const { keyKind, keyValue } = docKeyOf(def, record);

  const actions = (def.actions ?? [])
    .filter((a) => a.key !== "approve_writeoff" || perms.seeFees)
    .map((a) => ({
      ...a,
      enabled: a.key === "approve_writeoff" ? Number(record.writeoff_amount) > 0 && !record.writeoff_approved_by : a.key === "approve_reply" ? !record.approved_by : true,
    }));
  const checked = record.record_status === "checked";

  return (
    <Shell active={`m:${def.slug}`}>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Link href={`/m/${def.slug}`} className="text-sm text-blue-700 hover:underline">
              ← {def.title}
            </Link>
            <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
              <span>{title}</span>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{String(record.company_code)}</span>
              {record.status ? <span className="rounded bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">{String(record.status)}</span> : null}
              <span className={`rounded px-2 py-0.5 text-xs font-medium ${checked ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}>
                {checked ? "Checked" : "Entered, awaiting check"}
              </span>
            </h1>
            <p className="text-xs text-slate-500">
              Added by {String(record.created_by ?? "?")} on {fmtDateTime(record.created_at)}
              {record.source && record.source !== "app" ? ` (from ${String(record.source)})` : ""} · last change by {String(record.updated_by ?? "?")} on{" "}
              {fmtDateTime(record.updated_at)}
              {checked ? ` · checked by ${String(record.checked_by)} on ${fmtDateTime(record.checked_at)}` : ""}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {def.closureLink && record.licence_no ? (
              <Link
                href={`/closure/${encodeURIComponent(String(record.licence_no))}`}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium leading-8 hover:bg-slate-50"
              >
                Closure checklist
              </Link>
            ) : null}
            <RecordActions slug={def.slug} id={id} recordStatus={String(record.record_status)} perms={perms} actions={actions} />
          </div>
        </div>

        {recordForm}

        {sections.map(({ s, rows, labels: l }) => (
          <LinesSection
            key={s.key}
            slug={def.slug}
            recordId={id}
            sectionKey={s.key}
            rows={rows}
            labels={l}
            company={String(record.company_code)}
            header={safe}
            perms={perms}
            statusLists={statusLists}
            lineOptions={lineOptionsFor(s.fields)}
          />
        ))}

        {children.map(({ cm, child, rows }) => (
          <section key={cm.module} className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold">
                {cm.title} <span className="font-normal text-slate-500">({rows.length})</span>
              </h2>
              {perms.edit && (
                <Link href={`/m/${child.slug}/new?${cm.fk}=${id}`} className="ml-auto h-8 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium leading-8 hover:bg-slate-50">
                  Add {child.singular}
                </Link>
              )}
            </div>
            {rows.length === 0 ? (
              <p className="text-sm text-slate-500">None yet.</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {rows.map((r) => (
                  <li key={String(r.id)} className="flex flex-wrap gap-x-3">
                    <Link href={`/m/${child.slug}/${r.id}`} className="font-mono text-blue-700 hover:underline">
                      {recordLabel(child, r)}
                    </Link>
                    <span className="text-slate-600">{String(r.status ?? "")}</span>
                    {r.duty_credit != null && <span className="text-slate-600">duty credit {fmtAmount(r.duty_credit)}</span>}
                    {r.expires_on ? <span className="text-slate-600">expires {fmtDate(r.expires_on)}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}

        <Attachments entityTable={def.table} entityId={id} keyKind={keyKind} keyValue={keyValue} needed={needed} />

        <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4 pb-3">
          <h2 className="text-sm font-semibold">Linked records</h2>
          {linked.length === 0 && <p className="text-sm text-slate-500">No document number on this record links to others yet.</p>}
          {linked.map(({ k, value, records }) => (
            <div key={k.field} className="flex flex-col gap-1 text-sm">
              <p>
                {KEY_LABEL[k.kind]} <span className="font-mono">{value}</span> ·{" "}
                <Link href={`/link/${k.kind}/${encodeURIComponent(value)}`} className="text-blue-700 hover:underline">
                  Everything under this number (sheet tabs and documents)
                </Link>
              </p>
              {records.length > 0 ? (
                <ul className="ml-4 list-disc text-slate-700">
                  {records.map((x) => (
                    <li key={x.href}>
                      <Link href={x.href} className="text-blue-700 hover:underline">
                        {x.title} {x.label}
                      </Link>{" "}
                      <span className="text-slate-500">
                        ({x.via}, {x.company})
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ml-4 text-slate-500">No other record in the app carries it yet.</p>
              )}
            </div>
          ))}
        </section>
      </div>
    </Shell>
  );
}
