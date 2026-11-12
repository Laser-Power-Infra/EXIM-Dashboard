import { getReportsForArea, type ReportArea } from "@/lib/reports";

/**
 * "Related Power BI reports" for one dashboard area. Draws nothing until at
 * least one report of that area has its link added on /reports.
 */
export async function ReportLinks({ area }: { area: ReportArea }) {
  const reports = await getReportsForArea(area);
  if (reports.length === 0) return null;
  return (
    <section
      aria-label="Related Power BI reports"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
    >
      <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">
        Related Power BI reports
      </span>
      {reports.map((r) => (
        <a
          key={r.key}
          href={r.url}
          target="_blank"
          rel="noopener noreferrer"
          title={r.covers || undefined}
          className="text-blue-700 hover:underline"
        >
          {r.name}
        </a>
      ))}
    </section>
  );
}
