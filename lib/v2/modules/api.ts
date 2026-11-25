import { ForbiddenError } from "@/lib/v2/roles";
import { friendlyDbError } from "@/lib/v2/tx";
import { moduleDef, type ModuleDef, type SectionDef } from "./defs";
import { UserError, type ProofDoc } from "./save";

/** Shared bits of the module route handlers. */

export class NotFound extends Error {}

/** Runs a handler; every error becomes JSON the forms show (403 for a missing role). */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ForbiddenError) return Response.json({ error: err.message }, { status: 403 });
    if (err instanceof NotFound) return Response.json({ error: err.message }, { status: 404 });
    if (err instanceof UserError) return Response.json({ error: err.message, existing: err.existing ?? null }, { status: 400 });
    if ((err as { code?: string })?.code) return Response.json({ error: friendlyDbError(err) }, { status: 400 });
    console.error(err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export function moduleOr404(slug: string): ModuleDef {
  const def = moduleDef(slug);
  if (!def) throw new NotFound(`There is no module "${slug}".`);
  return def;
}

export function sectionOr404(def: ModuleDef, key: string): SectionDef {
  const s = def.sections.find((x) => x.key === key);
  if (!s) throw new NotFound(`The ${def.singular} has no "${key}" lines.`);
  return s;
}

export function idOr404(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new NotFound(`"${raw}" is not a record id.`);
  return Number(raw);
}

/** A JSON body, or a multipart form with a "data" JSON field and an optional proof document. */
export async function readBody(request: Request): Promise<{ data: Record<string, unknown>; proof: ProofDoc | null }> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => {
      throw new UserError("The upload could not be read. Files must be under 9.5 MB; for bigger ones paste a Drive link.");
    });
    const data = JSON.parse(String(form.get("data") ?? "{}")) as Record<string, unknown>;
    return { data, proof: await proofFrom(form) };
  }
  const data = await request.json().catch(() => undefined);
  if (!data || typeof data !== "object") throw new UserError("The request body is not valid JSON.");
  return { data: data as Record<string, unknown>, proof: null };
}

/** doc_type + (file or url) + title from a form, or null when no document was given. */
export async function proofFrom(form: FormData): Promise<ProofDoc | null> {
  const file = form.get("file");
  const url = String(form.get("url") ?? "").trim();
  const hasFile = file instanceof File && file.size > 0;
  if (!hasFile && !url) return null;
  return {
    doc_type: String(form.get("doc_type") ?? "").trim(),
    title: String(form.get("title") ?? "").trim(),
    url: url || null,
    file: hasFile ? { name: (file as File).name, type: (file as File).type, bytes: Buffer.from(await (file as File).arrayBuffer()) } : null,
  };
}
