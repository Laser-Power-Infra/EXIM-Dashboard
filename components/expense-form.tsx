"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { DocKind, DocLookup, Expense } from "@/lib/expenses";

const INPUT =
  "h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-400";
const LABEL = "flex flex-col gap-1 text-xs font-medium text-slate-600";

const KIND_NAME: Record<DocKind, string> = { BE: "Bill of entry", SB: "Shipping bill" };

interface Props {
  /** The fixed list of expense types (owned by lib/expenses.ts, which cannot load in the browser). */
  types: readonly string[];
  companies: { code: string; name: string }[];
  /** Company picked in the header, "" when it shows all companies. */
  headerCompany: string;
  /** Company used when neither the bill nor the header names one. */
  fallbackCompany: string;
  /** The expense being changed; absent for a new one. */
  editing?: Expense;
}

const errorOf = async (res: Response) =>
  ((await res.json().catch(() => null)) as { error?: string } | null)?.error ??
  `The server answered ${res.status} ${res.statusText}. Try again; if it repeats, reload the page.`;

export function ExpenseForm({ types, companies, headerCompany, fallbackCompany, editing }: Props) {
  const router = useRouter();
  const blank = {
    doc_kind: "BE" as DocKind,
    doc_no: "",
    company_code: "",
    expense_type: "",
    vendor: "",
    invoice_no: "",
    invoice_date: "",
    amount: "",
    paid: false,
    paid_date: "",
    remarks: "",
  };
  const [f, setF] = useState(
    editing
      ? {
          doc_kind: editing.doc_kind,
          doc_no: editing.doc_no,
          company_code: editing.company_code,
          expense_type: editing.expense_type as string,
          vendor: editing.vendor,
          invoice_no: editing.invoice_no,
          invoice_date: editing.invoice_date ?? "",
          amount: String(editing.amount),
          paid: editing.paid,
          paid_date: editing.paid_date ?? "",
          remarks: editing.remarks,
        }
      : blank,
  );
  const [doc, setDoc] = useState<DocLookup | "checking" | "failed" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof typeof f>(key: K, value: (typeof f)[K]) =>
    setF((old) => ({ ...old, [key]: value }));

  const docNo = f.doc_no.trim();
  // A bill number needs four digits in a row; shorter text is still being typed.
  const checkable = /\d{4,}/.test(docNo);

  useEffect(() => {
    if (!checkable) {
      setDoc(null);
      return;
    }
    setDoc("checking");
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/expenses?doc_kind=${f.doc_kind}&doc_no=${encodeURIComponent(docNo)}`,
          { signal: stop.signal },
        );
        setDoc(res.ok ? ((await res.json()) as DocLookup) : "failed");
      } catch {
        if (!stop.signal.aborted) setDoc("failed");
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [f.doc_kind, docNo, checkable]);

  const found = doc && typeof doc === "object" ? doc : null;
  const autoCompany = found?.company_code ?? (headerCompany || fallbackCompany);
  const autoReason = found?.company_code
    ? "company of the bill"
    : headerCompany
      ? "company picked in the header"
      : "default";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const amount = Number(f.amount);
    if (!docNo) return setError(`Enter the ${KIND_NAME[f.doc_kind].toLowerCase()} number.`);
    if (!f.expense_type) return setError("Choose an expense type.");
    if (!(amount > 0)) return setError("Amount must be a number more than zero, in rupees.");
    if (f.paid_date && !f.paid) {
      return setError("A paid date is set but Paid is not ticked. Tick Paid or clear the date.");
    }
    setSaving(true);
    try {
      const res = await fetch(editing ? `/api/expenses/${editing.id}` : "/api/expenses", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, doc_no: docNo, amount }),
      });
      if (!res.ok) {
        setError(await errorOf(res));
        return;
      }
      const body = (await res.json()) as { expense: Expense; warning: string | null };
      if (!editing) setF({ ...blank, doc_kind: f.doc_kind });
      const done = new URLSearchParams({ done: editing ? "updated" : "added", id: body.expense.id });
      if (body.warning) done.set("unlinked", "1");
      router.replace(`/expenses?${done}`);
      router.refresh();
    } catch {
      setError("Could not reach the server, so the expense is not saved. Check the connection and save again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4"
    >
      <h2 className="text-sm font-semibold">
        {editing
          ? `Change expense on ${KIND_NAME[editing.doc_kind].toLowerCase()} ${editing.doc_no}`
          : "Add an expense"}
      </h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={LABEL}>
          Against
          <select
            value={f.doc_kind}
            onChange={(e) => set("doc_kind", e.target.value as DocKind)}
            className={INPUT}
          >
            <option value="BE">Bill of entry (import)</option>
            <option value="SB">Shipping bill (export)</option>
          </select>
        </label>
        <label className={LABEL}>
          {KIND_NAME[f.doc_kind]} number
          <input
            value={f.doc_no}
            onChange={(e) => set("doc_no", e.target.value)}
            required
            inputMode="numeric"
            autoComplete="off"
            aria-describedby="expense-doc-status"
            className={`${INPUT} font-mono`}
          />
        </label>
        <label className={LABEL}>
          Company
          <select
            value={f.company_code}
            onChange={(e) => set("company_code", e.target.value)}
            className={INPUT}
          >
            {!editing && (
              <option value="">
                Automatic: {autoCompany} ({autoReason})
              </option>
            )}
            {companies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Expense type
          <select
            value={f.expense_type}
            onChange={(e) => set("expense_type", e.target.value)}
            required
            className={INPUT}
          >
            <option value="">Choose a type</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Vendor (forwarder or CHA)
          <input
            value={f.vendor}
            onChange={(e) => set("vendor", e.target.value)}
            maxLength={200}
            className={INPUT}
          />
        </label>
        <label className={LABEL}>
          Invoice number
          <input
            value={f.invoice_no}
            onChange={(e) => set("invoice_no", e.target.value)}
            maxLength={100}
            autoComplete="off"
            className={INPUT}
          />
        </label>
        <label className={LABEL}>
          Invoice date
          <input
            type="date"
            value={f.invoice_date}
            onChange={(e) => set("invoice_date", e.target.value)}
            className={INPUT}
          />
        </label>
        <label className={LABEL}>
          Amount (INR)
          <input
            type="number"
            value={f.amount}
            onChange={(e) => set("amount", e.target.value)}
            required
            min="0.01"
            step="0.01"
            className={`${INPUT} text-right tabular-nums`}
          />
        </label>
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={f.paid}
            onChange={(e) =>
              setF((old) => ({
                ...old,
                paid: e.target.checked,
                paid_date: e.target.checked ? old.paid_date : "",
              }))
            }
            className="h-4 w-4"
          />
          Paid
        </label>
        <label className={LABEL}>
          Paid date
          <input
            type="date"
            value={f.paid_date}
            onChange={(e) => set("paid_date", e.target.value)}
            disabled={!f.paid}
            className={INPUT}
          />
        </label>
        <label className={`${LABEL} sm:col-span-2`}>
          Remarks
          <input
            value={f.remarks}
            onChange={(e) => set("remarks", e.target.value)}
            maxLength={1000}
            className={INPUT}
          />
        </label>
      </div>

      <div id="expense-doc-status" aria-live="polite" className="text-sm">
        {doc === "checking" && <span className="text-slate-500">Checking the number against the sheet…</span>}
        {doc === "failed" && (
          <span className="text-slate-500">
            Could not check this number against the sheet just now. You can still save.
          </span>
        )}
        {found?.in_register && (
          <span className="text-green-700">
            {KIND_NAME[f.doc_kind]} {found.doc_no} is in the synced sheet
            {found.company_code ? ` (${found.company_code})` : ""}.
          </span>
        )}
        {found && !found.in_register && (
          <span className="block rounded-md bg-amber-50 px-3 py-2 text-amber-900">
            {KIND_NAME[f.doc_kind]} {found.doc_no} is not in the synced sheet. Check the number for a
            typing mistake. You can still save: the expense will show under “Not linked” until the
            sheet has this bill and is synced again.
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="h-9 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {saving ? "Saving…" : editing ? "Save changes" : "Add expense"}
        </button>
        {editing && (
          <Link href="/expenses" className="text-sm text-slate-700 hover:underline">
            Cancel
          </Link>
        )}
      </div>
    </form>
  );
}

/** The confirmation step before an expense is deleted. */
export function DeleteExpense({ id, summary }: { id: string; summary: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    setError(null);
    setDeleting(true);
    try {
      const res = await fetch(`/api/expenses/${id}`, { method: "DELETE" });
      // 404: someone else deleted it first, which is the outcome asked for.
      if (!res.ok && res.status !== 404) {
        setError(await errorOf(res));
        return;
      }
      router.replace("/expenses?done=deleted");
      router.refresh();
    } catch {
      setError("Could not reach the server, so the expense is not deleted. Check the connection and try again.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div role="alertdialog" aria-labelledby="delete-expense-title" className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4">
      <h2 id="delete-expense-title" className="text-sm font-semibold text-red-900">
        Delete this expense?
      </h2>
      <p className="text-sm text-red-900">{summary}. This cannot be undone.</p>
      {error && (
        <p role="alert" className="text-sm font-medium text-red-800">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={remove}
          disabled={deleting}
          className="h-9 rounded-md bg-red-700 px-3 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60"
        >
          {deleting ? "Deleting…" : "Delete expense"}
        </button>
        <Link href="/expenses" className="text-sm text-slate-700 hover:underline">
          Keep it
        </Link>
      </div>
    </div>
  );
}
