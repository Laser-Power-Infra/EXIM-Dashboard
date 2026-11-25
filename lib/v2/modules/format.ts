/** Showing and reading module values. Pure: used on the server and in the browser. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03-31" (or a timestamp) -> "31-Mar-2026" (entry rule 4). */
export function fmtDate(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return s;
  return `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}`;
}

/** Date and time of a timestamp, for "checked at" and "added at". */
export function fmtDateTime(v: unknown): string {
  if (!v) return "";
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  const ist = new Date(d.getTime() + 330 * 60_000); // shown in India time
  const iso = ist.toISOString();
  return `${fmtDate(iso)} ${iso.slice(11, 16)}`;
}

export function fmtAmount(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
}

export function fmtQty(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("en-IN", { maximumFractionDigits: 4 }) : String(v);
}

export function fmtBytes(n: unknown): string {
  const b = Number(n);
  if (!Number.isFinite(b) || b <= 0) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

export const DOC_TYPE_LABEL = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, " ") : "");
