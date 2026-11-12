import { respond } from "@/lib/fetch/http";
import { csvToRows, FetchInputError, ingest, recordFailedRun, requireCompany, requireDataset } from "@/lib/fetch/ingest";

export const maxDuration = 120;

/** A portal report downloaded by hand: POST /api/fetch/upload?dataset=...&company=... with the CSV as the body. */
export async function POST(request: Request) {
  return respond(async () => {
    const url = new URL(request.url);
    const dataset = requireDataset(url.searchParams.get("dataset"));
    const company = await requireCompany(url.searchParams.get("company"));
    const text = await request.text();
    try {
      const rows = csvToRows(dataset, text);
      return await ingest({ dataset: dataset.key, company, rows, source: "manual-upload" });
    } catch (err) {
      // A file that could not be read is a failed fetch too: it belongs in the log.
      if (err instanceof FetchInputError) {
        await recordFailedRun({ dataset: dataset.key, company, error: `Upload rejected: ${err.message}`, source: "manual-upload" });
      }
      throw err;
    }
  });
}
