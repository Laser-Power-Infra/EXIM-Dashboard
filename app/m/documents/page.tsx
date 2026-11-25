import { headers } from "next/headers";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Shell } from "@/components/shell";
import { AttachmentUpload } from "@/components/v2/modules/attachment-upload";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { can, currentUser } from "@/lib/v2/roles";
import { MODULE_BY_TABLE } from "@/lib/v2/modules/defs";
import { DOC_TYPE_LABEL, fmtBytes, fmtDateTime } from "@/lib/v2/modules/format";
import { entityHref, getDocumentTypes, listDocuments } from "@/lib/v2/modules/server";

export const dynamic = "force-dynamic";

const COLUMNS: TableColumn[] = [
  { name: "Company", status: true },
  { name: "Module", status: true },
  { name: "Record", hrefColumn: 13 },
  { name: "Filed under", status: true },
  { name: "Number" },
  { name: "Document type", status: true },
  { name: "Title" },
  { name: "Open" },
  { name: "Stored as", status: true },
  { name: "Size" },
  { name: "Added by", status: true },
  { name: "Added on" },
  { name: "id", hidden: true },
  { name: "record href", hidden: true },
];

const KIND_LABEL: Record<string, string> = { licence: "Licence", arn: "ARN", be: "BE", sb: "SB", scrip: "Scrip", letter: "Invalidation letter", file: "File no" };

/** Module 9: the one document store, every file linked to its record. */
export default async function DocumentsPage() {
  const [companies, user, types] = await Promise.all([getCompanies(), currentUser(), getDocumentTypes()]);
  const company = await getCurrentCompany(companies);
  const docs = await listDocuments(company);
  const signedIn = !!user.email;
  // Full addresses: the table opens them as plain links (a Next link would prefetch the file).
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost"}`;

  const rows = docs.map((d) => {
    const def = MODULE_BY_TABLE.get(d.entity_table);
    const href = entityHref(d.entity_table, d.entity_id);
    return [
      d.company_code,
      def?.title ?? (d.entity_table === "unlinked" ? "Not tied to a record" : d.entity_table),
      href ? `Open #${d.entity_id}` : d.entity_id ? `#${d.entity_id} (deleted)` : "",
      d.key_kind ? (KIND_LABEL[d.key_kind] ?? d.key_kind) : "",
      d.key_value ?? "",
      DOC_TYPE_LABEL(d.doc_type),
      d.title || d.file_name || "(no title)",
      signedIn ? (d.has_file ? `${origin}/api/v2/documents/${d.id}/file` : (d.url ?? "")) : "",
      d.has_file ? "Uploaded file" : "Link",
      d.has_file ? fmtBytes(d.size_bytes) : "",
      d.created_by ?? "",
      fmtDateTime(d.created_at),
      d.id,
      href ?? "",
    ];
  });

  return (
    <Shell active="m:documents">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Documents</h1>
          <p className="text-sm text-slate-500">
            {company === ALL_COMPANIES ? "all companies" : company} · {docs.length.toLocaleString("en-IN")} documents · one store; each file is tied
            to its record and filed under its number (licence, ARN, BE, SB, scrip, letter). Attach on the record&apos;s own page, or here by number.
            {signedIn ? "" : " Sign in to open the files."}
          </p>
        </div>
      </div>
      {can(user, "edit") && (
        <AttachmentUpload types={types} companies={companies} headerCompany={company === ALL_COMPANIES ? "" : company} />
      )}
      <DataTable key={`documents:${company}`} columns={COLUMNS} rows={rows} exportName="exim-documents" noun="documents" />
    </Shell>
  );
}
