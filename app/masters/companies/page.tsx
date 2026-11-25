import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:companies">
      <MasterPageFrame title="M1 Company and IEC" subtitle="Laser, GMD and Dailmer, each under its own IEC. Every record carries one of these companies. Portal passwords and OTPs are never stored here." done={done}>
        <MasterSection master="companies" ctx={ctx} />
      </MasterPageFrame>
    </Shell>
  );
}
