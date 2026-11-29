# Brightleaf Market — Complete Project & Database Overview

This document explains **every file** in the three applications (`apps/server`, `apps/frontend`, `simulator`) and **every database table** in simple, practical terms—focused on *what it does*, *why it exists*, and *its real-world use case*.

---

## Big Picture: How the 3 Apps Work Together

Brightleaf Market has two stores (`BL01` Riverside, `BL02` Old Town). Each store has an in-store PC ("the Hub") with **no REST API**. It communicates only by dropping files into `outbox/` and reading change files from `inbox/`.

```
[simulator/simulator.py]  --(copies historical files)-->  runtime/outbox/
       ^                                                        |
       | (polls every 30s)                                      v (watches & imports)
  runtime/inbox/  <--(writes .tmp -> .xml)--  [apps/server (Express + PostgreSQL)]
                                                                ^
                                                                | (HTTP REST API)
                                              [apps/frontend (Next.js UI)]
```

1. **Python Simulator (`simulator/`)**: Plays the role of the store Hub PC. Replays historical files into `runtime/outbox/` and processes price change files from `runtime/inbox/`.
2. **Backend Server (`apps/server/`)**: Watches `runtime/outbox/`, parses XML v2 and JSON v3 files, saves everything safely into PostgreSQL, runs reconciliation, handles AI invoice extraction & Q&A, and writes price change files to `runtime/inbox/`.
3. **Frontend UI (`apps/frontend/`)**: The web app the store owner/manager uses on a desktop or tablet to view sales, investigate exceptions, reconcile cash, change prices, upload supplier invoices, and ask questions in plain English.

---

## 1. Backend Server (`apps/server`)

### Configuration & Build Files

- **[package.json](file:///d:/brightleaf-market/apps/server/package.json)**  
  **Use case:** Lists all backend libraries (`express`, `prisma`, `chokidar`, `fast-xml-parser`, `decimal.js`, `zod`, `multer`) and commands (`dev`, `build`, `start`, `test`, `typecheck`, `prisma:generate`, `prisma:migrate`).
- **[tsconfig.json](file:///d:/brightleaf-market/apps/server/tsconfig.json)**  
  **Use case:** Configures TypeScript in strict mode (`NodeNext` modules) and compiles `src/` into `dist/` so you can run `npm run build && npm start` with plain Node.js.
- **[vitest.config.ts](file:///d:/brightleaf-market/apps/server/vitest.config.ts)**  
  **Use case:** Sets `fileParallelism: false` for Vitest. Because our database tests clean and re-seed PostgreSQL, running test files one after another prevents two test files from overwriting each other's rows at the same time.
- **[.env.example](file:///d:/brightleaf-market/apps/server/.env.example) / [.env](file:///d:/brightleaf-market/apps/server/.env)**  
  **Use case:** Holds environment settings (`PORT`, PostgreSQL `DATABASE_URL`, folder paths for `runtime/outbox`, `runtime/inbox`, `runtime/uploads`, and AI keys `GEMINI_API_KEY` / `OPENAI_API_KEY`). `.env.example` has safe placeholders for Git; `.env` holds your real local values.
- **[schema.prisma](file:///d:/brightleaf-market/apps/server/prisma/schema.prisma)**  
  **Use case:** The single source of truth for all 22 PostgreSQL tables, exact decimal money columns (`NUMERIC(12,2)`), and uniqueness rules that prevent duplicate imports.
- **[migration.sql](file:///d:/brightleaf-market/apps/server/prisma/migrations/20261128191624_init/migration.sql)**  
  **Use case:** The SQL script Prisma generated from `schema.prisma` to create all tables, indexes, and foreign keys in PostgreSQL.

---

### Core Server & Shared Utilities

- **[index.ts](file:///d:/brightleaf-market/apps/server/src/index.ts)**  
  **Use case:** The main startup file for the backend. When started, it:
  1. Seeds master CSV data (`stores`, `devices`, `staff`, `business_accounts`).
  2. Starts `OutboxWatcher` to import any missed files in `runtime/outbox/` and watch for new ones.
  3. Starts the Express HTTP server on port `3001` with `/api/health`, `/api/stores`, `/api/imports`, and all module routers.
- **[client.ts](file:///d:/brightleaf-market/apps/server/src/db/client.ts)**  
  **Use case:** Creates one shared `PrismaClient` instance so every service reuses the same PostgreSQL connection pool instead of opening new connections per request.
- **[money.ts](file:///d:/brightleaf-market/apps/server/src/lib/money.ts)**  
  **Use case:** Prevents JavaScript floating-point bugs (where `0.1 + 0.2 = 0.30000000000000004`). Uses `decimal.js` with `ROUND_HALF_UP`:
  - `toDecimal()` converts strings/numbers safely.
  - `fromMinor()` converts v3 JSON integer cents (like `465`) to `$4.65`.
  - `roundMoney()` / `formatMoney()` rounds to 2 decimal places.
  - `normalizeDeptCode()` unifies v3 3-digit codes (`"010"`) and v2 2-digit codes (`"10"`) to `"10"`.
- **[dates.ts](file:///d:/brightleaf-market/apps/server/src/lib/dates.ts)**  
  **Use case:** Keeps **business date** (`2026-10-01`) separate from **timestamps** (`2026-10-01 07:03:31` in v2 XML or `2026-10-10T11:03:38-07:00` in v3 JSON). Ensures a late file arriving tomorrow still counts toward today's `businessDate`.

---

### Module 1: Hub Connector, Parsers & Importer

- **[types.ts](file:///d:/brightleaf-market/apps/server/src/canonical/types.ts)**  
  **Use case:** Defines one common TypeScript shape ("canonical model") for TLOGs, Shift Summaries, EOD Summaries, Price Lists, ACKs, and REJs. Business logic only reads this common shape—it never cares whether a file came from XML v2 or JSON v3.
- **[xmlV2Parser.ts](file:///d:/brightleaf-market/apps/server/src/parsers/xmlV2Parser.ts)**  
  **Use case:** Reads Hub software v2 XML files (`TransactionLog`, `ShiftClose`, `EndOfDay`, `PriceList`, `ChangeAck`, `ChangeReject`), checks every required attribute, and converts them into the canonical model.
- **[jsonV3Parser.ts](file:///d:/brightleaf-market/apps/server/src/parsers/jsonV3Parser.ts)**  
  **Use case:** Reads Hub software v3 JSON files (`tlog/3.0`, `shift/3.0`, `endofday/3.0`), converts integer `*Minor` cents to `Decimal` dollars, normalizes lowercase kinds/methods (`"sale"` → `"SALE"`), and outputs the exact same canonical model.
- **[index.ts](file:///d:/brightleaf-market/apps/server/src/parsers/index.ts)**  
  **Use case:** Checks filenames (`TLOG_*`, `SHIFT_*`, `EOD_*`, `PRICELIST_*`, `ACK_*`, `REJ_*`), ignores `.tmp` or `.keep` files, and calls `parseXmlV2` or `parseJsonV3`.
- **[seedMaster.ts](file:///d:/brightleaf-market/apps/server/src/import/seedMaster.ts)**  
  **Use case:** Loads `data_package/master/stores.csv`, `devices.csv`, `staff.csv`, and `business_accounts.csv` into PostgreSQL on startup without modifying the source files.
- **[importService.ts](file:///d:/brightleaf-market/apps/server/src/import/importService.ts)**  
  **Use case:** Safely imports each outbox file into PostgreSQL:
  - **File-level idempotency:** Computes SHA-256 hash; if already seen, skips immediately (`DUPLICATE_SKIPPED`).
  - **Transaction-level idempotency:** Checks `(storeId, seq)`; if a batch overlaps an earlier batch, skips existing transactions.
  - **Quarantine:** If XML/JSON is damaged (like `TLOG_BL02_000047.xml` or `TLOG_BL01_000079.json`), records `QUARANTINED` + error reason in `processed_files` and keeps moving. Never touches `outbox/`.
  - **Unknown reference flagging:** If a transaction uses an unknown item, department, device, or staff ID (or open-dept sale), keeps the record and marks `flagged = true` with reasons.
  - **ACK/REJ handling:** Updates `change_files`, `change_file_items`, and `price_list_items` when the Hub responds.
- **[outboxWatcher.ts](file:///d:/brightleaf-market/apps/server/src/connector/outboxWatcher.ts)**  
  **Use case:** On server startup, scans `runtime/outbox/` in modification-time order to catch up on any files emitted while the server was offline. Then uses `chokidar` to watch for new files in real time and processes them one-by-one in a queue.

---

### Module 2: Operations Dashboard & Transaction Explorer

- **[dashboardService.ts](file:///d:/brightleaf-market/apps/server/src/dashboard/dashboardService.ts)**  
  **Use case:** Powers the owner's daily view and search screen:
  - Calculates **Net Sales** (completed `SALE`/`REFUND` non-voided lines), **Counter Sales** (`R*`), **Self-Checkout Sales** (`K*`), **Transaction Count**, **Average Basket** (`netSales / transactionCount`), and **Gift Card Loads** (kept separate as a liability).
  - Groups sales by Pacific hour (`07:00`–`21:00`), by tender type, and by department.
  - Builds a newest-first **Watch List** of voids, cancelled transactions, refunds, no-sales, and cash drops.
  - Implements multi-filter transaction search (`storeId`, date range, `department`, `tenderType`, `eventType`, text search) and full transaction detail retrieval.
- **[dashboardRoutes.ts](file:///d:/brightleaf-market/apps/server/src/routes/dashboardRoutes.ts)**  
  **Use case:** Exposes `GET /api/dates`, `GET /api/dashboard`, `GET /api/transactions`, and `GET /api/transactions/:id`.

---

### Module 3: End-of-Day Reconciliation

- **[reconciliationService.ts](file:///d:/brightleaf-market/apps/server/src/reconciliation/reconciliationService.ts)**  
  **Use case:** Independently checks whether the Hub's EOD and SHIFT summaries match the actual transaction logs:
  - Recomputes Net Sales, Tax, Gift Card Loads, Grand Total, Departments, Tenders, and Tax Groups from raw TLOGs using exact decimals.
  - Checks internal consistency of the Hub's EOD summary (do its parts add up to its stated total?).
  - Checks Shift Cash: `openingFloat + netCashTenders - completedCashDrops` (ignoring `CANCELLED` cash drops) vs `countedCash`.
  - Labels every line `MATCHED`, `MISMATCH`, or `REVIEW_REQUIRED` (if summaries are missing or files are quarantined/flagged) and provides evidence-based mismatch explanations.
- **[reconciliationRoutes.ts](file:///d:/brightleaf-market/apps/server/src/routes/reconciliationRoutes.ts)**  
  **Use case:** Exposes `GET /api/reconciliation?storeId=BL01&date=2026-10-01`.

---

### Module 4: Price List, Change Files & Business Accounts

- **[pricingService.ts](file:///d:/brightleaf-market/apps/server/src/pricing/pricingService.ts)**  
  **Use case:** Handles central price management:
  - Applies bulk % changes with rounding rules (`END_IN_9`, `END_IN_5_OR_9`, `NEAREST_CENT`).
  - Validates all Hub rules before sending (`E312` missing variant, `E315` >24 char description, `E318` price range/decimals, `E320` dept exists, `E321` tax group exists, `E330`/`E331` add vs update).
  - Generates v2 XML `<ChangeFile>` and writes it atomically (`<filename>.tmp` → rename) into `runtime/inbox/` so the Hub never reads a half-written file.
- **[pricingRoutes.ts](file:///d:/brightleaf-market/apps/server/src/routes/pricingRoutes.ts)**  
  **Use case:** Exposes price list search, bulk/single preview, send, change-file status tracking, and read-only business accounts + monthly statement endpoints.

---

### Module 5A: Supplier Invoice Capture

- **[invoiceExtractor.ts](file:///d:/brightleaf-market/apps/server/src/invoices/invoiceExtractor.ts)**  
  **Use case:** Sends uploaded PDF or JPG invoices to Gemini (or OpenAI) to extract supplier, invoice number, date, fees, discounts, total, and line items. Strictly validates the AI's JSON against a `zod` schema (retrying once on error) and never lets the AI compute totals.
- **[invoiceService.ts](file:///d:/brightleaf-market/apps/server/src/invoices/invoiceService.ts)**  
  **Use case:** Deterministic invoice verification and product matching:
  - Matches each line to `price_list_items` by exact `itemCode` first, then abbreviation-aware fuzzy description matching (e.g. `"WHL MILK 1/2G"` → `"Whole Milk Half Gallon"`).
  - Deterministically validates line totals, invoice total, `unitCost = caseCost / unitsPerCase`, `marginPercent`, and `suggestSellingPrice(targetMargin)`.
- **[invoiceRoutes.ts](file:///d:/brightleaf-market/apps/server/src/routes/invoiceRoutes.ts)**  
  **Use case:** Handles file uploads via `multer` (`POST /api/invoices/upload`), human review/approval (`PUT /api/invoices/:id/review`), and target-margin price suggestions.

---

### Module 5B: Ask Your Stores

- **[askTools.ts](file:///d:/brightleaf-market/apps/server/src/ask/askTools.ts)**  
  **Use case:** Defines the **only** 6 query functions the AI is allowed to call (`get_sales_summary`, `get_department_sales`, `get_tender_breakdown`, `get_exception_summary`, `get_reconciliation_status`, `get_business_account_summary`). All parameters are validated with `zod`; no raw SQL exists.
- **[askService.ts](file:///d:/brightleaf-market/apps/server/src/ask/askService.ts)**  
  **Use case:** Maps a plain-English question to one allowlisted tool (using AI or deterministic keyword fallback), runs the backend query, returns numbers strictly from PostgreSQL, and logs the query in `ask_query_logs`.
- **[askRoutes.ts](file:///d:/brightleaf-market/apps/server/src/routes/askRoutes.ts)**  
  **Use case:** Exposes `POST /api/ask` and `GET /api/ask/history`.

---

### Automated Tests (`apps/server/tests/`)

- **[parsers.test.ts](file:///d:/brightleaf-market/apps/server/tests/parsers.test.ts)** — Verifies XML v2 & JSON v3 parsing, `.tmp` ignoring, and sweeps all 287 files in `data_package/outbox/` (confirming 285 parse and the 2 damaged files are caught).
- **[import.test.ts](file:///d:/brightleaf-market/apps/server/tests/import.test.ts)** — Tests live PostgreSQL import, duplicate file skipping (`TLOG_BL02_000052.xml` + `000052-1.xml`), and quarantine of damaged files.
- **[reconciliation.test.ts](file:///d:/brightleaf-market/apps/server/tests/reconciliation.test.ts)** — Tests HALF_UP rounding, dashboard metrics, and full-day reconciliation on `BL01 2026-10-01`.
- **[pricing.test.ts](file:///d:/brightleaf-market/apps/server/tests/pricing.test.ts)** — Tests `END_IN_9` rounding, Hub error codes, and atomic `.tmp` → `.xml` inbox writing.
- **[ai.test.ts](file:///d:/brightleaf-market/apps/server/tests/ai.test.ts)** — Tests invoice schema validation, deterministic math, fuzzy product matching, and Ask Your Stores tool validation.

---

## 2. Frontend App (`apps/frontend`)

### Setup & Shared Components
- **[package.json](file:///d:/brightleaf-market/apps/frontend/package.json)**, **[tsconfig.json](file:///d:/brightleaf-market/apps/frontend/tsconfig.json)**, **[next.config.ts](file:///d:/brightleaf-market/apps/frontend/next.config.ts)**, **[postcss.config.mjs](file:///d:/brightleaf-market/apps/frontend/postcss.config.mjs)** — Next.js 15, React 19, Tailwind CSS v4, Recharts, and Lucide icon configuration.
- **[.env.example](file:///d:/brightleaf-market/apps/frontend/.env.example) / [.env](file:///d:/brightleaf-market/apps/frontend/.env)** — Optional `NEXT_PUBLIC_API_BASE_URL` (defaults to `http://localhost:3001/api`).
- **[globals.css](file:///d:/brightleaf-market/apps/frontend/src/app/globals.css)** — Base styles and Tailwind v4 import.
- **[api.ts](file:///d:/brightleaf-market/apps/frontend/src/lib/api.ts)** — `apiFetch<T>()` wrapper with error parsing and `formatUsd()` helper.
- **[AppShell.tsx](file:///d:/brightleaf-market/apps/frontend/src/components/AppShell.tsx)** & **[layout.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/layout.tsx)** — Tablet-friendly navigation sidebar/top-bar linking all 8 screens.

### Screens (`apps/frontend/src/app/`)
- **[page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/page.tsx) (`/`)** — **Daily Operations Dashboard:** Store & date selector, 5-second auto-refresh toggle, 6 headline KPI cards, Sales by Hour chart, Tenders & Departments tables, Watch List, and flagged/quarantined alerts.
- **[transactions/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/transactions/page.tsx) (`/transactions`)** — **Transaction Explorer:** Filter by store, date range, department, tender, event type, or search text; click any row for a full line-by-line detail modal.
- **[reconciliation/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/reconciliation/page.tsx) (`/reconciliation`)** — **EOD Reconciliation:** Shows `MATCHED` / `MISMATCH` / `REVIEW_REQUIRED` for summary totals, internal consistency, shift cash, tenders, taxes, gift cards, and departments with explanations.
- **[pricing/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/pricing/page.tsx) (`/pricing`)** — **Price List & Changes:** Search items, edit a single price or select multiple items for bulk % change + rounding, preview old vs new prices, send to Hub, and fix/resend rejected items.
- **[accounts/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/accounts/page.tsx) (`/accounts`)** — **Business Accounts:** View accounts from `business_accounts.csv`, total charges, status (`ACTIVE`/`SUSPENDED`), and monthly statement breakdown.
- **[invoices/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/invoices/page.tsx) (`/invoices`)** — **Supplier Invoices (5A):** Upload PDF/JPG, review & correct AI-extracted lines and product matches, approve purchase, inspect margins, and send suggested prices to Module 4.
- **[ask/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/ask/page.tsx) (`/ask`)** — **Ask Your Stores (5B):** Ask plain-English questions, see the exact validated tool & parameters used, and view the returned data table.
- **[imports/page.tsx](file:///d:/brightleaf-market/apps/frontend/src/app/imports/page.tsx) (`/imports`)** — **Import Audit:** Shows every processed file, accepted/duplicate/flagged counts, and quarantine error messages.

---

## 3. Independent Python Hub Simulator (`simulator`)

- **[simulator.py](file:///d:/brightleaf-market/simulator/simulator.py)**  
  **Use case:** Runs as an independent process imitating the in-store Hub PC:
  - Copies historical files from `data_package/outbox/` to `runtime/outbox/` at a configurable speed (`--day-seconds 60`).
  - Polls `runtime/inbox/` every 30s (ignoring `.tmp` files), validates `<ChangeFile>` XML against all Hub rules (`E301`–`E410`, `ALREADY_APPLIED`), updates its simulated price list, archives processed files to `runtime/inbox/processed/`, and writes `ACK_` / `REJ_` files to `runtime/outbox/`.
  - Persists progress in `runtime/simulator_state.json` and logs to `runtime/simulator.log`.
  - Interactive commands: `status`, `pause`, `resume`, `reemit [file]` (tests duplicates), `damaged [store]` (tests quarantine), `quit`.
- **[test_simulator.py](file:///d:/brightleaf-market/simulator/test_simulator.py)**  
  **Use case:** Unit tests verifying file emission, duplicate re-emission, damaged file creation, restart state persistence, partial ACKs, `ALREADY_APPLIED`, and `E410` rejection.
- **[README.md](file:///d:/brightleaf-market/simulator/README.md)**  
  **Use case:** Quick reference for running the simulator and its CLI flags/commands.

---

## 4. Database Tables & Relationships (22 Tables)

### Master Data (6 Tables)
1. **`stores`** (`store_id` PK) — Stores `BL01` and `BL02` with address and timezone (`America/Los_Angeles`).  
   *Relationships:* 1-to-many with `devices` and `staff`.
2. **`devices`** (`id` PK, unique `(store_id, device_id)`) — Counter registers (`R1`, `R2`) and self-checkout kiosks (`K1`, `K2`).  
   *Relationships:* Many-to-1 with `stores`.
3. **`staff`** (`id` PK, unique `(store_id, staff_id)`) — Cashiers and shift leads (`201`–`302`).  
   *Relationships:* Many-to-1 with `stores`.
4. **`departments`** (`code` PK) — Retail departments (`10` Coffee, `12` Bakery, `50` Bags, `51` Bottle Deposit, `99` Open Dept, etc.).
5. **`tax_groups`** (`code` PK) — Tax rates (`T0` = 0.00%, `T1` = 8.00%, `T2` = 9.50%).
6. **`price_list_items`** (`id` PK, unique `(store_id, item_code, variant)`) — Store catalog imported from `PRICELIST_*.xml` and updated when `ACK` files confirm price changes.

### Imports & Transactions (7 Tables)
7. **`processed_files`** (`id` PK, unique `content_hash`) — Audit log of every file read from `runtime/outbox/` (`IMPORTED` or `QUARANTINED`, counts accepted/duplicate/flagged, error reason).  
   *Relationships:* 1-to-many with `transactions`, `shift_summaries`, and `eod_summaries`.
8. **`transactions`** (`id` PK, unique `(store_id, seq)`) — One row per POS event (`SALE`, `REFUND`, `NO_SALE`, `CASH_DROP`), storing `business_date`, timestamps, `net_amount`, `tax_amount`, `gift_card_loads`, `grand_total`, and `flagged` status.  
   *Relationships:* Many-to-1 with `processed_files`; 1-to-many with `transaction_lines`, `transaction_tenders`, `transaction_taxes`, `gift_card_activity`; 1-to-0..1 with `cash_drops`.
9. **`transaction_lines`** (`id` PK) — Individual item lines (`quantity` `NUMERIC(12,3)` for weighted items, `unit_price`, `amount`, `voided`, `flagged`).  
   *Relationships:* Many-to-1 with `transactions` (cascade delete).
10. **`transaction_tenders`** (`id` PK) — Payment methods (`CASH`, `CARD`, `MOBILE`, `GIFT`, `ACCOUNT`) and card/wallet/account metadata.  
    *Relationships:* Many-to-1 with `transactions` (cascade delete).
11. **`transaction_taxes`** (`id` PK) — Tax breakdown per transaction and tax group (`T0`/`T1`/`T2`).  
    *Relationships:* Many-to-1 with `transactions` (cascade delete).
12. **`gift_card_activity`** (`id` PK) — Gift card loads (`LOAD`, card last 4, amount)—tracked as a liability, separate from sales.  
    *Relationships:* Many-to-1 with `transactions` (cascade delete).
13. **`cash_drops`** (`id` PK, unique `transaction_id`) — Safe drop envelope number, amount, and status (`OK` or `CANCELLED`).  
    *Relationships:* 1-to-1 with `transactions` (cascade delete).

### Hub Summaries (2 Tables)
14. **`shift_summaries`** (`id` PK, unique `(store_id, business_date, shift_no)`) — Hub `SHIFT` close reports (`opening_float`, `counted_cash`, JSON breakdowns).  
    *Relationships:* Many-to-1 with `processed_files`.
15. **`eod_summaries`** (`id` PK, unique `(store_id, business_date)`) — Hub `EOD` close reports (`reported_transactions`, `reported_net_sales`, `reported_tax`, `reported_grand_total`, JSON breakdowns).  
    *Relationships:* Many-to-1 with `processed_files`.

### Price Changes & Business Accounts (4 Tables)
16. **`change_files`** (`id` PK, unique `change_id`) — Tracks every outbound v2 XML change file sent to `runtime/inbox/` (`PENDING`, `APPLIED`, `PARTIAL`, `REJECTED`).  
    *Relationships:* 1-to-many with `change_file_items`.
17. **`change_file_items`** (`id` PK) — Individual item actions (`update`, `add`, `deactivate`), old/new price, and per-item Hub `ACK` status/error code.  
    *Relationships:* Many-to-1 with `change_files` (cascade delete).
18. **`business_accounts`** (`account_id` PK) — Local business accounts from `business_accounts.csv` (`BA-0001`..`BA-0006`, credit limit, terms, `ACTIVE`/`SUSPENDED`).  
    *Relationships:* 1-to-many with `account_charges`.
19. **`account_charges`** (`id` PK, unique `(store_id, transaction_seq, account_id)`) — Charges recorded from completed `ACCOUNT` tenders, used to build monthly statements.  
    *Relationships:* Many-to-1 with `business_accounts`.

### AI Modules 5A & 5B (3 Tables)
20. **`invoices`** (`id` PK) — Uploaded supplier invoices (`DRAFT` or `APPROVED`), stored file path, fees/discounts/total, and raw `ai_extraction` JSON for audit.  
    *Relationships:* 1-to-many with `invoice_lines`.
21. **`invoice_lines`** (`id` PK) — Extracted case qty, units/case, case cost, deterministic `unit_cost` (`NUMERIC(12,4)`), matched catalog item (`matched_item_code` + `matched_variant`), confidence, and `margin_percent`.  
    *Relationships:* Many-to-1 with `invoices` (cascade delete).
22. **`ask_query_logs`** (`id` PK) — Audit log of every Module 5B question, the allowlisted tool chosen, validated parameters, and row count returned.
