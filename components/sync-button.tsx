"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SyncButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      const failed = body.results.filter((r: { ok: boolean }) => !r.ok);
      setMessage(
        failed.length === 0
          ? { ok: true, text: `All ${body.results.length} tabs synced.` }
          : {
              ok: false,
              text: `${failed.length} of ${body.results.length} tabs failed. See the checklist below.`,
            },
      );
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: `Sync failed: ${err instanceof Error ? err.message : err}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-3">
      {message && (
        <span role="status" className={`text-sm ${message.ok ? "text-green-700" : "text-red-700"}`}>
          {message.text}
        </span>
      )}
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="h-8 rounded-md bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
      >
        {busy ? "Syncing…" : "Sync from sheet"}
      </button>
    </div>
  );
}
