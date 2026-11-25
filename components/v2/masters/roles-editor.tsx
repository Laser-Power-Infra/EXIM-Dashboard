"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { errorOf, INPUT } from "./ui";

const LABELS: Record<string, string> = {
  data_entry: "Data entry",
  checker: "Checker",
  approver: "Approver",
  finance: "Finance",
  viewer: "Viewer",
};

/** Tick boxes for one person's roles; Save sets them to exactly what is ticked. */
export function RolesEditor({ email, roles, grantable }: { email: string; roles: string[]; grantable: readonly string[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>(roles.filter((r) => grantable.includes(r)));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = [...picked].sort().join() !== roles.filter((r) => grantable.includes(r)).sort().join();

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/v2/admin/roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, roles: picked }),
      });
      if (!res.ok) {
        setMsg({ ok: false, text: await errorOf(res) });
        return;
      }
      setMsg({ ok: true, text: "Saved." });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Could not reach the server; nothing changed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {grantable.map((r) => (
        <label key={r} className="flex items-center gap-1 text-sm">
          <input
            type="checkbox"
            checked={picked.includes(r)}
            onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r] : p.filter((x) => x !== r)))}
            className="h-4 w-4"
          />
          {LABELS[r] ?? r}
        </label>
      ))}
      <button type="button" onClick={save} disabled={busy || !dirty} className="h-7 rounded-md bg-blue-700 px-2.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50">
        {busy ? "Saving…" : "Save"}
      </button>
      {msg && <span className={`text-xs ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
    </div>
  );
}

/** Give roles to someone who has not signed up yet (they apply from their first login). */
export function AddPerson({ grantable }: { grantable: readonly string[] }) {
  const [email, setEmail] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-semibold">Give roles to someone not in the list yet</h2>
      <p className="text-sm text-slate-600">They apply as soon as that email signs up and logs in.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@laserpowerinfra.com" className={`${INPUT} w-72`} />
        <button
          type="button"
          onClick={() => setShown(email.trim().toLowerCase())}
          disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
          className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm hover:bg-slate-50 disabled:opacity-50"
        >
          Pick roles
        </button>
      </div>
      {shown && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{shown}:</span>
          <RolesEditor key={shown} email={shown} roles={[]} grantable={grantable} />
        </div>
      )}
    </div>
  );
}
