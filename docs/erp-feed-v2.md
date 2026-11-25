# ERP feed for the EXIM app v2 (for Vikas)

One Google Sheet (or a read-only DB view exported as CSV), refreshed automatically **at least twice a day**,
with **one tab per list below** and history from the earliest year in ERP. The EXIM app reads it on its own at
08:00 and 14:00 IST (`POST /api/v2/feeds/erp/run`) and never writes back: ERP values are not edited in the app;
corrections go back to ERP.

## How to share it

- Share the sheet as **"Anyone with the link can view"** (the app reads the CSV export; no Google login).
- Name the tabs **exactly** as the headings below (e.g. `Item master`). Then one link to the whole sheet is
  enough (server setting `ERP_FEED_SHEET_URL`). Or give one link per tab (`…/edit#gid=…`); an admin pastes
  them on **/feeds → ERP sheet links**.
- **Row 1 = column names** (a title line or two above is tolerated). Case, spaces and punctuation in a name do
  not matter, and the "also accepted as" spellings work too.
- **Every tab has a `Company` column**: Laser, GMD or Dailmer (any spelling containing LASER / LPIPL, GMD /
  DALUI, DAILMER). Rows with another company are kept but not mapped.
- Dates: `dd-mm-yyyy`, `dd/mm/yyyy`, `dd-Mon-yyyy` or `yyyy-mm-dd`. Numbers: plain or with commas, no currency
  sign needed. Licence numbers: 10 digits (a lost leading zero is put back).
- A **required** column that is missing makes that tab fail (its last good rows stay in the app and the
  failure is alerted). A blank required cell is only a warning.
- Do not delete rows for corrections; correct them in ERP. The app re-reads the whole tab every time.

## What each tab is matched on

| Tab | Matched to | Key |
|---|---|---|
| Export sales contracts | Shipping bill → contract | Contract no |
| Export invoices & dispatches | Shipping bill: contract no and invoice no; FOB check | Shipping bill no (digits) |
| Import purchase orders | BE lines: LC no and licence no | PO no (on the BE line, from GRN) |
| GRN history | BE lines: PO no and GRN no | BOE no + item code (or PO no) |
| Domestic POs against invalidation | Invalidation letter lines: qty supplied (and PO no when blank) | PO no; else letter ARN / licence + item code or supplier |
| Export receipts | Realisation: payments received | Invoice no, else contract no → shipping bill |
| Import payments | Bill of entry: payment status and date | PO no on the BE lines |
| Freight, CHA & clearing expenses | Kept as a list (landed cost / export cost) | BE no, SB no, PO no, invoice no |
| Item master | M3 Item (source ERP) | Company + Item code |
| Party master | M2 Party (source ERP) | Company + Party code |

Masters: a new ERP item/party is added; an ERP row nobody has edited in the app follows ERP. Once a person
edits it in the app, an ERP difference goes to the review list instead of overwriting it. On checked module
records (BE, SB, realisation) a different ERP value also goes to the review list; blank links are filled.

## Columns per tab

### 1. Tab "Export sales contracts"

Used for: SB → contract link; licence export obligation. Every export contract with its buyer, item, quantity and value. One row per contract item.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Contract no | Yes | text | Contract number as in the ERP, for example S223Y-00002 | Contract, Contract ref, Contract ref no, Export contract no, Sales contract no, Sale contract no, SC no, Sales order no, SO no, Order no |
| Contract date | Yes | date | Date of the contract | Date, Order date, SO date, SC date |
| Party | Yes | text | Buyer name | Party name, Customer, Customer name, Buyer, Buyer name, Consignee |
| Country | No | text | Country of the buyer | Country name, Destination country, Origin country, Country of origin, Destination |
| Item code | Yes | text | ERP item code | Item, Item no, Product code, Material code, Part no, Part code |
| Item name | No | text | Item description | Item description, Description, Product name, Material name, Product, Material |
| Qty | Yes | number | Contracted quantity | Contract qty, Order qty |
| UOM | No | text | Unit of the quantity, for example KG or KM | Unit of measure, Unit of measurement, Units, Qty unit |
| Rate | No | number | Price per unit, in the currency of the row | Unit rate, Unit price, Price |
| Currency | Yes | text | Currency code, for example USD, EUR or INR | Curr, Cur, Currency code, CCY, FC |
| Value | Yes | number | Contract value of the row, in the currency of the row | Amount, Contract value, Order value, Total value, Total amount, Value FC |

### 2. Tab "Export invoices & dispatches"

Used for: SB → contract and invoice; FOB check. Every export invoice, the contract it belongs to and the shipping bill it went out on.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Invoice no | Yes | text | Export invoice number | Invoice, Inv no, Export invoice no, Bill no, Invoice ref |
| Invoice date | Yes | date | Date of the invoice | Date, Inv date, Bill date |
| Contract no | Yes | text | Contract the invoice is raised against | Contract, Contract ref, Contract ref no, Export contract no, Sales contract no, Sale contract no, SC no, Sales order no, SO no, Order no |
| Party | No | text | Buyer name | Party name, Customer, Customer name, Buyer, Buyer name, Consignee |
| Item code | Yes | text | ERP item code | Item, Item no, Product code, Material code, Part no, Part code |
| Qty | Yes | number | Invoiced quantity | Invoice qty, Inv qty, Dispatch qty |
| Value | Yes | number | Invoice value of the row, in the currency of the row | Amount, Invoice value, Invoice amount, Total value, Total amount, Value FC |
| Currency | Yes | text | Currency code, for example USD, EUR or INR | Curr, Cur, Currency code, CCY, FC |
| Shipping bill no | No | text | Shipping bill number, once filed | SB no, S B no, Shipping bill, SHB no, Ship bill no |
| Dispatch date | No | date | Date the goods left the factory | Despatch date, Date of dispatch, Shipment date |
| Commercial invoice no | No | text | Commercial invoice number when it differs from the ERP invoice no | Commercial inv no, CI no |
| FOB | No | number | FOB value of the row, in the currency of the row | FOB value, FOB FC |
| Exchange rate | No | number | Rate used to convert to INR | Ex rate, Exch rate, Conversion rate |
| DI/MC no | No | text | Dispatch instruction / material challan number | DI no, MC no, DI MC no |
| Container no | No | text | Container number(s) | Container, Container nos |

### 3. Tab "Import purchase orders"

Used for: BE → PO link; LC no on BE lines; licence import use. Every import purchase order with its supplier, item, value and the LC opened for it. One row per PO item.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| PO no | Yes | text | Purchase order number as in the ERP, for example PU22Y-00059 | PO, P O no, Purchase order, Purchase order no, Import PO no, PO ref, PO ref no |
| PO date | Yes | date | Date of the purchase order | Date, Order date, Purchase order date |
| Supplier | Yes | text | Supplier name | Supplier name, Vendor, Vendor name, Party, Party name, Seller |
| Country | No | text | Country of the supplier | Country name, Destination country, Origin country, Country of origin, Destination |
| Item code | Yes | text | ERP item code | Item, Item no, Product code, Material code, Part no, Part code |
| Item name | No | text | Item description | Item description, Description, Product name, Material name, Product, Material |
| Qty | Yes | number | Ordered quantity | PO qty, Order qty |
| UOM | No | text | Unit of the quantity, for example KG or KM | Unit of measure, Unit of measurement, Units, Qty unit |
| Rate | No | number | Price per unit, in the currency of the row | Unit rate, Unit price, Price |
| Currency | Yes | text | Currency code, for example USD, EUR or INR | Curr, Cur, Currency code, CCY, FC |
| Value | Yes | number | PO value of the row, in the currency of the row | Amount, PO value, PO amount, Order value, Total value, Total amount, Value FC |
| LC no | No | text | LC opened for this PO, blank when there is none | LC, L C no, Letter of credit, Letter of credit no, LC ref, LC ref no |
| Licence no | No | text | Advance licence / EPCG number when the ERP marks it (10 digits) | Licence, License no, License, Advance licence no, Advance license no, Adv lic no, Authorisation no, AL no |

### 4. Tab "GRN history"

Used for: BE → GRN link; import reconciliation. Every receipt of imported goods, the PO it was received against and the bill of entry it came in on.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| GRN no | Yes | text | Goods receipt note number | GRN, GRN ref, Goods receipt no, Goods receipt note no, MRN no, Receipt no, VR no |
| GRN date | Yes | date | Date the goods were received | Date, Receipt date, MRN date |
| PO no | Yes | text | Purchase order the goods were received against | PO, P O no, Purchase order, Purchase order no, Import PO no, PO ref, PO ref no |
| Item code | Yes | text | ERP item code | Item, Item no, Product code, Material code, Part no, Part code |
| Qty received | Yes | number | Quantity received | Received qty, Qty, GRN qty, Receipt qty, Accepted qty |
| BOE no | No | text | Bill of entry number the goods were cleared on | BE no, B E no, Bill of entry, Bill of entry no, BOE |

### 5. Tab "Domestic POs against invalidation"

Used for: Invalidation letter lines: quantity supplied. Every domestic purchase order placed against an invalidation letter, with the quantity received.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| PO no | Yes | text | Domestic purchase order number | PO, Purchase order no, PO ref |
| PO date | No | date | Date of the purchase order | Date, Order date |
| Supplier | Yes | text | Supplier name | Supplier name, Vendor, Vendor name, Party, Party name |
| Item code | Yes | text | ERP item code | Item, Item no, Product code, Material code, Part no, Part code |
| Item name | No | text | Item description | Item description, Description, Material name |
| Qty | Yes | number | Ordered quantity | PO qty, Order qty |
| UOM | No | text | Unit of the quantity | Unit, Unit of measure |
| Qty received | No | number | Quantity received so far (GRN); the PO qty is used when blank | Received qty, GRN qty, Supplied qty |
| Invalidation letter no | No | text | ARN or letter number of the invalidation letter. Give this or the licence no | Invalidation letter, Invalidation ARN, ARN, Application number, Letter no |
| Licence no | No | text | Advance licence / EPCG number when the ERP marks it (10 digits) | Licence, License no, License, Advance licence no, Advance license no, Adv lic no, Authorisation no, AL no |

### 6. Tab "Export receipts"

Used for: BRC realisation: payments received per SB. Every payment received from an export customer, with the contract or invoice it settles.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Date | Yes | date | Date the money was credited | Receipt date, Value date, Voucher date, Credit date |
| Customer ledger | Yes | text | Customer ledger name in the ERP | Customer, Customer name, Ledger, Ledger name, Party, Party name, Account name |
| Contract no | No | text | Contract the payment is against. Give this or the invoice number | Contract, Contract ref, Contract ref no, Export contract no, Sales contract no, Sale contract no, SC no, Sales order no, SO no, Order no |
| Invoice no | No | text | Invoice the payment is against. Give this or the contract number | Invoice, Inv no, Export invoice no, Bill no, Invoice ref |
| Amount | Yes | number | Amount received, in the currency of the row | Amount received, Receipt amount, Amount FC, FC amount, Value |
| Currency | Yes | text | Currency code, for example USD, EUR or INR | Curr, Cur, Currency code, CCY, FC |
| Bank | No | text | Bank account the money came into | Bank name, Bank account, Bank ledger |
| Realised INR | No | number | Rupees credited by the bank | Realized INR, INR amount, Amount INR, Realised amount INR, INR value, Rupee amount |

### 7. Tab "Import payments"

Used for: Payment status per BE. Every payment made to an import supplier: advance, against documents or LC retirement.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Date | Yes | date | Date the money was paid | Payment date, Value date, Voucher date, Debit date |
| Supplier ledger | Yes | text | Supplier ledger name in the ERP | Supplier, Supplier name, Vendor, Vendor name, Ledger, Ledger name, Party, Party name, Account name |
| PO no | Yes | text | Purchase order the payment is against | PO, P O no, Purchase order, Purchase order no, Import PO no, PO ref, PO ref no |
| Kind | Yes | text | Advance, Against documents or LC retirement | Payment kind, Payment type, Type, Nature, Nature of payment, Payment mode |
| Amount | Yes | number | Amount paid, in the currency of the row | Amount paid, Payment amount, Amount FC, FC amount, Value |
| Currency | Yes | text | Currency code, for example USD, EUR or INR | Curr, Cur, Currency code, CCY, FC |
| Bank | No | text | Bank account the money was paid from | Bank name, Bank account, Bank ledger |
| INR amount | No | number | Rupees debited by the bank | Amount INR, INR value, Rupee amount, INR, Debit INR |

### 8. Tab "Freight, CHA & clearing expenses"

Used for: Landed cost; export cost (kept as a list). Every freight, CHA and clearing bill with the BE/SB or PO/invoice it belongs to.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Vendor | Yes | text | CHA, forwarder or transporter | Vendor name, Party, Party name, Supplier, CHA |
| Bill no | Yes | text | Vendor bill number | Bill, Invoice no, Vendor bill no |
| Bill date | Yes | date | Date of the bill | Date, Invoice date |
| BE no | No | text | Bill of entry the bill is for | BOE no, Bill of entry no |
| SB no | No | text | Shipping bill the bill is for | Shipping bill no, SHB no |
| PO no | No | text | Import PO the bill is for | PO, Purchase order no |
| Invoice no | No | text | Export invoice the bill is for | Export invoice no, Inv no |
| Expense head | Yes | text | Freight, CHA charges, port charges, demurrage and so on | Head, Expense, Ledger, Account head |
| Amount | Yes | number | Bill amount in INR | Bill amount, Value, Amount INR |
| Paid status | No | text | Paid, Part paid or Unpaid | Status, Payment status, Paid |

### 9. Tab "Item master"

Used for: M3 Item. Every ERP item with its unit, HSN and type.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Item code | Yes | text | ERP item code | Item, Item no, Product code, Material code, Part no, Part code |
| Item name | Yes | text | Item name in the ERP | Name, Item description, Description, Material name |
| UOM | No | text | Stock unit | Unit, Unit of measure, Stock UOM |
| HSN | No | text | HSN code | HSN code, HS code, Tariff code |
| Type | No | text | RM, FG or capital goods | Item type, Category, Item category |

### 10. Tab "Party master"

Used for: M2 Party. Every ERP customer and supplier with country and address.

| Column | Required | Type | What it holds | Also accepted as |
|---|---|---|---|---|
| Company | Yes | text | Laser, GMD or Dailmer | Company name, Company code, Entity, Entity name, Firm, Firm name, Firms name, Organisation, Organization, Unit |
| Party code | Yes | text | ERP party / ledger code | Code, Ledger code, Customer code, Supplier code, Account code |
| Party name | Yes | text | Party name | Name, Ledger name, Customer name, Supplier name |
| Type | No | text | Customer, consignee, buyer or supplier | Party type, Category, Ledger type |
| Country | No | text | Country name or ISO code | Country name, Country code |
| Address | No | text | Address | Party address, Full address |

