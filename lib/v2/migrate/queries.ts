/** Reads and small updates for the /migration screen. */
import { db } from "@/lib/db";
import { withUser } from "@/lib/v2/tx";
import { CHECKLIST } from "./checklist";
import type { MigrationResult } from "./run";

export interface ChecklistRow {
  no: number;
  tabKey: string;
  title: string;
  goesTo: string;
  note: string;
  docNote: string;
  sourceRows: number | null;
  loadedRows: number | null;
  exceptionRows: number | null;
  mergedRows: number | null;
  warningRows: number | null;
  configured: boolean;
  configuredBy: string | null;
  configuredAt: string | null;
  /** Live count of rows in the synced copy now (changes when the sheet is synced again). */
  sheetRowsNow: number;
}

export async function getChecklist(): Promise<ChecklistRow[]> {
  const pool = await db();
  const { rows } = await pool.query<{
    tab_key: string; goes_to: string; configured: boolean; configured_by: string | null; configured_at: Date | null;
    source_rows: number | null; loaded_rows: number | null; exception_rows: number | null; merged_rows: number | null;
    warning_rows: number | null; note: string;
  }>("SELECT * FROM migration_tabs");
  const counts = await pool.query<{ tab_key: string; n: string }>("SELECT tab_key, count(*) AS n FROM exim_records GROUP BY tab_key");
  const byKey = new Map(rows.map((r) => [r.tab_key, r]));
  const countBy = new Map(counts.rows.map((r) => [r.tab_key, Number(r.n)]));
  return CHECKLIST.map((t) => {
    const r = byKey.get(t.tabKey);
    return {
      no: t.no, tabKey: t.tabKey, title: t.title, goesTo: r?.goes_to || t.goesTo, note: r?.note ?? "", docNote: t.note,
      sourceRows: r?.source_rows ?? null, loadedRows: r?.loaded_rows ?? null, exceptionRows: r?.exception_rows ?? null,
      mergedRows: r?.merged_rows ?? null, warningRows: r?.warning_rows ?? null,
      configured: r?.configured ?? false, configuredBy: r?.configured_by ?? null,
      configuredAt: r?.configured_at ? r.configured_at.toISOString() : null,
      sheetRowsNow: countBy.get(t.tabKey) ?? 0,
    };
  });
}

export interface RunInfo {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  startedBy: string;
  ok: boolean | null;
  summary: (Partial<MigrationResult> & { error?: string }) | null;
}

export async function getRuns(limit = 10): Promise<RunInfo[]> {
  const pool = await db();
  const { rows } = await pool.query<{ id: string; started_at: Date; finished_at: Date | null; started_by: string; ok: boolean | null; summary: RunInfo["summary"] }>(
    "SELECT id, started_at, finished_at, started_by, ok, summary FROM migration_runs ORDER BY id DESC LIMIT $1",
    [limit],
  );
  return rows.map((r) => ({
    id: Number(r.id), startedAt: r.started_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null,
    startedBy: r.started_by, ok: r.ok, summary: r.summary,
  }));
}

export interface ExceptionRow {
  id: number;
  tabKey: string;
  rowNo: number | null;
  kind: string;
  reason: string;
  data: Record<string, string> | null;
  resolved: boolean;
  resolvedBy: string | null;
}

/** Exceptions of the last successful run. */
export async function getExceptions(runId: number): Promise<ExceptionRow[]> {
  const pool = await db();
  const { rows } = await pool.query<{ id: string; tab_key: string; row_no: number | null; kind: string; reason: string; data: Record<string, string> | null; resolved: boolean; resolved_by: string | null }>(
    "SELECT id, tab_key, row_no, kind, reason, data, resolved, resolved_by FROM migration_exceptions WHERE run_id = $1 ORDER BY tab_key, row_no, id",
    [runId],
  );
  return rows.map((r) => ({
    id: Number(r.id), tabKey: r.tab_key, rowNo: r.row_no, kind: r.kind, reason: r.reason, data: r.data,
    resolved: r.resolved, resolvedBy: r.resolved_by,
  }));
}

export async function lastOkRunId(): Promise<number | null> {
  const pool = await db();
  const { rows } = await pool.query<{ id: string }>("SELECT max(id) AS id FROM migration_runs WHERE ok");
  return rows[0]?.id ? Number(rows[0].id) : null;
}

/** Admin ticks a tab Configured: only when sheet rows = loaded + exceptions. */
export async function setConfigured(email: string, tabKey: string, configured: boolean): Promise<void> {
  await withUser(email, async (c) => {
    const { rows } = await c.query<{ source_rows: number | null; loaded_rows: number | null; exception_rows: number | null }>(
      "SELECT source_rows, loaded_rows, exception_rows FROM migration_tabs WHERE tab_key = $1",
      [tabKey],
    );
    const t = rows[0];
    if (!t || t.source_rows === null) throw new Error("Run the migration first: this tab has no counts yet.");
    if (configured && t.source_rows !== (t.loaded_rows ?? 0) + (t.exception_rows ?? 0)) {
      throw new Error(`Cannot tick: sheet rows (${t.source_rows}) are not equal to loaded (${t.loaded_rows}) + exceptions (${t.exception_rows}).`);
    }
    await c.query(
      `UPDATE migration_tabs SET configured = $2, configured_by = CASE WHEN $2 THEN $3 ELSE NULL END,
              configured_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE tab_key = $1`,
      [tabKey, configured, email],
    );
  });
}

/** Marks exceptions resolved (by ids, or every open one of a tab / reason in a run). */
export async function resolveExceptions(
  email: string,
  opts: { ids?: number[]; runId?: number; tabKey?: string; reason?: string; resolved: boolean },
): Promise<number> {
  return withUser(email, async (c) => {
    if (opts.ids?.length) {
      const r = await c.query(
        "UPDATE migration_exceptions SET resolved = $2, resolved_by = $3, resolved_at = now() WHERE id = ANY($1::bigint[])",
        [opts.ids, opts.resolved, email],
      );
      return r.rowCount ?? 0;
    }
    if (!opts.runId || (!opts.tabKey && !opts.reason)) throw new Error("Pick a tab or a reason.");
    const r = await c.query(
      `UPDATE migration_exceptions SET resolved = $2, resolved_by = $3, resolved_at = now()
        WHERE run_id = $1 AND ($4::text IS NULL OR tab_key = $4) AND ($5::text IS NULL OR reason = $5) AND resolved <> $2`,
      [opts.runId, opts.resolved, email, opts.tabKey || null, opts.reason || null],
    );
    return r.rowCount ?? 0;
  });
}
