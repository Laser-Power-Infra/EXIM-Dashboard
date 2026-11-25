"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Admin: runs the migration again (replaces only the rows it loaded before). */
export function RunMigrationButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async () => {
    if (!window.confirm("Run the migration now? Rows loaded by the last migration are replaced; rows entered in the app are kept.")) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v2/migration/run", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      setMessage({
        ok: true,
        text: `Done in ${body.seconds}s: ${body.totals.loaded} rows loaded, ${body.totals.exceptions} not loaded (exceptions).`,
      });
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: `Migration failed: ${err instanceof Error ? err.message : err}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className="h-9 rounded-md bg-blue-700 px-4 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60"
      >
        {busy ? "Running… (about 30 seconds)" : "Run migration"}
      </button>
      {message && (
        <span role="status" className={`text-sm ${message.ok ? "text-green-700" : "text-red-700"}`}>
          {message.text}
        </span>
      )}
    </div>
  );
}
