import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";
import { statusLists } from "@/lib/v2/masters/store";

export const dynamic = "force-dynamic";

const LIST_NAMES: Record<string, string> = {
  application: "DGFT application",
  aa: "Advance Authorisation",
  epcg: "EPCG",
  invalidation: "Invalidation letter",
  be: "Bill of entry",
  sb: "Shipping bill",
  drawback: "Drawback",
  rodtep: "RoDTEP",
  meis: "MEIS",
  brc: "BRC realisation",
  deficiency: "DGFT deficiency",
  aeo: "AEO",
  ce_certificate: "CE certificate",
  closure: "Closure (EODC / redemption)",
};

export default async function StatusesPage({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const [ctx, lists] = await Promise.all([pageContext(edit), statusLists()]);
  return (
    <Shell active="masters:statuses">
      <MasterPageFrame
        title="M8 Status lists"
        subtitle="One dropdown per status field, in life-cycle order. A record moves forward to a status only with its proof document attached; a final status cannot be left."
        done={done}
      >
        <section className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">
            Life-cycles <span className="font-normal text-slate-500">· {lists.length} lists</span>
          </h2>
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {lists.map((l) => (
              <div key={l.list_key} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <div className="text-sm font-medium">
                  {LIST_NAMES[l.list_key] ?? l.list_key} <span className="font-mono text-xs text-slate-500">({l.list_key})</span>
                </div>
                <ol className="mt-1 flex flex-wrap items-center gap-1 text-xs">
                  {l.steps.map((s, i) => (
                    <li key={s.value} className="flex items-center gap-1">
                      {i > 0 && <span aria-hidden className="text-slate-400">→</span>}
                      <span
                        title={s.proof_doc_type ? `Needs: ${s.proof_doc_type.replace(/_/g, " ")}` : undefined}
                        className={`rounded px-1.5 py-0.5 ${s.is_final ? "bg-slate-700 text-white" : "bg-slate-100 text-slate-700"}`}
                      >
                        {s.value}
                        {s.proof_doc_type && <span className="ml-1 text-[10px] opacity-75">(needs {s.proof_doc_type.replace(/_/g, " ")})</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500">Dark = final status. &ldquo;needs …&rdquo; = the proof document a record must have attached to move to that status.</p>
        </section>
        <MasterSection master="statuses" ctx={ctx} intro="Every status of every list. Filter the List column to see one life-cycle; Order sets its place." />
      </MasterPageFrame>
    </Shell>
  );
}
