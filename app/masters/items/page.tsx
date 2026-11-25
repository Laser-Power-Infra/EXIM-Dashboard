import { Shell } from "@/components/shell";
import { MasterPageFrame, MasterSection, pageContext } from "@/components/v2/masters/master-section";

export const dynamic = "force-dynamic";

export default async function ItemsPage({ searchParams }: { searchParams: Promise<{ edit?: string; done?: string }> }) {
  const { edit, done } = await searchParams;
  const ctx = await pageContext(edit);
  return (
    <Shell active="masters:items">
      <MasterPageFrame
        title="M3 Item"
        subtitle="ERP item codes of the company picked in the header, with the master UOM, HSN, matching import name and multiplying factor (from RM ITEM MASTER and the ERP item master)."
        done={done}
      >
        <MasterSection
          master="items"
          ctx={ctx}
          intro="Quantities on documents are converted to the item's UOM with the multiplying factor. Items with no factor are listed under Pending entry."
        />
        <MasterSection
          master="uom"
          ctx={ctx}
          intro="Unit conversions used when a document's unit differs from the item's (KG and MT, KM and MTR…). Shared by all companies."
        />
      </MasterPageFrame>
    </Shell>
  );
}
