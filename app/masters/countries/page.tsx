import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:countries">
      <MasterPageFrame title="M4 Country" subtitle="Shared by all companies. ISO code and MEIS group (A/B/C), from the MEIS COUNTRY CODE MASTER tab." done={done}>
        <MasterSection master="countries" ctx={ctx} />
      </MasterPageFrame>
    </Shell>
  );
}
