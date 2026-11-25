import { db } from "@/lib/db";
import { requirePermission } from "@/lib/v2/roles";
import { handle, idOr404, NotFound } from "@/lib/v2/modules/api";

type Context = { params: Promise<{ id: string }> };

/** Downloads an uploaded document, or sends the browser to its link. Signed-in people only. */
export async function GET(request: Request, { params }: Context) {
  return handle(async () => {
    const id = idOr404((await params).id);
    await requirePermission("view");
    const pool = await db();
    const { rows } = await pool.query<{ content: Buffer | null; url: string | null; file_name: string | null; mime_type: string | null }>(
      "SELECT content, url, file_name, mime_type FROM documents WHERE id = $1",
      [id],
    );
    const d = rows[0];
    if (!d) throw new NotFound("This document does not exist any more.");
    if (!d.content) {
      if (d.url) return Response.redirect(d.url, 302);
      throw new NotFound("This document has no file.");
    }
    const name = (d.file_name || `document-${id}`).replace(/["\r\n]/g, "");
    // Only PDFs and pictures open in the browser; anything else (HTML included) is downloaded.
    const viewable = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/.test(d.mime_type ?? "");
    const inline = viewable && new URL(request.url).searchParams.get("download") !== "1";
    return new Response(new Uint8Array(d.content), {
      headers: {
        "Content-Type": viewable ? d.mime_type! : "application/octet-stream",
        "Content-Length": String(d.content.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "sandbox",
      },
    });
  });
}
