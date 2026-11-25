import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { ReportLinks } from "@/components/report-links";
import { Shell } from "@/components/shell";
import { EditFieldset } from "@/components/can-edit";
import { APPLICATION_FOLDER_KEY, getSetting } from "@/lib/documents";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { loadTab } from "@/lib/records";
import { isUrl } from "@/lib/values";

export const dynamic = "force-dynamic";

const HAS_LINK = "Folder linked";
const NO_LINK = "No folder link";
const PARENT_TEXT = "Open the APPLICATION NUMBER folder";

const COLUMNS: TableColumn[] = [
  { name: "Licence no", keyKind: "licence" },
  { name: "ARN", keyKind: "arn" },
  { name: "File no" },
  { name: "Scheme", status: true },
  { name: "Company", status: true },
  { name: "Current status", status: true },
  { name: "Folder link status", status: true },
  { name: "Folder link" },
  { name: "Where to look instead", hrefColumn: 9 },
  { name: "Parent folder address", hidden: true },
];

export default async function DocumentCoveragePage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; cleared?: string; error?: string }>;
}) {
  const { saved, cleared, error } = await searchParams;
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const [tab, parentFolder] = await Promise.all([
    loadTab("all-application", company),
    getSetting(APPLICATION_FOLDER_KEY),
  ]);

  const rows = tab.records.map((r) => {
    const link = r.get("LINK OF FILE").trim();
    const has = isUrl(link);
    return [
      r.get("ADVANCE LICENSE NO"),
      r.get("APPLICATION NUMBER"),
      r.get("FILE NUMBER"),
      r.get("TYPE OF SCHEME"),
      r.company ?? "",
      r.get("CURRENT STATUS"),
      has ? HAS_LINK : NO_LINK,
      has ? link : "",
      !has && parentFolder ? PARENT_TEXT : "",
      parentFolder,
    ];
  });
  const withLink = rows.filter((r) => r[6] === HAS_LINK).length;
  const without = rows.length - withLink;
  const whose =
    company === ALL_COMPANIES ? "all companies" : (companies.find((c) => c.code === company)?.name ?? company);

  return (
    <Shell active="reports">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Licence and application documents</h1>
        <p className="text-sm text-slate-500">
          {rows.length === 0
            ? `No applications are recorded for ${whose}.`
            : `${withLink} of ${rows.length} applications of ${whose} have a Drive folder link, ${without} do not.`}{" "}
          The link comes from the “LINK OF FILE” column of the ALL APPLICATION sheet tab.{" "}
          <Link href="/reports" className="text-blue-700 hover:underline">
            Back to Power BI reports
          </Link>
        </p>
      </div>

      <ReportLinks area="Licences and applications" />

      <EditFieldset>
      <form
        action="/api/reports/settings"
        method="post"
        className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3"
      >
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
          Link of the “APPLICATION NUMBER” Drive folder (one sub-folder per ARN)
          <input
            name="url"
            type="text"
            inputMode="url"
            defaultValue={parentFolder}
            placeholder="https://drive.google.com/drive/folders/…"
            maxLength={2000}
            autoComplete="off"
            className="h-9 rounded-md border border-slate-300 px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500"
          />
        </label>
        <button
          type="submit"
          className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800"
        >
          Save
        </button>
        {parentFolder && (
          <a
            href={parentFolder}
            target="_blank"
            rel="noopener noreferrer"
            className="pb-2 text-sm text-blue-700 hover:underline"
          >
            {PARENT_TEXT}
          </a>
        )}
        {saved && (
          <span role="status" className="pb-2 text-sm text-green-700">
            Folder link saved
          </span>
        )}
        {cleared && (
          <span role="status" className="pb-2 text-sm text-green-700">
            Folder link removed
          </span>
        )}
        {error && (
          <span role="alert" className="w-full text-sm text-red-700">
            Not saved. The link must be a full address starting with https:// and without spaces.
            The previous link is unchanged.
          </span>
        )}
        {!parentFolder && !error && (
          <span className="w-full text-xs text-slate-500">
            Not set yet. Once it is saved, every application without a folder link of its own shows
            “{PARENT_TEXT}”.
          </span>
        )}
      </form>
      </EditFieldset>

      <DataTable
        key={company}
        columns={COLUMNS}
        rows={rows}
        exportName="exim-application-documents"
        noun="applications"
      />
    </Shell>
  );
}
