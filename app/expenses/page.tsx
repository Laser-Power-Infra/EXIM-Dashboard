import { DataTable, type TableColumn } from "@/components/data-table";
import { DeleteExpense, ExpenseForm } from "@/components/expense-form";
import { Shell } from "@/components/shell";
import { EditOnly } from "@/components/can-edit";
import {
  DEFAULT_COMPANY,
  DOC_KIND_LABEL,
  EXPENSE_TYPES,
  NOT_LINKED,
  exportCostByContract,
  getExpense,
  landedCostByPo,
  linkedTo,
  listExpenses,
  registerIndex,
} from "@/lib/expenses";
import { ALL_COMPANIES, getCompanies, getCurrentCompany } from "@/lib/queries";
import { loadTab } from "@/lib/records";

export const dynamic = "force-dynamic";

const inr = (n: number) =>
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Zero from the register means "not written in the sheet", shown as a blank cell. */
const inrOrBlank = (n: number) => (n > 0 ? inr(n) : "");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2026-03-31 -> "31 Mar 2026", a spelling the table sorts as a date. */
const day = (iso: string | null) =>
  iso ? `${iso.slice(8, 10)} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "";

const breakdown = (byType: [string, number][]) =>
  byType
    .sort((a, b) => b[1] - a[1])
    .map(([type, amount]) => `${type} ${inr(amount)}`)
    .join(" · ");

const EXPENSE_COLUMNS: TableColumn[] = [
  { name: "Company", status: true },
  { name: "Against", status: true },
  { name: "Document no", hrefColumn: 15 },
  { name: "In the sheet", status: true },
  { name: "PO / contract" },
  { name: "Expense type", status: true },
  { name: "Vendor" },
  { name: "Invoice no" },
  { name: "Invoice date" },
  { name: "Amount (INR)" },
  { name: "Paid", status: true },
  { name: "Paid date" },
  { name: "Remarks" },
  { name: "Added by" },
  { name: "Change", hrefColumn: 16 },
  { name: "doc href", hidden: true },
  { name: "edit href", hidden: true },
  { name: "Delete", hrefColumn: 18 },
  { name: "delete href", hidden: true },
];

const LANDED_COLUMNS: TableColumn[] = [
  { name: "PO number" },
  { name: "Company" },
  { name: "Bills of entry with expenses" },
  { name: "Assessable value (sheet)" },
  { name: "Duty (sheet)" },
  { name: "Expenses captured" },
  { name: "Of which unpaid" },
  { name: "Landed cost" },
  { name: "Expenses by type" },
];

const EXPORT_COLUMNS: TableColumn[] = [
  { name: "Contract no" },
  { name: "Party" },
  { name: "Company" },
  { name: "Shipping bills with expenses" },
  { name: "FOB value (sheet)" },
  { name: "Expenses captured" },
  { name: "Of which unpaid" },
  { name: "Expenses as % of FOB" },
  { name: "Expenses by type" },
];

const DONE: Record<string, string> = {
  added: "Expense added.",
  updated: "Changes saved.",
  deleted: "Expense deleted.",
};

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; delete?: string; done?: string; unlinked?: string }>;
}) {
  const query = await searchParams;
  const companies = await getCompanies();
  const company = await getCurrentCompany(companies);
  const codes = companies.map((c) => c.code);

  // The register is read for every company: an expense may be filed under a
  // different company than its bill, and must still find its PO or contract.
  const [expenses, boe, shippingBill, sbContract, editing, deleting] = await Promise.all([
    listExpenses(company, codes),
    loadTab("boe", ALL_COMPANIES),
    loadTab("shipping-bill", ALL_COMPANIES),
    loadTab("sb-vs-contract", ALL_COMPANIES),
    query.edit ? getExpense(query.edit) : null,
    query.delete ? getExpense(query.delete) : null,
  ]);
  const index = registerIndex(boe, shippingBill, sbContract);

  const rows = expenses.map((e) => [
    e.company_code,
    DOC_KIND_LABEL[e.doc_kind],
    e.doc_no,
    e.in_register ? "Yes" : "No",
    linkedTo(e, index),
    e.expense_type,
    e.vendor,
    e.invoice_no,
    day(e.invoice_date),
    inr(e.amount),
    e.paid ? "Paid" : "Unpaid",
    day(e.paid_date),
    e.remarks,
    e.created_by,
    "Change",
    e.in_register ? `/link/${e.doc_kind === "BE" ? "be" : "sb"}/${encodeURIComponent(e.doc_no)}` : "",
    `/expenses?edit=${e.id}`,
    "Delete",
    `/expenses?delete=${e.id}`,
  ]);

  const landed = landedCostByPo(expenses, index);
  const exported = exportCostByContract(expenses, index);
  const total = expenses.reduce((sum, e) => sum + e.amount, 0);
  const unpaid = expenses.reduce((sum, e) => sum + (e.paid ? 0 : e.amount), 0);
  const scope = company === ALL_COMPANIES ? "all companies" : company;
  const missing = query.edit && !editing ? query.edit : query.delete && !deleting ? query.delete : null;

  return (
    <Shell active="expenses">
      {/* The page holds a form and three tables, so it scrolls as a whole; each table keeps its own height. */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Clearing expenses</h1>
          <p className="text-sm text-slate-500">
            Forwarding and clearing costs captured against each bill of entry and shipping bill ·{" "}
            {scope} · {expenses.length.toLocaleString("en-IN")} {expenses.length === 1 ? "expense" : "expenses"}, ₹{inr(total)} in all, ₹
            {inr(unpaid)} unpaid
          </p>
        </div>

        {query.done && DONE[query.done] && (
          <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
            {DONE[query.done]}
            {query.unlinked
              ? " Its bill is not in the synced sheet, so it shows under “Not linked” in the summaries until the sheet has the bill and is synced again."
              : ""}
          </p>
        )}
        {missing && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
            Expense {missing} does not exist any more; it was probably deleted. Pick an expense from
            the table below.
          </p>
        )}

        <EditOnly>
        {deleting ? (
          <DeleteExpense
            id={deleting.id}
            summary={`${deleting.expense_type} of ₹${inr(deleting.amount)} on ${DOC_KIND_LABEL[
              deleting.doc_kind
            ].toLowerCase()} ${deleting.doc_no}${deleting.vendor ? `, ${deleting.vendor}` : ""}${
              deleting.invoice_no ? `, invoice ${deleting.invoice_no}` : ""
            }`}
          />
        ) : (
          <ExpenseForm
            key={editing?.id ?? "new"}
            types={EXPENSE_TYPES}
            companies={companies}
            headerCompany={company === ALL_COMPANIES ? "" : company}
            fallbackCompany={DEFAULT_COMPANY}
            editing={editing ?? undefined}
          />
        )}
        </EditOnly>

        <section className="flex flex-col gap-2">
          <div>
            <h2 className="text-base font-semibold">Expenses</h2>
            <p className="text-sm text-slate-500">
              Filter “Against” for imports or exports. “Change” opens an expense in the form above;
              “Delete” asks before it removes anything.
            </p>
          </div>
          {expenses.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-sm text-slate-500">
              No expenses captured for {scope} yet. Add the first one with the form above, or load
              them in bulk with POST /api/expenses/import.
            </p>
          ) : (
            <div className="flex h-[30rem] shrink-0 flex-col">
              <DataTable
                key={`expenses:${company}`}
                columns={EXPENSE_COLUMNS}
                rows={rows}
                exportName="exim-clearing-expenses"
                noun="expenses"
              />
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <div>
            <h2 className="text-base font-semibold">Landed cost per import PO</h2>
            <p className="text-sm text-slate-500">
              Bill of entry expenses grouped by the PO number of the bill (sheet tab “Bill of Entry (BOE)”). Landed
              cost is assessable value plus duty plus the expenses captured here; a “Customs duty”
              expense is left out where the sheet already has the bill’s duty, so duty counts once.
              Values from the sheet cover only the bills that have an expense.
            </p>
          </div>
          {landed.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-sm text-slate-500">
              No bill of entry expenses for {scope} yet. Add one against a bill of entry to see the
              landed cost of its PO.
            </p>
          ) : (
            <div className="flex h-[24rem] shrink-0 flex-col">
              <DataTable
                key={`landed:${company}`}
                columns={LANDED_COLUMNS}
                rows={landed.map((r) => [
                  r.po,
                  r.companies.join(", "),
                  r.bills.join(", "),
                  inrOrBlank(r.assessable),
                  inrOrBlank(r.duty),
                  inr(r.expenses),
                  inr(r.unpaid),
                  inr(r.landed),
                  breakdown(r.byType),
                ])}
                exportName="exim-landed-cost-per-po"
                noun="POs"
              />
            </div>
          )}
        </section>

        <section className="flex flex-col gap-2 pb-2">
          <div>
            <h2 className="text-base font-semibold">Export cost per contract</h2>
            <p className="text-sm text-slate-500">
              Shipping bill expenses grouped by contract (sheet tab “SHIPPING BILL VS CONTRACT”), beside the FOB
              value of those shipping bills (sheet tab “SHIPPING BILL”). Bills with no PO or contract
              in the sheet are under “{NOT_LINKED}”.
            </p>
          </div>
          {exported.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-sm text-slate-500">
              No shipping bill expenses for {scope} yet. Add one against a shipping bill to see the
              export cost of its contract.
            </p>
          ) : (
            <div className="flex h-[24rem] shrink-0 flex-col">
              <DataTable
                key={`export:${company}`}
                columns={EXPORT_COLUMNS}
                rows={exported.map((r) => [
                  r.contract,
                  r.party,
                  r.companies.join(", "),
                  r.bills.join(", "),
                  inrOrBlank(r.fob),
                  inr(r.expenses),
                  inr(r.unpaid),
                  r.fob > 0 ? `${((r.expenses / r.fob) * 100).toFixed(2)}%` : "",
                  breakdown(r.byType),
                ])}
                exportName="exim-export-cost-per-contract"
                noun="contracts"
              />
            </div>
          )}
        </section>
      </div>
    </Shell>
  );
}
