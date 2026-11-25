"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Msg = { ok: boolean; text: string } | null;

async function post(url: string, body: unknown): Promise<{ ok: boolean; text: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string | null; picked?: number };
    if (res.ok && json.ok !== false) return { ok: true, text: json.picked !== undefined ? `${json.picked} picked.` : "Done." };
    return { ok: false, text: json.error ?? `Failed (${res.status}).` };
  } catch {
    return { ok: false, text: "The server could not be reached. Try again." };
  }
}

const btn = {
  primary: "h-8 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50",
  plain: "h-8 rounded-md border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50 disabled:opacity-50",
  green: "h-8 rounded-md bg-green-700 px-3 text-sm font-medium text-white hover:bg-green-800 disabled:opacity-50",
  red: "h-8 rounded-md border border-red-300 bg-white px-3 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50",
};

/** A button that POSTs JSON, shows the answer and refreshes the page. */
export function PostButton({ url, body, label, busyLabel, tone = "plain", disabled, title }: {
  url: string;
  body?: unknown;
  label: string;
  busyLabel?: string;
  tone?: keyof typeof btn;
  disabled?: boolean;
  title?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={btn[tone]}
        disabled={busy || disabled}
        title={title}
        onClick={async () => {
          setBusy(true);
          setMsg(null);
          const r = await post(url, body);
          setMsg(r);
          setBusy(false);
          router.refresh();
        }}
      >
        {busy ? (busyLabel ?? "Working…") : label}
      </button>
      {msg && (
        <span role="status" className={`max-w-xl text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>
          {msg.text}
        </span>
      )}
    </span>
  );
}

/** One ERP tab's link: paste, save, clear. */
export function ErpLinkForm({ tab, label, url }: { tab: string; label: string; url: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(url ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const save = async (next: string | null) => {
    setBusy(true);
    setMsg(null);
    const r = await post("/api/v2/feeds/erp/source", { tab, url: next });
    setMsg(r.ok ? { ok: true, text: next ? "Saved." : "Cleared." } : r);
    setBusy(false);
    router.refresh();
  };
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save(value.trim() || null);
      }}
    >
      <input
        type="url"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="https://docs.google.com/spreadsheets/d/…#gid=…"
        aria-label={`Link of the ${label} tab`}
        className="h-8 min-w-0 flex-1 rounded-md border border-slate-300 px-2 text-sm"
      />
      <button type="submit" className={btn.primary} disabled={busy}>
        Save
      </button>
      {url && (
        <button type="button" className={btn.plain} disabled={busy} onClick={() => save(null)}>
          Clear
        </button>
      )}
      {msg && <span className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
    </form>
  );
}

/** Accept (write the fetched value) or Reject one review row. */
export function ReviewDecision({ id }: { id: number }) {
  return (
    <span className="inline-flex flex-wrap gap-2">
      <PostButton url={`/api/v2/feeds/review/${id}`} body={{ decision: "accepted" }} label="Accept fetched value" busyLabel="Accepting…" tone="green" />
      <PostButton url={`/api/v2/feeds/review/${id}`} body={{ decision: "rejected" }} label="Reject (keep app value)" busyLabel="Rejecting…" tone="red" />
    </span>
  );
}

/** The checker's tick on one random sample. */
export function SampleTick({ table, id, result, note }: { table: string; id: number; result: string | null; note: string }) {
  const router = useRouter();
  const [text, setText] = useState(note);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const tick = async (r: "match" | "mismatch" | null) => {
    setBusy(true);
    setMsg(null);
    const res = await post("/api/v2/acceptance/tick", { table, id, result: r, note: text });
    if (!res.ok) setMsg(res);
    setBusy(false);
    router.refresh();
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Note (what differs)" aria-label="Note" className="h-8 w-48 rounded-md border border-slate-300 px-2 text-sm" />
      <button type="button" className={result === "match" ? btn.green : btn.plain} disabled={busy} onClick={() => tick("match")}>
        Matches source
      </button>
      <button type="button" className={result === "mismatch" ? "h-8 rounded-md bg-red-700 px-3 text-sm font-medium text-white" : btn.red} disabled={busy} onClick={() => tick("mismatch")}>
        Differs
      </button>
      {result && (
        <button type="button" className={btn.plain} disabled={busy} onClick={() => tick(null)}>
          Clear
        </button>
      )}
      {msg && <span className="text-sm text-red-700">{msg.text}</span>}
    </span>
  );
}
