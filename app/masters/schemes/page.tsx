import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function SchemesPage({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:schemes">
      <MasterPageFrame
        title="M7 Scheme, rates and time limits"
        subtitle="Schemes and sub-schemes, the drawback / RoDTEP / MEIS rate tables, and every time limit the app works deadlines and alerts from. A rule change is a setting change here, not a code change."
        done={done}
      >
        <MasterSection master="schemes" ctx={ctx} intro="Scheme list from ALL APPLICATION. Inactive schemes stay for history but are not offered in dropdowns." />
        <MasterSection
          master="rates"
          ctx={ctx}
          intro="Rate per tariff item (EXPORT Schemes for drawback, MEIS % for MEIS by country group A/B/C, RoDTEP schedule). A new rate from a later date is a new row with its own Valid from."
        />
        <MasterSection
          master="rules"
          ctx={ctx}
          intro="Section 6 time limits. The defaults are what the sheet's own dates show; tick Confirmed once the DGFT consultant has confirmed a value."
        />
      </MasterPageFrame>
    </Shell>
  );
}
