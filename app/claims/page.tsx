import Link from "next/link";
import { DataTable, type TableColumn } from "@/components/data-table";
import { Shell } from "@/components/shell";
import {
  ALL_YEARS,
  BRC_DUE_AMOUNT,
  EXPIRY_WARNING_DAYS,
  UNKNOWN_FY,
  computeClaims,
  filterByYear,
  formatDate,
  fyLabel,
  totalsOf,
  yearSummary,
  type ClaimBase,
  type RodtepScrip,
} from "@/lib/claims";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { loadTab } from "@/lib/records";

export const dynamic = "force-dynamic";

const count = (n: number) => n.toLocaleString("en-IN");
const money = (n: number | null) =>
  n === null ? "" : n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const yearHref = (fy: string) => (fy === ALL_YEARS ? "/claims" : `/claims?fy=${fy}`);

/** The columns every per-shipping-bill table starts with. */
const BILL_COLUMNS: TableColumn[] = [
  { name: "Shipping bill no", keyKind: "sb" },
  { name: "Shipping bill date" },
  { name: "Financial year" },
  { name: "Company" },
  { name: "Consignee" },
];
const billCells = (c: ClaimBase): string[] => [
  c.sbNo,
  formatDate(c.date, c.dateText),
  c.fy === UNKNOWN_FY ? "Date missing" : c.fy,
  c.company ?? "",
  c.consignee,
];
const byDate = (a: ClaimBase, b: ClaimBase) => (b.date ?? 0) - (a.date ?? 0);

const scripStatus = (s: RodtepScrip): string =>
  s.state === "expired"
    ? "Expired"
    : s.state === "expiring"
      ? `Expires within ${EXPIRY_WARNING_DAYS} days`
      : s.state === "valid"
        ? "Valid"
        : "Expiry date missing";

function Stat({
  href,
  label,
  value,
  amount,
  rule,
  tone = "plain",
}: {
  href: string;
  label: string;
  value: string;
  amount?: string;
  rule: string;
  tone?: "plain" | "warn";
}) {
  return (
    <a
      href={href}
      className={`block rounded-lg border px-4 py-3 hover:border-blue-400 ${
        tone === "warn" ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"
      }`}
    >
      <dt className="text-xs font-semibold text-slate-600">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <span className="text-2xl font-semibold tabular-nums tracking-tight">{value}</span>
        {amount && <span className="text-sm font-medium tabular-nums text-slate-700">{amount}</span>}
      </dd>
      <dd className="mt-1 text-xs leading-snug text-slate-500">{rule}</dd>
    </a>
  );
}

function Section({
  id,
  title,
  rule,
  children,
}: {
  id: string;
  title: string;
  rule: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-2">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      <p className="mb-2 max-w-4xl text-sm text-slate-500">{rule}</p>
      {children}
    </section>
  );
}

/** A table that takes the height of its rows, up to a limit, inside the scrolling page. */
const Table = ({ children }: { children: React.ReactNode }) => (
  <div className="flex max-h-[34rem] flex-col">{children}</div>
);

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="rounded-lg border border-slate-200 bg-white px-4 py-6 text-sm text-slate-500">
    {children}
  </p>
);

export default async function ClaimsPage({
  searchParams,
}: {
  searchParams: Promise<{ fy?: string | string[] }>;
}) {
  const { fy: fyParam } = await searchParams;
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const [shippingBill, rodtep, meis, brcStatus, eBrc] = await Promise.all(
    ["shipping-bill", "rodtep-vs-sb", "meis-recvd", "brc-status", "e-brc"].map((key) =>
      loadTab(key, company),
    ),
  );

  const all = computeClaims(
    {
      shippingBill: shippingBill.records,
      rodtep: rodtep.records,
      meis: meis.records,
      brcStatus: brcStatus.records,
      eBrc: eBrc.records,
    },
    Date.now(),
  );
  const years = yearSummary(all);
  const asked = Array.isArray(fyParam) ? fyParam[0] : fyParam;
  const fy = asked && years.some((y) => y.fy === asked) ? asked : ALL_YEARS;
  const unknownYear = asked !== undefined && asked !== ALL_YEARS && fy === ALL_YEARS;

  const claims = filterByYear(all, fy);
  const totals = totalsOf(claims);
  const companyName =
    company === ALL_COMPANIES ? "all companies" : (companies.find((c) => c.code === company)?.name ?? company);
  const scope = `${fy === ALL_YEARS ? "all years" : fy === UNKNOWN_FY ? "shipping bills with no date" : `FY ${fy}`}, ${companyName}`;
  const tableKey = `${company}:${fy}`;

  const drawbackPending = claims.drawback.filter((d) => d.group === "pending").sort(byDate);
  const sourceMissing = claims.drawback.filter((d) => d.group === "source-missing").sort(byDate);

  const chip = (value: string, label: string, n: number) => (
    <Link
      key={value}
      href={yearHref(value)}
      aria-current={fy === value ? "page" : undefined}
      className={`rounded-md border px-2 py-1 text-xs tabular-nums ${
        fy === value
          ? "border-blue-600 bg-blue-50 font-semibold text-blue-800"
          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      {label} <span className="text-slate-400">{count(n)}</span>
    </Link>
  );

  return (
    <Shell active="claims">
      <div className="-m-4 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Claims pending</h1>
          <p className="text-sm text-slate-500">
            Duty drawback, RoDTEP, MEIS and BRC still open, per shipping bill. Showing {scope}. The
            financial year (April to March) comes from the shipping bill date.
          </p>
          {unknownYear && (
            <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              No shipping bill falls in “{asked}”, so all years are shown.
            </p>
          )}
        </div>

        <nav aria-label="Financial year" className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-semibold text-slate-600">Financial year</span>
          {chip(ALL_YEARS, "All years", all.bills.length)}
          {years.map((y) => chip(y.fy, y.fy === UNKNOWN_FY ? "Date missing" : y.fy, y.bills))}
          <span className="ml-1 text-xs text-slate-400">number = shipping bills</span>
        </nav>

        <dl className="grid shrink-0 grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-6">
          <Stat
            href="#drawback"
            label="Drawback pending"
            value={count(totals.drawback.count)}
            amount={inr(totals.drawback.amount)}
            rule="Shipping bills with a drawback amount. The sheet records no receipt, so each stays pending."
          />
          <Stat
            href="#source-missing"
            label="Drawback source missing"
            value={count(totals.sourceMissing.count)}
            rule="Shipping bills with #REF! or another sheet error in a drawback cell. Kept out of the totals."
            tone={totals.sourceMissing.count > 0 ? "warn" : "plain"}
          />
          <Stat
            href="#rodtep"
            label="RoDTEP without scrip"
            value={count(totals.rodtepPending.count)}
            amount={
              totals.rodtepPending.count === 0
                ? undefined
                : totals.rodtepPending.amount > 0
                  ? `${inr(totals.rodtepPending.amount)}${
                      totals.rodtepPending.withoutAmount > 0
                        ? ` + ${count(totals.rodtepPending.withoutAmount)} with no amount`
                        : ""
                    }`
                  : "amount not in sheet"
            }
            rule="Shipping bills with a RoDTEP amount, or marked YES, and no scrip number."
          />
          <Stat
            href="#scrips"
            label="RoDTEP scrip balance"
            value={count(totals.scrips.count)}
            amount={inr(totals.scrips.balance)}
            rule={`Scrips where total minus utilised is above zero. ${count(
              totals.scrips.expired,
            )} expired, ${count(totals.scrips.expiring)} expiring within ${EXPIRY_WARNING_DAYS} days (${inr(
              totals.scrips.atRiskBalance,
            )}).`}
            tone={totals.scrips.expired + totals.scrips.expiring > 0 ? "warn" : "plain"}
          />
          <Stat
            href="#meis"
            label="MEIS pending"
            value={count(totals.meis.count)}
            amount={
              totals.meis.count === 0
                ? undefined
                : totals.meis.dutyCredit > 0
                  ? inr(totals.meis.dutyCredit)
                  : "amount not in sheet"
            }
            rule="MEIS applicable YES with no scrip number and no payment recorded."
          />
          <Stat
            href="#brc"
            label="BRC not realised"
            value={count(totals.brc.count)}
            amount={
              totals.brc.dueByCurrency.length > 0
                ? `due ${totals.brc.dueByCurrency.map(([cur, n]) => `${cur} ${money(n)}`).join(", ")}`
                : undefined
            }
            rule={`${count(totals.brc.noBrc)} with no BRC (${count(
              totals.brc.overdue,
            )} past the realisation date), ${count(totals.brc.dueCount)} with a due amount.`}
          />
        </dl>

        <Section
          id="years"
          title="Year by year"
          rule="Counts of shipping bills for the company picked in the header, in every financial year the data holds. Open a year to filter the page."
        >
          <Table>
            <DataTable
              key={`years:${company}`}
              columns={[
                { name: "Financial year", hrefColumn: 7 },
                { name: "Shipping bills" },
                { name: "Drawback pending" },
                { name: "Drawback source missing" },
                { name: "RoDTEP pending" },
                { name: "MEIS pending" },
                { name: "BRC pending" },
                { name: "href", hidden: true },
              ]}
              rows={years.map((y) => [
                y.fy === UNKNOWN_FY ? "Date missing" : y.fy,
                String(y.bills),
                String(y.drawback),
                String(y.sourceMissing),
                String(y.rodtep),
                String(y.meis),
                String(y.brc),
                yearHref(y.fy),
              ])}
              exportName="exim-claims-by-year"
              noun="financial years"
            />
          </Table>
        </Section>

        <Section
          id="drawback"
          title={`Duty drawback pending · ${plural(drawbackPending.length, "shipping bill")} · ${inr(totals.drawback.amount)}`}
          rule={
            <>
              From the <Link href="/t/shipping-bill" className="text-blue-700 hover:underline">Shipping bill</Link>{" "}
              tab. A shipping bill is listed when TOTAL DBK-INR is above zero (else DBK+STR (INR), else the
              sum of its item drawback amounts, unless that sum is as large as the FOB value). The sheet has no column for the drawback received or its
              scroll number, so none can be marked received yet.
            </>
          }
        >
          {drawbackPending.length === 0 ? (
            <Empty>No shipping bill of {scope} carries a drawback amount.</Empty>
          ) : (
            <Table>
              <DataTable
                key={`dbk:${tableKey}`}
                columns={[
                  ...BILL_COLUMNS,
                  { name: "FOB value (INR)" },
                  { name: "Drawback claimed (INR)" },
                  { name: "Amount read from", status: true },
                  { name: "Sheet rows" },
                ]}
                rows={drawbackPending.map((d) => [
                  ...billCells(d),
                  money(d.fobInr),
                  money(d.amount),
                  d.amountFrom,
                  d.sheetRows.join(", "),
                ])}
                exportName="exim-drawback-pending"
                noun="shipping bills"
              />
            </Table>
          )}
        </Section>

        <Section
          id="source-missing"
          title={`Source missing in sheet · ${plural(sourceMissing.length, "shipping bill")}`}
          rule="Shipping bills where a drawback cell holds #REF! (or another sheet error) because the tab it was read from was deleted. An error is never read as an amount or as received: these bills are not in the pending count or total above, and need rebuilding from ICEGATE. “Amount still readable” comes only from the cells that still hold a number."
        >
          {sourceMissing.length === 0 ? (
            <Empty>No drawback cell of {scope} holds a sheet error.</Empty>
          ) : (
            <Table>
              <DataTable
                key={`missing:${tableKey}`}
                columns={[
                  ...BILL_COLUMNS,
                  { name: "Status", status: true },
                  { name: "Columns with errors" },
                  { name: "Sheet rows with errors" },
                  { name: "Amount still readable (INR)" },
                ]}
                rows={sourceMissing.map((d) => [
                  ...billCells(d),
                  "Source missing in sheet",
                  d.brokenColumns.join(", "),
                  d.sheetRows.join(", "),
                  money(d.amount),
                ])}
                exportName="exim-drawback-source-missing"
                noun="shipping bills"
              />
            </Table>
          )}
        </Section>

        <Section
          id="rodtep"
          title={`RoDTEP pending, no scrip · ${plural(claims.rodtepPending.length, "shipping bill")}`}
          rule={
            <>
              A shipping bill is listed when the{" "}
              <Link href="/t/rodtep-vs-sb" className="text-blue-700 hover:underline">RoDTEP vs SB</Link> tab
              gives it a RoDTEP amount but no scrip number, or when the Shipping bill tab marks it for RoDTEP
              (column RODTEPN is YES or an amount) and the RoDTEP tab does not list it at all.
            </>
          }
        >
          {claims.rodtepPending.length === 0 ? (
            <Empty>Every shipping bill of {scope} with a RoDTEP amount has a scrip.</Empty>
          ) : (
            <Table>
              <DataTable
                key={`rodtep:${tableKey}`}
                columns={[...BILL_COLUMNS, { name: "RoDTEP amount (INR)" }, { name: "Found in", status: true }]}
                rows={[...claims.rodtepPending].sort(byDate).map((p) => [
                  ...billCells(p),
                  money(p.amount),
                  p.source,
                ])}
                exportName="exim-rodtep-no-scrip"
                noun="shipping bills"
              />
            </Table>
          )}
        </Section>

        <Section
          id="scrips"
          title={`RoDTEP scrips with unused balance · ${plural(claims.scrips.length, "scrip")} · ${inr(totals.scrips.balance)}`}
          rule={`Balance = the scrip's TOTAL AMOUNT minus the sum of its UTILIZED AMOUNT cells; a scrip is listed while that is above zero. Flagged when the expiry date has passed or is within ${EXPIRY_WARNING_DAYS} days. With a year picked, a scrip shows if any of its shipping bills is of that year, with its whole balance.`}
        >
          {claims.scrips.length === 0 ? (
            <Empty>No RoDTEP scrip of {scope} has a balance left.</Empty>
          ) : (
            <Table>
              <DataTable
                key={`scrips:${tableKey}`}
                columns={[
                  { name: "Scrip no" },
                  { name: "Status", status: true },
                  { name: "Expiry date" },
                  { name: "Days to expiry" },
                  { name: "Issue date" },
                  { name: "Company" },
                  { name: "Total (INR)" },
                  { name: "Utilised (INR)" },
                  { name: "Balance (INR)" },
                  { name: "Balance in sheet" },
                  { name: "Shipping bills" },
                  { name: "Shipping bill nos" },
                ]}
                rows={[...claims.scrips]
                  .sort((a, b) => (a.expiry ?? Infinity) - (b.expiry ?? Infinity))
                  .map((s) => [
                    s.scripNo,
                    scripStatus(s),
                    s.expiryText,
                    s.daysLeft === null ? "" : String(s.daysLeft),
                    s.issueText,
                    s.company ?? "",
                    money(s.total),
                    money(s.utilized),
                    money(s.balance),
                    money(s.sheetBalance),
                    String(s.sbNos.length),
                    s.sbNos.join(", "),
                  ])}
                exportName="exim-rodtep-scrip-balance"
                noun="scrips"
              />
            </Table>
          )}
        </Section>

        <Section
          id="meis"
          title={`MEIS pending · ${plural(claims.meis.length, "shipping bill")}`}
          rule={
            <>
              From the <Link href="/t/meis-recvd" className="text-blue-700 hover:underline">MEIS received</Link>{" "}
              tab: MEIS APPLICABLE is YES, MEIS SCRIP NO is blank and PAYMENT STATUS does not say received.
              Also shipping bills marked MEIS = YES in the Shipping bill tab that the MEIS tab does not list.
              The sheet gives no duty credit for a bill until its scrip is entered, so most have no amount.
            </>
          }
        >
          {claims.meis.length === 0 ? (
            <Empty>No MEIS claim of {scope} is waiting for a scrip.</Empty>
          ) : (
            <Table>
              <DataTable
                key={`meis:${tableKey}`}
                columns={[
                  ...BILL_COLUMNS,
                  { name: "FOB value (INR)" },
                  { name: "Duty credit (INR)" },
                  { name: "Payment status", status: true },
                  { name: "Current status", status: true },
                  { name: "File number" },
                  { name: "Found in", status: true },
                ]}
                rows={[...claims.meis].sort(byDate).map((m) => [
                  ...billCells(m),
                  money(m.fobValue),
                  money(m.dutyCredit),
                  m.paymentStatus,
                  m.currentStatus,
                  m.fileNo,
                  m.source,
                ])}
                exportName="exim-meis-pending"
                noun="shipping bills"
              />
            </Table>
          )}
        </Section>

        <Section
          id="brc"
          title={`BRC not realised · ${plural(claims.brc.length, "shipping bill")}`}
          rule={
            <>
              “No BRC on record”: the shipping bill has no BRC in the{" "}
              <Link href="/t/e-brc" className="text-blue-700 hover:underline">e-BRC</Link> tab and no BRC
              issue date in the <Link href="/t/brc-status" className="text-blue-700 hover:underline">BRC status</Link>{" "}
              tab. “Marked BRC pending in sheet”: the same, and BRC status says BRC PENDING (a BRC PENDING
              remark is ignored once a BRC exists). “Due amount”: BRC status shows a due amount other than
              zero, in the currency of realisation; negative means less was realised than the FOB value.
              “Overdue” = no BRC and the realisation date of the Shipping bill tab has passed.
            </>
          }
        >
          {claims.brc.length === 0 ? (
            <Empty>Every shipping bill of {scope} has a BRC and nothing due.</Empty>
          ) : (
            <Table>
              <DataTable
                key={`brc:${tableKey}`}
                columns={[
                  ...BILL_COLUMNS,
                  { name: "Reason", status: true },
                  { name: "Realisation due by" },
                  { name: "Timing", status: true },
                  { name: "Due amount" },
                  { name: "Currency", status: true },
                  { name: "BRC issue date" },
                  { name: "Remarks" },
                ]}
                rows={[...claims.brc].sort(byDate).map((b) => [
                  ...billCells(b),
                  b.reasons.join(" + "),
                  formatDate(b.dueBy),
                  b.reasons[0] === BRC_DUE_AMOUNT
                    ? ""
                    : b.overdue
                      ? "Overdue"
                      : b.dueBy === null
                        ? "No realisation date"
                        : "Within time",
                  money(b.dueAmount),
                  b.dueAmount ? b.currency : "",
                  b.brcDateText,
                  b.remarks,
                ])}
                exportName="exim-brc-not-realised"
                noun="shipping bills"
              />
            </Table>
          )}
        </Section>
      </div>
    </Shell>
  );
}
