# Brightleaf Market — Retail Operations Platform

Multi-store retail operations prototype for **Brightleaf Market** (`BL01` Riverside, `BL02` Old Town), integrating with an in-store Hub via shared `outbox/` and `inbox/` folders.

## Architecture

- **`apps/server/`** — Node.js + Express + TypeScript backend, Prisma ORM + PostgreSQL, `chokidar` outbox watcher, XML v2 & JSON v3 parsers, deterministic reconciliation, pricing/change-file engine, and AI services (5A & 5B).
- **`apps/frontend/`** — React + Next.js App Router UI (tablet-friendly, 5s dashboard auto-refresh).
- **`simulator/`** — Independent Python 3 Hub simulator (stdlib only) that replays `data_package/outbox/` into `runtime/outbox/` and processes `runtime/inbox/` change files.
- **`data_package/`** — Immutable synthetic dataset (never modified).

## Prerequisites

- **Node.js** 20+ (tested with v24.13.0)
- **PostgreSQL** 15+
- **Python** 3.11+

## Setup

### 1. Database & Backend (`apps/server`)

```powershell
cd d:\brightleaf-market\apps\server
cp .env.example .env
# Edit .env with your PostgreSQL DATABASE_URL and optional GEMINI_API_KEY / OPENAI_API_KEY

npm install
npm run prisma:generate
npm run prisma:migrate -- --name init
npm run dev
```

The backend runs on `http://localhost:3001`, seeds master CSVs (`stores.csv`, `devices.csv`, `staff.csv`, `business_accounts.csv`), scans `runtime/outbox/`, and watches for new files.

### 2. Frontend (`apps/frontend`)

```powershell
cd d:\brightleaf-market\apps\frontend
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

### 3. Independent Python Hub Simulator (`simulator`)

```powershell
cd d:\brightleaf-market\simulator
python simulator.py --day-seconds 60 --inbox-poll 30
```

Interactive simulator commands:
- `status` — show emitted file count & applied changes
- `pause` / `resume` — pause or resume replay
- `reemit [filename]` — re-emit an already sent file (tests duplicate handling)
- `damaged [BL01|BL02]` — emit a corrupt XML file (tests quarantine)
- `quit` — exit cleanly (persists state in `runtime/simulator_state.json`)

## Business Rules & Duplicate Detection

- **Exact Decimal Arithmetic**: All monetary calculations use `decimal.js` (`ROUND_HALF_UP`) and PostgreSQL `NUMERIC(12,2)` (and `NUMERIC(12,3)` for weighted quantities). Floating point is never used for money.
- **Net Sales**: Sum of non-voided item line amounts on `COMPLETED` `SALE` and `REFUND` transactions (refunds are negative). Cancelled transactions and voided lines are excluded. Bottle deposits (dept `51`) and bag fees (dept `50`) are included.
- **Gift Cards**: Gift card loads (`GiftCardLine` / `lineType: "giftcard"`) are tracked as a liability, separate from net sales and untaxed. `GIFT` tender is a normal payment method.
- **Expected Cash**: `openingFloat + cashTendersNet - completedCashDrops` (excluding `CASH_DROP` with `status="CANCELLED"`).
- **Duplicate Detection & Idempotency**:
  1. **File-level**: SHA-256 content hash stored in `processed_files.content_hash` (unique). Identical re-emitted files (such as `TLOG_BL02_000052.xml` and `TLOG_BL02_000052-1.xml`) are detected and skipped immediately without touching `runtime/outbox/`.
  2. **Transaction-level**: `(store_id, seq)` unique constraint in `transactions`. Overlapping batches skip already-imported `seq` values inside a database transaction.
  3. **Quarantine**: Unreadable or malformed files (such as `TLOG_BL02_000047.xml` and `TLOG_BL01_000079.json`) are recorded as `QUARANTINED` in `processed_files` with diagnostics while remaining untouched in `outbox/`.

## AI Configuration (Modules 5A & 5B)

Configure in `apps/server/.env`:
- `AI_PROVIDER`: `"gemini"` (default) or `"openai"`
- `GEMINI_API_KEY` / `GEMINI_MODEL` (default `gemini-2.5-flash`)
- `OPENAI_API_KEY` / `OPENAI_MODEL` (default `gpt-4o-mini`)

All AI outputs are validated with `zod`. Arithmetic (line totals, invoice totals, unit costs, margins, suggested prices) and database queries (allowlisted backend functions in 5B, zero raw SQL) are strictly deterministic.

## Running Tests

```powershell
# Backend unit & integration tests
cd d:\brightleaf-market\apps\server
npm run typecheck
npm test

# Python Hub simulator tests
cd d:\brightleaf-market\simulator
python -m unittest test_simulator.py
```

## Known Limitations

- **Invoice extraction accuracy evaluation (5A)**: Live extraction accuracy across all 6 supplied invoices in `data_package/invoices/` requires a valid `GEMINI_API_KEY` in `apps/server/.env`. Schema validation, deterministic arithmetic, and fuzzy matching are verified by automated tests (`tests/ai.test.ts`).
- **5B fallback without API key**: When no AI API key is configured, Module 5B falls back to deterministic keyword routing over the 6 allowlisted query tools.
