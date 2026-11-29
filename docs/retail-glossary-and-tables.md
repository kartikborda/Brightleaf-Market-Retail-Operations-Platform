# Brightleaf Market — Retail Glossary, File Types & Database Guide

A plain-English guide to every retail term, Hub file type, and database table in this project—written so you can easily understand and explain the system.

---

## Part 1: Retail & Domain Terms (Simple Explanations)

### Cash Drawer & Shift Terms
- **Opening Float (`openingFloat`)**: The starting cash put into the register drawer at the beginning of a shift (e.g., `$300.00` in bills and coins) so the cashier can make change for customers.
- **Cash Drop (`CASH_DROP`)**: When a cash drawer gets too full during a shift, the cashier puts excess cash (e.g., `$150.00`) into a numbered envelope (`envelopeNo`) and drops it into the store safe. This reduces the cash left in the drawer.
- **Cancelled Cash Drop (`status="CANCELLED"`)**: A cashier started a cash drop on the screen but cancelled it before putting money in the safe (`amount="0.00"`). It is **not** subtracted from expected cash.
- **Counted Cash (`countedCash`)**: The actual physical cash the cashier/shift lead counts in the drawer at the end of the shift.
- **Expected Cash**: What *should* be in the drawer based on transactions:  
  `Opening Float + Cash Taken (net of change, minus cash refunds) - Completed Cash Drops`.  
  If `Counted Cash` ≠ `Expected Cash`, the drawer is **Over** (extra cash) or **Short** (missing cash).

### Transaction & Exception Terms
- **Line Void (`status="VOID"` / `"voided": true`)**: The cashier scanned an item by mistake and removed that single line *before* the customer paid. The rest of the sale still completed. Voided lines are **excluded** from net sales.
- **Cancelled Transaction (`status="CANCELLED"`)**: A customer abandoned their basket at the register before paying (it has item lines, **no tenders**). Cancelled transactions are **excluded** from net sales.
- **Refund (`REFUND`)**: A customer returned an item and got money back. Quantities, line amounts, tax, and tender amounts are **negative** (e.g., `-$3.75`). `originalSeq` links back to the original sale.
- **No-Sale (`NO_SALE`)**: The cashier opened the cash drawer without ringing up a sale (e.g., to make change). Tracked in the **Watch List** because frequent no-sales can be a loss-prevention red flag.

### Sales, Tax & Gift Card Terms
- **Net Sales**: Total value of all non-voided item lines on completed `SALE` and `REFUND` transactions, **before tax**.
- **Bottle Deposit (Dept `51`) & Bag Fee (Dept `50`)**: Small regulatory charges (`$0.10`). Per Brightleaf's rules, both count in **Net Sales**.
- **Open Department (`dept="99"`, `OPEN DEPT`)**: When a cashier types in a manual dollar amount without scanning a barcode (`itemCode` / `variant` missing). Retained and flagged for review.
- **Gift Card Load (`GiftCardLine` / `lineType="giftcard"`)**: A customer pays `$25.00` to load money onto a gift card. This is **not** a sale and **not** taxed—it is a **liability** (money the store owes the customer in future goods).
- **`GIFT` Tender**: A customer *paying* for groceries using an existing gift card. This **is** a normal payment method (tender), just like cash or card.
- **Grand Total**: `Net Sales + Tax + Gift Card Loads` = **Sum of all Tenders**.
- **Counter (`R*`) vs Self-Checkout (`K*`)**: Devices starting with `R` (`R1`, `R2`) are staffed counter registers; devices starting with `K` (`K1`, `K2`) are unattended self-checkout kiosks (`staff="0"`).

### Identity, Sequence & File Terms
- **`itemCode + variant`**: A product's true ID. Variant `000` is the base item (e.g., 12oz coffee); `001` is a size/pack variant (e.g., 16oz coffee) with its own price.
- **`seq` (Transaction Sequence)**: Unique, increasing number per store for every register event (`SALE`, `REFUND`, `NO_SALE`, `CASH_DROP`). Used for **transaction-level idempotency** `(storeId, seq)`.
- **`batchSeq`**: Just the file batch counter (1, 2, 3...) for `TLOG` files—**not** a transaction ID.
- **`businessDate` vs Timestamp**: `businessDate` (`2026-10-01`) is the store's accounting day from inside the file. A delayed file might be written the next morning, so we never guess `businessDate` from file modification time.
- **Quarantine**: When a file is damaged/corrupt (cannot be parsed), we record it as `QUARANTINED` with the error reason in our database and keep processing other files—without ever deleting or moving the original file in `outbox/`.

### Price Change & Invoice Terms
- **`changeId`**: Unique ID for an outbound price-change XML file (e.g., `CHG-20261020-0001`).
- **`ACK` / `PARTIAL` / `REJ`**:
  - `ACK` (`APPLIED`): All items in the change file succeeded.
  - `ACK` (`PARTIAL`): Some items applied, some failed with item error codes (e.g., `E315` description > 24 chars), so the failed items can be fixed and re-sent with a new `changeId`.
  - `REJ`: Whole file rejected (e.g., `E410` trying to edit business accounts via file); nothing applied.
- **Unit Cost**: `caseCost ÷ unitsPerCase` (e.g., `$36.00 ÷ 12 = $3.00` per unit).
- **Margin %**: `((sellingPrice - unitCost) ÷ sellingPrice) × 100`.

---

## Part 2: Every Hub & Data File Type (What It Is & Its Use Case)

| File Pattern | Written By | Use Case in This Project |
|---|---|---|
| `TLOG_<store>_<batchSeq>.xml` / `.json` | Hub (`outbox/`) | Raw register/kiosk events (sales, refunds, voids, no-sales, cash drops). Feeds **Dashboard**, **Transaction Explorer**, **Reconciliation**, and **Ask Your Stores**. |
| `SHIFT_<store>_<yyyymmdd>_<shiftNo>.xml` / `.json` | Hub (`outbox/`) | End-of-shift cash summary (`openingFloat`, `countedCash`). Used in **Reconciliation** to check if the cash drawer is over/short. |
| `EOD_<store>_<yyyymmdd>.xml` / `.json` | Hub (`outbox/`) | End-of-day store summary (totals by department, tender, tax, gift cards). Compared against recomputed TLOGs in **Reconciliation**. |
| `PRICELIST_<store>.xml` | Hub (`outbox/`) | Full store item catalog, departments, and tax groups. Feeds **Price List**, **Invoice Matching (5A)**, and **Price Change validation**. |
| `<changeId>_<store>.xml` | Our Backend (`inbox/`) | Outbound v2 XML file requesting price updates, new items, or deactivations. Written atomically via `.tmp` → rename. |
| `ACK_<store>_<changeId>.xml` | Hub (`outbox/`) | Hub confirmation (`APPLIED`, `PARTIAL`, `REJECTED`, `ALREADY_APPLIED`) with per-item results. Updates `change_files` and `price_list_items`. |
| `REJ_<store>_<changeId>.xml` | Hub (`outbox/`) | Whole-file rejection (e.g., `E301` bad store, `E302` bad XML, `E410` disallowed maintenance). |
| `master/stores.csv`, `devices.csv`, `staff.csv` | Static Master Data | Reference lists of stores, registers/kiosks, and staff. Used to display names and flag unknown IDs in TLOGs. |
| `business_accounts.csv` | Static Master Data | Local business charge accounts (`BA-0001`..`BA-0006`). Maintained at Hub terminal only; used for **Monthly Statements**. |
| `invoices/*.pdf`, `*.jpg` | Uploaded in UI | Supplier invoices (Cascade, Greenline, Harbor, Pacific, Sunrise, Valley Fresh) used in **Module 5A** for AI extraction and margin calculation. |

---

## Part 3: Every Database Table & Its Purpose (22 Tables)

### 1. Master Reference Tables
- **`stores`**: Stores `BL01` (Riverside) and `BL02` (Old Town), address, and timezone. Parent of `devices` and `staff`.
- **`devices`**: Registers (`R1`, `R2`) and self-checkout kiosks (`K1`, `K2`) per store. Used to split Counter vs Self-Checkout sales.
- **`staff`**: Cashiers and shift leads (`201`–`302`). Used to show staff names on the Watch List and flag unknown staff IDs.
- **`departments`**: Department codes (`10` Coffee, `12` Bakery, `50` Bags, `51` Bottle Deposit, `99` Open Dept) and names.
- **`tax_groups`**: Tax rates (`T0` 0%, `T1` 8.00%, `T2` 9.50%).
- **`price_list_items`**: Current catalog per store keyed by `(store_id, item_code, variant)`. Used for `/pricing` and invoice matching (`5A`).

### 2. Import & Transaction Tables
- **`processed_files`**: Tracks every file seen in `runtime/outbox/` by SHA-256 `content_hash` (`IMPORTED` or `QUARANTINED`), counts accepted/duplicates/flagged, and error reasons. Prevents duplicate file imports.
- **`transactions`**: Header for each POS event (`SALE`, `REFUND`, `NO_SALE`, `CASH_DROP`), unique by `(store_id, seq)`. Stores `business_date`, totals, and `flagged` status.
- **`transaction_lines`**: Every item scanned/keyed on a transaction (`quantity` up to 3 decimals for weight items, `unit_price`, `amount`, `voided`, `flagged`). Child of `transactions`.
- **`transaction_tenders`**: How the customer paid (`CASH`, `CARD`, `MOBILE`, `GIFT`, `ACCOUNT`), including `tendered`, `change`, card last 4, wallet, or `account_id`. Child of `transactions`.
- **`transaction_taxes`**: Tax amount per tax group (`T0`/`T1`/`T2`) on a transaction. Child of `transactions`.
- **`gift_card_activity`**: Gift card loads (`LOAD`, card last 4, amount)—kept separate from sales. Child of `transactions`.
- **`cash_drops`**: Envelope number, amount, and status (`OK` / `CANCELLED`) for `CASH_DROP` transactions. 1-to-1 child of `transactions`.

### 3. Hub Summary Tables (for Reconciliation)
- **`shift_summaries`**: Stores the Hub's `SHIFT` close report (`opening_float`, `counted_cash`, JSON breakdowns), unique per `(store_id, business_date, shift_no)`.
- **`eod_summaries`**: Stores the Hub's `EOD` close report (`reported_transactions`, `reported_net_sales`, `reported_tax`, `reported_grand_total`, JSON breakdowns), unique per `(store_id, business_date)`.

### 4. Price Change & Business Account Tables
- **`change_files`**: Tracks every outbound price change XML sent to `runtime/inbox/` (`change_id`, `status`: `PENDING`/`APPLIED`/`PARTIAL`/`REJECTED`, error code).
- **`change_file_items`**: Each item inside a `change_files` batch (old price, new price, per-item Hub `result`, error code).
- **`business_accounts`**: Accounts from `business_accounts.csv` (`credit_limit`, `terms`, `ACTIVE`/`SUSPENDED`).
- **`account_charges`**: Completed `ACCOUNT` tender charges linked to a `business_account`, unique per `(store_id, transaction_seq, account_id)`. Used to generate monthly statements.

### 5. AI Feature Tables (Modules 5A & 5B)
- **`invoices`**: Uploaded supplier invoice metadata (`supplier_name`, `invoice_number`, `invoice_total`, `status`: `DRAFT`/`APPROVED`, raw `ai_extraction` JSON).
- **`invoice_lines`**: Extracted line items, deterministic `unit_cost`, matched catalog item (`matched_item_code` + `matched_variant`), confidence, and `margin_percent`.
- **`ask_query_logs`**: Audit trail of every plain-English question in Module 5B, which allowlisted tool was selected, validated parameters, and row count returned.
