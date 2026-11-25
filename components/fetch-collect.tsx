"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

interface Status {
  browser: { open: boolean; dgftTab: boolean; icegateTab: boolean };
  run: { running: boolean; startedAt: string | null; finishedAt: string | null; exitCode: number | null; log: string[] };
}

/** "Fetch from the portal" for one company: open its portal browser, then start the scraping. */
export function FetchCollect({ company, iec }: { company: string; iec: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"quick" | "full">("quick");
  const [fromDate, setFromDate] = useState("2025-01-01");
  const [showLog, setShowLog] = useState(false);
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/fetch/collect?company=${company}`, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      setStatus(body);
      // A run just ended: redraw the cards below with what it brought.
      if (wasRunning.current && !body.run.running) router.refresh();
      wasRunning.current = body.run.running;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [company, router]);

  const running = status?.run.running ?? false;
  useEffect(() => {
    load();
    const timer = setInterval(load, running ? 3000 : 15000);
    return () => clearInterval(timer);
  }, [load, running]);

  const act = async (action: "open-browser" | "start") => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fetch/collect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company, action, fromDate: action === "start" && mode === "full" ? fromDate : "" }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      if (action === "start") {
        wasRunning.current = true;
        setShowLog(true);
      }
      // Chrome takes a moment to open its port.
      setTimeout(load, action === "open-browser" ? 2500 : 300);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const browser = status?.browser;
  const run = status?.run;
  const time = (iso: string | null) =>
    iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";
  const button = "h-8 rounded-md px-3 text-sm font-medium disabled:opacity-50";

  return (
    <section className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-base font-semibold">{company} · Fetch from the portal</h2>
        <span className="text-xs text-slate-500">IEC {iec || "not set"}</span>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
            !browser ? "bg-slate-100 text-slate-600" : browser.open ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"
          }`}
        >
          {!browser
            ? "Checking the browser…"
            : !browser.open
              ? "Portal browser closed"
              : `Portal browser open${browser.dgftTab ? "" : " (no DGFT tab)"}`}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as "quick" | "full")}
            disabled={running}
            aria-label="How much to fetch"
            className="h-8 rounded-md border border-slate-300 bg-white px-2 text-sm"
          >
            <option value="quick">Quick: latest applications, all licences</option>
            <option value="full">Full: every application since…</option>
          </select>
          {mode === "full" && (
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              disabled={running}
              aria-label="Fetch applications since"
              className="h-8 rounded-md border border-slate-300 bg-white px-2 text-sm"
            />
          )}
          <button
            type="button"
            onClick={() => act("open-browser")}
            disabled={busy || running || !!browser?.open}
            className={`${button} border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}
          >
            Open portal browser
          </button>
          <button
            type="button"
            onClick={() => act("start")}
            disabled={busy || running || !browser}
            className={`${button} bg-blue-700 text-white hover:bg-blue-800`}
          >
            {running ? "Scraping…" : "Start scraping"}
          </button>
        </div>
      </div>

      <p className="mt-2 text-sm text-slate-600">
        {running
          ? `Running since ${time(run!.startedAt)}. Leave the portal browser open and do not use its DGFT tab.${
              mode === "full" ? " A full fetch takes about 3 minutes per 90 days." : ""
            } ICEGATE shipping bills are looked up one at a time (about 5 s each), so the first run can take several minutes.`
          : browser && !browser.open
            ? "Step 1: open the portal browser and log in to DGFT there (user name, password, CAPTCHA, OTP). Step 2: start scraping. Without the browser, scraping still fetches ICEGATE shipping bills (no login needed) but skips DGFT."
            : run?.finishedAt
              ? run.exitCode === 0
                ? `Last fetch finished ${time(run.finishedAt)}: everything was fetched.`
                : `Last fetch finished ${time(run.finishedAt)} with a problem. See the log and the cards below.`
              : "Log in to DGFT in the portal browser, then start scraping. The browser must stay open while it runs."}
      </p>
      {error && (
        <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      {run && run.log.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowLog((s) => !s)} className="text-sm text-blue-700 hover:underline">
            {showLog ? "Hide the log" : `Show the log (${run.log.length} lines)`}
          </button>
          {showLog && (
            <pre className="mt-1 max-h-56 overflow-auto rounded-md border border-slate-200 bg-white p-2 text-xs leading-relaxed text-slate-700">
              {run.log.slice(-80).join("\n")}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
