import { BANDS, getAlerts, type Alert, type BandCounts } from "./alerts";
import {
  getBenefitSummary,
  getBrcSummary,
  getEpcgBlocks,
  getLicenceBalances,
  getScrips,
  type BenefitSummary,
  type BrcSummary,
  type EpcgBlock,
  type LicenceBalance,
  type ScripBalance,
} from "./balances";
import { ALL, pool, type Queryable } from "./common";
import { getAwaitingCheck, getRuleState, getSyncSources, type AwaitingCheck, type RuleState, type SyncSource } from "./health";
import { countPendingEntries, type PendingSection } from "./pending";

/** Everything the per-company dashboard (Section 6) shows. Checked records only, except "awaiting check". */
export interface Dashboard {
  company: string;
  generatedAt: string;
  benefits: BenefitSummary[];
  scrips: ScripBalance[];
  scripBalance: number;
  scripsExpiringIn60: number;
  brc: BrcSummary;
  licences: LicenceBalance[];
  licencesByStatus: { auth_type: string; status: string; count: number }[];
  licencesAwaitingCheck: number;
  epcgBlocks: EpcgBlock[];
  alerts: Alert[];
  alertCounts: BandCounts;
  /** Deadlines on records still awaiting check (not counted above). */
  uncheckedAlertCounts: BandCounts;
  pending: { counts: Record<PendingSection, number>; migrationExceptionsOpen: number; total: number };
  awaitingCheck: AwaitingCheck[];
  awaitingCheckTotal: number;
  sync: SyncSource[];
  rules: RuleState;
}

export async function getDashboard(company = ALL, q?: Queryable): Promise<Dashboard> {
  const c = await pool(q);
  const [benefits, scripsAll, brc, licences, unchecked, epcgBlocks, allAlerts, pending, awaitingCheck, sync, rules, far] =
    await Promise.all([
      getBenefitSummary(company, c),
      getScrips({ company, checked: true }, c),
      getBrcSummary(company, c),
      getLicenceBalances({ company, checked: true }, c),
      getLicenceBalances({ company, checked: false }, c),
      getEpcgBlocks({ company }, c),
      // One read of the alerts view; the bands and the awaiting-check split are counted here.
      getAlerts({ company, bands: [...BANDS], checked: "all" }, c),
      countPendingEntries(company, c),
      getAwaitingCheck(company, c),
      getSyncSources(company, c),
      getRuleState(c),
      c.query<{ d: string }>("SELECT to_char(v2_today() + coalesce(v2_rule('alert_far_days'), 0)::int, 'YYYY-MM-DD') AS d"),
    ]);
  const farDate = far.rows[0].d;
  const count = (list: Alert[]) => {
    const out = Object.fromEntries(BANDS.map((b) => [b, 0])) as BandCounts;
    for (const a of list) out[a.band]++;
    return out;
  };
  const checkedAlerts = allAlerts.filter((a) => a.checked);
  const alerts = checkedAlerts.filter((a) => a.band !== "later");
  const alertCounts = count(checkedAlerts);
  const uncheckedAlertCounts = count(allAlerts.filter((a) => !a.checked));
  const scrips = scripsAll.filter((s) => !s.is_final && s.balance > 0);
  const statusCount = new Map<string, { auth_type: string; status: string; count: number }>();
  for (const l of licences) {
    const k = `${l.auth_type}|${l.status}`;
    const e = statusCount.get(k) ?? { auth_type: l.auth_type, status: l.status, count: 0 };
    e.count++;
    statusCount.set(k, e);
  }
  return {
    company,
    generatedAt: new Date().toISOString(),
    benefits,
    scrips,
    scripBalance: scrips.reduce((s, x) => s + x.balance, 0),
    scripsExpiringIn60: scrips.filter((s) => s.expires_on && s.expires_on <= farDate).length,
    brc,
    licences,
    licencesByStatus: [...statusCount.values()].sort((a, b) => a.auth_type.localeCompare(b.auth_type) || b.count - a.count),
    licencesAwaitingCheck: unchecked.length,
    epcgBlocks: epcgBlocks.filter((b) => b.checked),
    alerts,
    alertCounts,
    uncheckedAlertCounts,
    pending,
    awaitingCheck,
    awaitingCheckTotal: awaitingCheck.reduce((s, a) => s + a.count, 0),
    sync,
    rules,
  };
}
