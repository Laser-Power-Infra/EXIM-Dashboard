import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { ErpFeedActions } from "@/components/erp-feed-actions";
import { Shell } from "@/components/shell";
import { EditFieldset, EditOnly } from "@/components/can-edit";
import { EXPIRY_WINDOW_DAYS, expiryWatch, exportChain, importChain, type ChainTable } from "@/lib/erp/chains";
import { FEEDS, feedByKey, type FeedDef } from "@/lib/erp/feeds";
import { getFeedStates, type FeedState } from "@/lib/erp/store";
import { formatIst } from "@/lib/format";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";

export const dynamic = "force-dynamic";

const n = (count: number) => count.toLocaleString("en-IN");
/** "Goods receipt notes (GRN)" inside a sentence: only the first letter drops. */
const inSentence = (label: string) => label[0].toLowerCase() + label.slice(1);

function FeedCard({
  feed,
  state,
  flash,
}: {
  feed: FeedDef;
  state: FeedState | undefined;
  flash: { kind: "saved" | "cleared" | "error"; text: string } | null;
}) {
  const source = state?.source_url ?? "";
  const loaded = !!state?.last_sync;
  return (
    <section
      id={feed.key}
      aria-labelledby={`feed-${feed.key}`}
      className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4"
    >
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 id={`feed-${feed.key}`} className="text-base font-semibold">
            <Link href={`/erp/${feed.key}`} className="hover:underline">
              {feed.label}
            </Link>
          </h3>
          <span className="text-xs text-slate-500">From: {feed.origin}</span>
        </div>
        <p className="text-sm text-slate-600">{feed.about}</p>
      </div>

      <p className="text-sm tabular-nums text-slate-700">
        {loaded ? (
          <>
            <span className="font-semibold">{n(state!.row_count)}</span> {state!.row_count === 1 ? "row" : "rows"} ·
            loaded {formatIst(state!.last_sync!)}
          </>
        ) : (
          <span className="text-slate-500">
            {source ? "Link saved, nothing loaded yet." : "Waiting for the ERP feed. No link saved and nothing loaded yet."}
          </span>
        )}
      </p>

      {state?.error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          The last load failed. {state.error}
          {loaded ? " The rows shown are from the load before it." : ""}
        </p>
      )}
      {state?.warning && !state.error && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{state.warning}</p>
      )}

      <EditFieldset>
      <form action="/api/erp/source" method="post" className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="feed" value={feed.key} />
        <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
          Google Sheet or CSV link for {inSentence(feed.label)}
          <input
            name="source_url"
            type="url"
            required
            defaultValue={source}
            placeholder="https://docs.google.com/spreadsheets/d/…"
            className="h-9 rounded-md border border-slate-300 px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500"
          />
        </label>
        <button
          type="submit"
          name="intent"
          value="save"
          className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium hover:bg-slate-50"
        >
          Save link and load
        </button>
        {source && (
          <button
            type="submit"
            name="intent"
            value="clear"
            formNoValidate
            className="h-9 rounded-md px-2 text-sm text-slate-600 hover:underline"
          >
            Clear link
          </button>
        )}
      </form>
      </EditFieldset>
      {flash && (
        <p
          role={flash.kind === "error" ? "alert" : "status"}
          className={`text-sm ${flash.kind === "error" ? "text-red-700" : "text-green-700"}`}
        >
          {flash.text}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <EditOnly>
          <ErpFeedActions feed={feed.key} label={feed.label} hasSource={!!source} />
        </EditOnly>
        <a
          href={`/api/erp/${feed.key}/template`}
          download
          className="ml-auto text-sm text-blue-700 hover:underline"
        >
          Download template CSV
        </a>
        <Link href={`/erp/${feed.key}`} className="text-sm text-blue-700 hover:underline">
          View rows
        </Link>
      </div>
    </section>
  );
}

function Chain({
  id,
  title,
  about,
  waiting,
  empty,
  table,
  noun,
  company,
}: {
  id: string;
  title: string;
  about: string;
  /** Shown while the feeds this view needs have not arrived. */
  waiting: string | null;
  /** Shown instead of an empty table. */
  empty: string;
  table: ChainTable;
  noun: string;
  company: string;
}) {
  return (
    <section aria-labelledby={id} className="flex shrink-0 flex-col gap-2">
      <div>
        <h2 id={id} className="text-lg font-semibold tracking-tight">
          {title}
        </h2>
        <p className="text-sm text-slate-500">{about}</p>
      </div>
      {waiting && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{waiting}</p>
      )}
      {table.rows.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-white px-3 py-6 text-center text-sm text-slate-500">
          {empty}
        </p>
      ) : (
        // The table scrolls inside its own box, so three of them fit on one page.
        <div className="flex h-[32rem] flex-col">
          <DataTable
            key={`${id}:${company}`}
            columns={table.columns}
            rows={table.rows}
            exportName={`exim-erp-${id}`}
            noun={noun}
          />
        </div>
      )}
    </section>
  );
}

export default async function ErpPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; cleared?: string; error?: string; why?: string }>;
}) {
  const { saved, cleared, error, why } = await searchParams;
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const [states, imports, exports, expiring] = await Promise.all([
    getFeedStates(),
    importChain(company),
    exportChain(company),
    expiryWatch(company),
  ]);

  const who = company === ALL_COMPANIES ? "" : ` of ${company}`;
  /** Names of the feeds, among these, that hold no rows yet. */
  const missing = (...keys: string[]) =>
    keys
      .filter((k) => (states.get(k)?.row_count ?? 0) === 0)
      .map((k) => inSentence(feedByKey(k)!.label));
  const waitingFor = (names: string[]) => `Waiting for the ERP feed (${names.join(", ")}).`;

  const importsMissing = missing("import-pos", "grn", "payments");
  const exportsMissing = missing("export-contracts", "export-invoices", "receipts");
  const expiryMissing = missing("lc", "bg");

  const flashFor = (feed: FeedDef) =>
    saved === feed.key
      ? states.get(feed.key)?.error
        ? { kind: "error" as const, text: "Link saved, but it could not be loaded. See the reason above." }
        : { kind: "saved" as const, text: "Link saved and loaded." }
      : cleared === feed.key
        ? { kind: "cleared" as const, text: "Link cleared. Rows already loaded stay until the next load." }
        : error === feed.key
          ? { kind: "error" as const, text: `Link not saved. ${why ?? "Check the link and try again."}` }
          : null;

  const connected = FEEDS.filter((f) => states.get(f.key)?.source_url).length;

  return (
    <Shell active="erp">
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pr-1">
        <div className="shrink-0">
          <h1 className="text-xl font-semibold tracking-tight">ERP, payments, LC and BG</h1>
          <p className="max-w-4xl text-sm text-slate-500">
            Contracts, purchase orders, GRN, payments, LCs and BGs come from the ERP side as one Google Sheet tab or
            CSV per dataset. Paste each link once; it is re-read on every sync. {connected} of {FEEDS.length} feeds
            have a link. The note asking for these feeds is in <code>docs/erp-feed-request.md</code>.
          </p>
          {error === "unknown" && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {why}
            </p>
          )}
        </div>

        <section aria-labelledby="feeds" className="flex shrink-0 flex-col gap-2">
          <h2 id="feeds" className="text-lg font-semibold tracking-tight">
            Feeds
          </h2>
          <div className="grid gap-3 xl:grid-cols-2">
            {FEEDS.map((feed) => (
              <FeedCard key={feed.key} feed={feed} state={states.get(feed.key)} flash={flashFor(feed)} />
            ))}
          </div>
        </section>

        <Chain
          id="imports"
          title="Imports: purchase order to payment"
          about="One row per purchase order: its LC, bills of entry, GRN and payments. Outstanding is the PO value less the payments made."
          waiting={
            importsMissing.length === 0
              ? null
              : `${waitingFor(importsMissing)} ${n(imports.sheetBills)} bills of entry${who} in the sheet name ${n(imports.sheetPos)} purchase orders. They are listed below and will pick up PO value, GRN and payments once the feed arrives.`
          }
          empty={
            importsMissing.length === 0
              ? `No purchase order${who} in the ERP feeds or the bill of entry register.`
              : `No bill of entry${who} in the sheet names a purchase order, so there is nothing to list until the feed arrives.`
          }
          table={imports}
          noun="purchase orders"
          company={company}
        />

        <Chain
          id="exports"
          title="Exports: contract to receipt"
          about="One row per contract: its invoices, shipping bills and payments received. Outstanding is the contract value less the receipts."
          waiting={
            exportsMissing.length === 0
              ? null
              : `${waitingFor(exportsMissing)} ${n(exports.sheetBills)} shipping bills${who} in the sheet name ${n(exports.sheetContracts)} contracts. They are listed below and will pick up contract value, invoices and receipts once the feed arrives.`
          }
          empty={
            exportsMissing.length === 0
              ? `No contract${who} in the ERP feeds or the shipping bill vs contract tab.`
              : `No shipping bill${who} in the sheet names a contract, so there is nothing to list until the feed arrives.`
          }
          table={exports}
          noun="contracts"
          company={company}
        />

        <Chain
          id="expiring"
          title="LC and BG expiring or expired"
          about={`LCs and BGs that expire within ${EXPIRY_WINDOW_DAYS} days, or are past expiry and not yet retired or closed. Longest overdue first.`}
          waiting={
            expiryMissing.length === 0
              ? null
              : `${waitingFor(expiryMissing)} ${n(expiring.sheetBills)} bills of entry${who} in the sheet carry an LC number (${n(expiring.sheetLcs)} LCs) and will link to the LC list once it arrives.`
          }
          empty={
            expiryMissing.length === 2
              ? "Nothing to watch yet: no LC or BG has been loaded."
              : `No LC or BG${who} expires within ${EXPIRY_WINDOW_DAYS} days, and none is past expiry and still open.`
          }
          table={expiring}
          noun="LCs and BGs"
          company={company}
        />
      </div>
    </Shell>
  );
}
