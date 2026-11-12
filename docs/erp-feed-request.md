# Request: ERP data for the EXIM dashboard

To: Vikas (ERP)
From: the EXIM team

Vikas, we need eight lists from the ERP so that the EXIM dashboard can show, for every import
purchase order and every export contract, what has been shipped, received, paid and what is
still outstanding. Nothing has to be built on your side beyond a Google Sheet that refreshes
itself once a day.

## What we need from you

1. One Google Sheet with **one tab per list** below (or one sheet per list, whichever is easier).
2. The **first row of each tab holds the column names** given below. The order does not matter
   and small differences in spelling are fine ("PO Number", "P.O. No" and "PO no" are all read
   the same). Extra columns are ignored.
3. The data **refreshes once a day**, early morning, with the full list each time (not only the
   new rows). Rows from 1 April 2018 onwards are enough.
4. The sheet is shared as **"Anyone with the link can view"**. No password or login is involved,
   so please keep it to the columns listed here.
5. Send us the link of each tab (open the tab, copy the address from the browser). We paste it
   once on the dashboard page **ERP, payments, LC and BG** (`/erp`) and the data flows from then on.

If a daily Google Sheet is not possible, a CSV file at a fixed `https://` address works the
same way. A CSV can also be uploaded by hand on the same page while the automatic refresh is
being set up.

## Rules that apply to every list

- **Company**: every row says which company it belongs to: Laser, GMD (G.M. Dalui & Sons) or
  Dailmer. The name as the ERP writes it is fine.
- **Dates**: day first, for example `05-Nov-2026` or `05/11/2026`. `2026-11-05` is also read.
- **Amounts and quantities**: plain numbers, no currency sign and no text in the cell.
- **Currency**: the three-letter code (USD, EUR, INR).
- **Numbers of documents** (PO no, contract no, LC no, invoice no, shipping bill no, bill of
  entry no): exactly as in the ERP, for example `PU22Y-00059` or `S223Y-00002`. These are what
  link one list to another and to the customs records, so they matter most.
- Columns marked "if any" may be left blank; all others are needed on every row.
- Please do not include consultant fees or rates, or any password.

## The eight lists

### 1. Export contracts (one row per contract item)

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| Contract no | Contract number as in the ERP |
| Contract date | Date of the contract |
| Party | Buyer name |
| Country | Country of the buyer (if any) |
| Item code | ERP item code |
| Item name | Item description (if any) |
| Qty | Contracted quantity |
| UOM | Unit of the quantity, for example KM (if any) |
| Rate | Price per unit (if any) |
| Currency | Currency of the contract |
| Value | Value of the row in that currency |

### 2. Export invoices (one row per invoice item)

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| Invoice no | Export invoice number |
| Invoice date | Date of the invoice |
| Contract no | Contract the invoice is raised against |
| Party | Buyer name (if any) |
| Item code | ERP item code |
| Qty | Invoiced quantity |
| Value | Value of the row in the invoice currency |
| Currency | Currency of the invoice |
| Shipping bill no | Shipping bill number, once filed (if any) |
| Dispatch date | Date the goods left the factory (if any) |

### 3. Import purchase orders (one row per PO item)

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| PO no | Purchase order number as in the ERP |
| PO date | Date of the purchase order |
| Supplier | Supplier name |
| Country | Country of the supplier (if any) |
| Item code | ERP item code |
| Item name | Item description (if any) |
| Qty | Ordered quantity |
| UOM | Unit of the quantity, for example KG (if any) |
| Rate | Price per unit (if any) |
| Currency | Currency of the PO |
| Value | Value of the row in that currency |
| LC no | LC opened for this PO (if any) |

### 4. Goods receipt notes, GRN (one row per item received)

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| GRN no | Goods receipt note number |
| GRN date | Date the goods were received |
| PO no | Purchase order the goods were received against |
| Item code | ERP item code |
| Qty received | Quantity received |
| BOE no | Bill of entry number the goods were cleared on (if any) |

### 5. Export payments received (one row per receipt, from the customer ledgers)

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| Date | Date the money was credited |
| Customer ledger | Customer ledger name |
| Contract no | Contract the payment is against (this or the invoice no) |
| Invoice no | Invoice the payment is against (this or the contract no) |
| Amount | Amount received, in the currency of the row |
| Currency | Currency received |
| Bank | Bank account the money came into (if any) |
| Realised INR | Rupees credited by the bank (if any) |

### 6. Import payments made (one row per payment, from the supplier ledgers)

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| Date | Date the money was paid |
| Supplier ledger | Supplier ledger name |
| PO no | Purchase order the payment is against |
| Kind | One of: Advance, Against documents, LC retirement |
| Amount | Amount paid, in the currency of the row |
| Currency | Currency paid |
| Bank | Bank account the money was paid from (if any) |
| INR amount | Rupees debited by the bank (if any) |

### 7. Letters of credit, LC

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| LC no | LC number given by the bank |
| Issuing bank | Bank that issued the LC |
| Beneficiary | Party the LC is in favour of |
| Amount | LC amount |
| Currency | Currency of the LC |
| Issue date | Date the LC was issued |
| Expiry date | Date the LC expires |
| PO no | Import PO the LC was opened for (if any) |
| Contract no | Export contract the LC was received for (if any) |
| Retirement status | Open, Partly retired or Retired |

### 8. Bank guarantees, BG

| Column | What goes in it |
|---|---|
| Company | Laser, GMD or Dailmer |
| BG no | Guarantee number given by the bank |
| Type | Performance, Advance payment, Bid bond, EMD and so on |
| Issuing bank | Bank that issued the guarantee |
| Beneficiary | Party the guarantee is in favour of |
| Amount | Guarantee amount |
| Issue date | Date the guarantee was issued |
| Expiry date | Date the guarantee expires |
| Contract no | Export contract the guarantee was given for (if any) |
| Status | Live, Extended, Closed or Returned |

**About lists 7 and 8.** LCs and BGs are kept today in the Smartsheet list "LC & BG Requirement",
not in the ERP. For now they reach the dashboard the same way as the other lists: a Google
Sheet tab (or CSV link) with the columns above, refreshed daily. Whoever keeps the Smartsheet
can publish it or copy it into the shared Google Sheet; we do not need access to Smartsheet
itself.

## What you get back

A ready-made empty file for each list, with exactly these headers, can be downloaded from the
`/erp` page ("Download template CSV" on each card). If a column is missing or misnamed, the
page says which one, and keeps the previous day's data until it is fixed.

---

## For whoever runs the dashboard

- Paste each link in its card on `/erp` and press **Save link and load**. A Google Sheets link
  is accepted with or without a tab `gid` (without one, the first tab is read); a published
  ("Publish to the web") link and a direct `https://` CSV link also work. Links that are not
  `https://` are refused.
- Daily refresh: schedule `POST /api/erp/sync` with the header `x-api-key`, whose value comes
  from the environment variable `SYNC_API_KEY` (the same key the sheet sync uses). It reloads
  every feed that has a link and returns one result per feed.
- Manual load of one list: `POST /api/erp/<feed>/upload` with the CSV as the request body, or
  the **Upload CSV** button on the card. `<feed>` is one of `export-contracts`,
  `export-invoices`, `import-pos`, `grn`, `receipts`, `payments`, `lc`, `bg`.
- A load replaces that list completely. A load that fails leaves the earlier rows in place.
- The feed needs no credentials of its own. No password, token or OTP is stored anywhere.
