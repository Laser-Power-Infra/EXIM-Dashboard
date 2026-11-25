/** Shared styling and helpers of the masters/admin screens (no "use client": server and browser both import it). */

export const INPUT =
  "h-9 rounded-md border border-slate-300 bg-white px-2.5 text-sm font-normal text-slate-900 outline-none focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500";

export const errorOf = async (res: Response) =>
  ((await res.json().catch(() => null)) as { error?: string } | null)?.error ??
  `The server answered ${res.status} ${res.statusText}. Try again; if it repeats, reload the page.`;

const STAMP = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** A moment as "25-Nov-2026 15:40" (IST). */
export const stampOf = (d: unknown): string => {
  const date = d instanceof Date ? d : typeof d === "string" && d ? new Date(d) : null;
  if (!date || Number.isNaN(date.getTime())) return d ? String(d) : "";
  const p = Object.fromEntries(STAMP.formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}`;
};
