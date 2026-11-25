import Link from "next/link";

/** Small building blocks of the v2 dashboard, pending list and closure pages (server components). */

type Tone = "default" | "red" | "amber" | "green" | "muted";

const TONE: Record<Tone, string> = {
  default: "text-slate-900",
  red: "text-red-700",
  amber: "text-amber-700",
  green: "text-emerald-700",
  muted: "text-slate-400",
};

export function StatTile({
  label,
  value,
  sub,
  tone = "default",
  href,
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: Tone;
  href?: string;
}) {
  const body = (
    <>
      <div className={`text-2xl font-semibold tabular-nums ${TONE[tone]}`}>
        {typeof value === "number" ? value.toLocaleString("en-IN") : value}
      </div>
      <div className="text-xs text-slate-600">{label}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div>}
    </>
  );
  const cls = "block rounded-lg border border-slate-200 bg-white px-3 py-2";
  return href ? (
    <Link href={href} className={`${cls} hover:border-blue-400 hover:bg-blue-50`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function TileGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">{children}</div>;
}

export function SectionTitle({ id, title, note }: { id?: string; title: string; note?: React.ReactNode }) {
  return (
    <div id={id} className="scroll-mt-2">
      <h2 className="text-base font-semibold tracking-tight">{title}</h2>
      {note && <p className="max-w-5xl text-xs text-slate-500">{note}</p>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-slate-200 bg-white px-3 py-4 text-sm text-slate-500">{children}</p>
  );
}

/** Tabs that are plain links (?company=…), so each tab has its own address. */
export function LinkTabs({
  tabs,
  active,
  label,
}: {
  tabs: { key: string; label: string; href: string }[];
  active: string;
  label: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={`-mb-px rounded-t-md border px-3 py-1.5 text-sm ${
              on
                ? "border-slate-200 border-b-white bg-white font-semibold text-blue-800"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function Tick({ done }: { done: boolean }) {
  return done ? (
    <span aria-label="Done" className="inline-flex size-6 items-center justify-center rounded-full bg-emerald-600 text-sm font-bold text-white">
      ✓
    </span>
  ) : (
    <span aria-label="Not done" className="inline-flex size-6 items-center justify-center rounded-full border-2 border-slate-300 text-sm text-slate-400">
      ·
    </span>
  );
}

/** Wraps a DataTable so it scrolls inside the page. */
export function TableBox({ children }: { children: React.ReactNode }) {
  return <div className="flex max-h-[32rem] flex-col">{children}</div>;
}
