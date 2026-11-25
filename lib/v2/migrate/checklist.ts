/** Section 4 of Puja's document: where each of the 26 sheet tabs goes, in the document's order. */
export interface ChecklistTab {
  no: number;
  tabKey: string; // lib/tabs.ts key
  title: string; // sheet tab name
  goesTo: string;
  note: string; // the document's migration note
}

export const CHECKLIST: ChecklistTab[] = [
  { no: 1, tabKey: "master-sheet", title: "MASTER SHEET", goesTo: "Roles + Pending-entry list", note: "Re-assign names with Puja; old 2023 names are not carried over" },
  { no: 2, tabKey: "all-application", title: "ALL APPLICATION", goesTo: "1 DGFT Applications; consultant bills to a restricted sub-table", note: "Split licence-type rows into Module 2; drop #N/A cells; fix col L header" },
  { no: 3, tabKey: "export-details", title: "EXPORT DETAILS AS PER ADVANCE LICENCE", goesTo: "2 Authorisations (export obligation lines)", note: "Split \"contract@party\" into two fields" },
  { no: 4, tabKey: "import-details", title: "IMPORT DETAILS AS PER ADVANCE LICENCE", goesTo: "2 Authorisations (import entitlement lines)", note: "Check HSN against Item master" },
  { no: 5, tabKey: "inv-letter", title: "INV LETTER", goesTo: "3 Invalidation Letters", note: "Convert all qty to the Item master UOM" },
  { no: 6, tabKey: "icegate-boe", title: "MASTER-ICEGATE-BOE", goesTo: "4 Bills of Entry (header)", note: "Merge with tab 7 on BE no" },
  { no: 7, tabKey: "boe", title: "Bill of Entry (BOE)", goesTo: "4 Bills of Entry (lines)", note: "\"Not in ERP\"/\"No License\" -> blank + flag" },
  { no: 8, tabKey: "rm-item-master", title: "RM ITEM MASTER", goesTo: "M3 Item", note: "Fill missing factors" },
  { no: 9, tabKey: "licence-validity", title: "Sheet25", goesTo: "2 Authorisations (computed balances)", note: "Restore leading zero; drop pasted cols Z–AA; balances become calculated, not typed" },
  { no: 10, tabKey: "authorisations", title: "OTHERS", goesTo: "1 DGFT Applications", note: "De-duplicate against tab 2" },
  { no: 11, tabKey: "rodtep-vs-sb", title: "RODTEP VS SHIPPING BILL", goesTo: "6 Benefits & Scrips", note: "Trim spaces; flag blank SB rows" },
  { no: 12, tabKey: "po-master", title: "PO MASTER-PU", goesTo: "ERP PO feed", note: "Empty – nothing to move" },
  { no: 13, tabKey: "icegate-sb", title: "MASTER-ICEGATE-SB", goesTo: "5 Shipping Bills (header)", note: "Merge with tab 15 on SB no; backfill missing 2024–2026 SBs from ICEGATE" },
  { no: 14, tabKey: "form-responses", title: "Form Responses 1", goesTo: "9 Documents", note: "Attach each file to its SB/BE" },
  { no: 15, tabKey: "shipping-bill", title: "SHIPPING BILL", goesTo: "5 Shipping Bills + 6 Benefits (drawback)", note: "Per-RM columns become RM-consumed lines; rebuild drawback from source, never copy #REF!" },
  { no: 16, tabKey: "sheet37", title: "Sheet37", goesTo: "—", note: "Empty – confirm with Puja, nothing to move" },
  { no: 17, tabKey: "meis-rates", title: "MEIS %", goesTo: "M7 Scheme & rates", note: "Flatten multi-row header" },
  { no: 18, tabKey: "meis-country", title: "MEIS COUNTRY CODE MASTER", goesTo: "M4 Country", note: "—" },
  { no: 19, tabKey: "meis-recvd", title: "MEIS RECVD STATUS", goesTo: "6 Benefits & Scrips (MEIS)", note: "History; status computed from validity" },
  { no: 20, tabKey: "sb-vs-contract", title: "SHIPPING BILL VS CONTRACT", goesTo: "5 Shipping Bills (contract field)", note: "94 SBs to map with ERP contracts" },
  { no: 21, tabKey: "e-brc", title: "E-BRC", goesTo: "7 Realisation", note: "Fix date formats; amounts to numbers" },
  { no: 22, tabKey: "brc-status", title: "BRC STATUS", goesTo: "7 Realisation", note: "Split the two side-by-side tables" },
  { no: 23, tabKey: "notification", title: "NOTIFICATION", goesTo: "8 Compliance Register (deficiencies)", note: "Link each notice to its application by file no" },
  { no: 24, tabKey: "aeo", title: "AEO", goesTo: "8 Compliance Register (AEO)", note: "One row per deficiency point with reply and status" },
  { no: 25, tabKey: "epcg", title: "epcg", goesTo: "2 Authorisations (EPCG)", note: "Fix 11-digit licence no; one HSN per line" },
  { no: 26, tabKey: "ce-certificate", title: "CE CERTIFICATE", goesTo: "8 Compliance Register (certificates + fees)", note: "Fees visible only to finance roles" },
];

export const checklistByKey = new Map(CHECKLIST.map((t) => [t.tabKey, t]));
