# Brightleaf Market — Technical Summary

## Architecture
The platform is structured as three independent processes communicating through explicit contracts:
1. **Node.js + Express + TypeScript Backend (`apps/server`)**: Hosts the `chokidar` outbox watcher, XML v2 and JSON v3 parsers, canonical normalization, idempotent PostgreSQL persistence (Prisma), deterministic reconciliation, pricing/change-file writer, and AI services.
2. **React + Next.js Frontend (`apps/frontend`)**: Tablet-friendly UI with 5-second dashboard polling and dedicated workflows for Transactions, Reconciliation, Price Management, Business Accounts, Invoices (5A), Ask Your Stores (5B), and Import Audit.
3. **Python Hub Simulator (`simulator/simulator.py`)**: Standalone Python 3 process that replays `data_package/outbox/` into `runtime/outbox/` and polls `runtime/inbox/` every 30s to validate change files and emit `ACK_` / `REJ_` responses.

## AI Approach (5A & 5B)
- **Module 5A (Supplier Invoice Capture)**: Uses multimodal LLM extraction (`GEMINI_API_KEY` or `OPENAI_API_KEY`) strictly as a draft suggestion validated by `zod`. All arithmetic—line totals, invoice totals, unit cost (`caseCost ÷ unitsPerCase`), margins, and target-margin selling prices—is computed deterministically with `decimal.js`. Product matching runs exact `itemCode` lookup first, then token-expanded fuzzy matching (`WHL MILK 1/2G` → `Whole Milk Half Gallon`). Nothing is saved as an approved purchase or sent to the Hub without human review.
- **Module 5B (Ask Your Stores)**: Uses the LLM solely as a constrained router over 6 allowlisted backend query functions, each validated by `zod`. No raw SQL is ever generated or executed; all numbers in answers come directly from PostgreSQL query results.

## Hardest Problem & Solution
**Handling heterogeneous, untrusted Hub files with exact financial consistency.** Both XML v2 (`"8.95"`, 2-char dept `"10"`, local timestamps) and JSON v3 (`amountMinor: 895`, 3-char dept `"010"`, ISO-8601 offsets) coexist for the same stores. Furthermore, the dataset contains duplicate batches (`TLOG_BL02_000052.xml` & `-1.xml`), a truncated XML file (`TLOG_BL02_000047.xml`), and a corrupt JSON field (`"extendedMinor": "4O5"` in `TLOG_BL01_000079.json`). We solved this by normalizing both formats into a single canonical TypeScript model backed by `decimal.js`, enforcing SHA-256 file-level and `(storeId, seq)` transaction-level idempotency inside database transactions, and quarantining unparseable files in `processed_files` without ever modifying `outbox/`.

## Next Steps
- Run live 6-invoice extraction accuracy benchmarking with a production `GEMINI_API_KEY`.
- Add Docker Compose to orchestrate PostgreSQL, backend, frontend, and simulator with one command.
- Add CSV/Excel export for EOD reconciliation and business account statements.
