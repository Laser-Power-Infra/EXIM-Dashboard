import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:agencies">
      <MasterPageFrame title="M6 Agency" subtitle="Shared by all companies. CHAs, forwarders, DGFT consultants, Chartered Engineers and banks." done={done}>
        <MasterSection master="agencies" ctx={ctx} />
      </MasterPageFrame>
    </Shell>
  );
}
