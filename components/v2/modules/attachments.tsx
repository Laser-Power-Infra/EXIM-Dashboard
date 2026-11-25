import { can, currentUser } from "@/lib/v2/roles";
import { DOC_TYPE_LABEL, fmtBytes, fmtDateTime } from "@/lib/v2/modules/format";
import { documentsFor, getDocumentTypes } from "@/lib/v2/modules/server";
import { AttachmentUpload, DeleteDocument } from "./attachment-upload";

/**
 * Module 9 on a record page: the documents attached to this record (and any filed under its
 * number without a record), with upload for people who may edit. Reusable on any record.
 */
export async function Attachments({
  entityTable,
  entityId,
  keyKind,
  keyValue,
  needed = [],
}: {
  entityTable: string;
  entityId: number;
  keyKind: string | null;
  keyValue: string | null;
  /** Proof types the record's status list asks for, shown as a hint. */
  needed?: string[];
}) {
  const [docs, types, user] = await Promise.all([
    documentsFor(entityTable, entityId, keyKind, keyValue),
    getDocumentTypes(),
    currentUser(),
  ]);
  const canEdit = can(user, "edit");
  const signedIn = !!user.email;
  const have = new Set(docs.map((d) => d.doc_type));
  const missing = needed.filter((t) => !have.has(t));

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold">
        Documents <span className="font-normal text-slate-500">({docs.length})</span>
      </h2>
      {missing.length > 0 && (
        <p className="text-xs text-slate-500">
          Proof the later statuses need: {missing.map((t) => DOC_TYPE_LABEL(t).toLowerCase()).join(", ")}.
        </p>
      )}
      {docs.length === 0 ? (
        <p className="text-sm text-slate-500">No document attached yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-slate-100 text-sm">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">{DOC_TYPE_LABEL(d.doc_type)}</span>
              {signedIn ? (
                <a
                  href={d.has_file ? `/api/v2/documents/${d.id}/file` : (d.url ?? "#")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-blue-700 hover:underline"
                >
                  {d.title || d.file_name || "Open"}
                </a>
              ) : (
                <span className="font-medium">{d.title || d.file_name}</span>
              )}
              <span className="text-xs text-slate-500">{d.has_file ? fmtBytes(d.size_bytes) : "link"}</span>
              {!d.entity_id && <span className="text-xs text-amber-700">filed under {d.key_value}</span>}
              <span className="ml-auto text-xs text-slate-400">
                {d.created_by} · {fmtDateTime(d.created_at)}
              </span>
              {canEdit && <DeleteDocument id={d.id} />}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <AttachmentUpload entityTable={entityTable} entityId={entityId} types={types} suggested={missing[0] ?? ""} />
      ) : (
        <p className="text-xs text-slate-500">
          {signedIn ? "Attaching documents needs the Data entry, Checker or Approver role." : "Sign in to open or attach documents."}
        </p>
      )}
    </section>
  );
}
