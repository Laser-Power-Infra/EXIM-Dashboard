import type { PoolClient } from "pg";

export interface StatusStep {
  value: string;
  sort: number;
  proof_doc_type: string | null;
  is_final: boolean;
}

/** The status list (M8) of one life-cycle, in order. */
export async function statusList(c: PoolClient, listKey: string): Promise<StatusStep[]> {
  const { rows } = await c.query<StatusStep>(
    "SELECT value, sort, proof_doc_type, is_final FROM m_status_lists WHERE list_key = $1 ORDER BY sort",
    [listKey],
  );
  return rows;
}

/**
 * Entry rule 7: a status moves forward only with its proof attached. Returns null when the move is
 * allowed, else the reason. Moving back (correction) is allowed; a final status cannot be left.
 */
export async function checkStatusMove(
  c: PoolClient,
  listKey: string,
  entityTable: string,
  entityId: number | string,
  from: string | null,
  to: string,
): Promise<string | null> {
  const steps = await statusList(c, listKey);
  const target = steps.find((s) => s.value === to);
  if (!target) return `"${to}" is not in the ${listKey} status list.`;
  const current = steps.find((s) => s.value === from);
  if (current?.is_final && current.value !== to) return `"${current.value}" is final and cannot be changed.`;
  if (current && target.sort <= current.sort) return null;
  if (target.proof_doc_type) {
    const { rowCount } = await c.query(
      "SELECT 1 FROM documents WHERE entity_table = $1 AND entity_id = $2 AND doc_type = $3 LIMIT 1",
      [entityTable, entityId, target.proof_doc_type],
    );
    if (!rowCount) return `"${to}" needs the ${target.proof_doc_type.replace(/_/g, " ")} document attached first.`;
  }
  return null;
}
