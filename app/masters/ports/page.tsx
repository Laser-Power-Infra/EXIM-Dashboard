import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:ports">
      <MasterPageFrame title="M5 Port" subtitle="Shared by all companies. Port codes as on ICEGATE (INCCU1, INNSA1, INJNB…)." done={done}>
        <MasterSection master="ports" ctx={ctx} />
      </MasterPageFrame>
    </Shell>
  );
}
