import Link from "next/link";
import { notFound } from "next/navigation";
import { EditOnly } from "@/components/can-edit";
import { Shell } from "@/components/shell";
import { ReviewDecision } from "@/components/v2/feeds/actions";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/format";
import { can, currentUser } from "@/lib/v2/roles";
import { REVIEW_TABLES, type ReviewRow } from "@/lib/v2/feeds/review";

export const dynamic = "force-dynamic";

/** One difference from the review list, with Accept / Reject. */
export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const pool = await db();
  const { rows } = await pool.query<ReviewRow>("SELECT * FROM feed_review WHERE id = $1", [id]);
  const r = rows[0];
  if (!r) notFound();
  const user = await currentUser();
  const t = REVIEW_TABLES[r.entity_table];
  const href = t && r.entity_id ? t.href(Number(r.entity_id)) : null;

  return (
    <Shell active="feeds">
      <div>
        <Link href="/feeds?view=review" className="text-sm text-blue-700 hover:underline">
          ← Review list
        </Link>
        <h1 className="text-xl font-semibold tracking-tight">
          {t?.label ?? r.entity_table} {r.key_value}: {r.field}
        </h1>
        <p className="text-sm text-slate-500">
          Found by the {r.feed.toUpperCase()} feed on {formatIst(r.found_at)}
          {r.company_code ? ` for ${r.company_code}` : ""}.{" "}
          {href && (
            <Link href={href} className="text-blue-700 hover:underline">
              Open the record
            </Link>
          )}
        </p>
      </div>
      <dl className="grid max-w-2xl grid-cols-[10rem_1fr] gap-x-4 gap-y-2 rounded-md border border-slate-200 bg-white p-4 text-sm">
        <dt className="text-slate-500">Value in the app</dt>
        <dd className="font-medium">{r.app_value ?? "(blank)"}</dd>
        <dt className="text-slate-500">Fetched value</dt>
        <dd className="font-medium">{r.fetched_value ?? "(blank)"}</dd>
        <dt className="text-slate-500">Decision</dt>
        <dd>{r.decision ? `${r.decision} by ${r.decided_by} on ${r.decided_at ? formatIst(r.decided_at) : ""}` : "Open"}</dd>
      </dl>
      {!r.decision && (
        <EditOnly>
          {can(user, "check") ? (
            <ReviewDecision id={Number(r.id)} />
          ) : (
            <p className="text-sm text-slate-500">Accepting or rejecting needs the Checker or Approver role.</p>
          )}
        </EditOnly>
      )}
    </Shell>
  );
}
