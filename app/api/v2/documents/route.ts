import { requirePermission } from "@/lib/v2/roles";
import { withUser } from "@/lib/v2/tx";
import { MODULE_BY_TABLE, MODULES } from "@/lib/v2/modules/defs";
import { handle, proofFrom } from "@/lib/v2/modules/api";
import { UserError, addDocument, docKeyOf, normaliseKey } from "@/lib/v2/modules/save";

const KEY_KINDS = ["licence", "arn", "be", "sb", "scrip", "letter", "file"] as const;

/**
 * Adds a document (Module 9). Multipart form: doc_type, title, file (up to 9.5 MB) or url, and either
 * entity_table + entity_id (the record it belongs to) or company + key_kind + key_value (filed by
 * number; tied to the record with that number when there is one).
 */
export async function POST(request: Request) {
  return handle(async () => {
    const user = await requirePermission("edit");
    const form = await request.formData().catch(() => null);
    if (!form) throw new UserError("The upload could not be read. Files must be under 9.5 MB; for bigger ones paste a Drive link.");
    const doc = await proofFrom(form);
    if (!doc) throw new UserError("Choose a file or paste a link.");
    const entityTable = String(form.get("entity_table") ?? "").trim();
    const entityId = String(form.get("entity_id") ?? "").trim();

    const id = await withUser(user.email, async (c) => {
      if (entityTable) {
        const def = MODULE_BY_TABLE.get(entityTable);
        if (!def || !/^\d+$/.test(entityId)) throw new UserError("Unknown record to attach to.");
        const { rows } = await c.query<{ r: Record<string, unknown> }>(`SELECT to_jsonb(t) AS r FROM ${def.table} t WHERE id = $1`, [entityId]);
        if (!rows[0]) throw new UserError(`This ${def.singular} does not exist any more.`);
        const r = rows[0].r;
        return addDocument(c, { company: String(r.company_code), entityTable, entityId: Number(entityId), ...docKeyOf(def, r), ...doc });
      }
      const company = String(form.get("company") ?? "").trim();
      if (!company) throw new UserError("Company is required: pick LASER, GMD or DAILMER.");
      const ok = await c.query("SELECT 1 FROM companies WHERE code = $1", [company]);
      if (!ok.rowCount) throw new UserError(`Company "${company}" is not in M1.`);
      const kind = String(form.get("key_kind") ?? "").trim() as (typeof KEY_KINDS)[number];
      if (!KEY_KINDS.includes(kind)) throw new UserError("Choose what number the document is filed under.");
      const rawValue = String(form.get("key_value") ?? "");
      const value =
        kind === "licence" || kind === "arn" || kind === "be" || kind === "sb" || kind === "scrip"
          ? normaliseKey(kind, rawValue)
          : rawValue.trim() || null;
      if (!value) throw new UserError("Enter the number the document belongs to.");
      // Tie it to the record carrying that number, when there is exactly one.
      const def = MODULES.find((m) => m.docKey?.kind === kind && m.key.fields[0] === m.docKey.field);
      let entity: { table: string; id: number | null } = { table: "unlinked", id: null };
      if (def) {
        const { rows } = await c.query<{ id: string }>(`SELECT id FROM ${def.table} WHERE ${def.docKey!.field} = $1 AND company_code = $2 LIMIT 2`, [value, company]);
        if (rows.length === 1) entity = { table: def.table, id: Number(rows[0].id) };
      }
      return addDocument(c, { company, entityTable: entity.table, entityId: entity.id, keyKind: kind, keyValue: value, ...doc });
    });
    return Response.json({ id }, { status: 201 });
  });
}
