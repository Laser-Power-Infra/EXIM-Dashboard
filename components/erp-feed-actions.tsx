"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

interface LoadResult {
  ok?: boolean;
  rows?: number;
  error?: string;
  warning?: string;
}

/** "Sync now" and "Upload CSV" for one feed card. The card itself shows the lasting result. */
export function ErpFeedActions({ feed, label, hasSource }: { feed: string; label: string; hasSource: boolean }) {
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"sync" | "upload" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (kind: "sync" | "upload", body?: string) => {
    setBusy(kind);
    setMessage(null);
    try {
      const res = await fetch(`/api/erp/${feed}/${kind}`, {
        method: "POST",
        ...(body === undefined ? {} : { body, headers: { "Content-Type": "text/csv" } }),
      });
      const result: LoadResult = await res.json().catch(() => ({}));
      if (result.ok) {
        setMessage({ ok: true, text: `${(result.rows ?? 0).toLocaleString("en-IN")} rows loaded.` });
      } else {
        setMessage({ ok: false, text: result.error ?? `Not loaded (${res.status} ${res.statusText}).` });
      }
      router.refresh();
    } catch {
      setMessage({ ok: false, text: "The dashboard server could not be reached. Try again." });
    } finally {
      setBusy(null);
    }
  };

  const upload = async (picked: File | undefined) => {
    if (!picked) return;
    const text = await picked.text();
    if (file.current) file.current.value = "";
    await run("upload", text);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => run("sync")}
        disabled={!hasSource || busy !== null}
        title={hasSource ? undefined : "Save a link first"}
        className="h-8 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
      >
        {busy === "sync" ? "Syncing…" : "Sync now"}
      </button>
      <label
        className={`flex h-8 cursor-pointer items-center rounded-md border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50 focus-within:border-blue-500 ${
          busy !== null ? "pointer-events-none opacity-50" : ""
        }`}
      >
        {busy === "upload" ? "Uploading…" : "Upload CSV"}
        <input
          ref={file}
          type="file"
          accept=".csv,text/csv"
          aria-label={`Upload a CSV file for ${label}`}
          disabled={busy !== null}
          onChange={(e) => upload(e.target.files?.[0])}
          className="sr-only"
        />
      </label>
      {message && (
        <span role="status" className={`text-sm ${message.ok ? "text-green-700" : "text-red-700"}`}>
          {message.text}
        </span>
      )}
    </div>
  );
}
