import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:parties">
      <MasterPageFrame title="M2 Party" subtitle="Customers, consignees, buyers and suppliers of the company picked in the header. Fed by the ERP feed and the sheet consignees." done={done}>
        <MasterSection master="parties" ctx={ctx} />
      </MasterPageFrame>
    </Shell>
  );
}
