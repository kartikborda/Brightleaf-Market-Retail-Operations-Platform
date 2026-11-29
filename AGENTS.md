# AGENTS.md — Brightleaf Market Retail Operations Platform

## 1. Your role and primary objective

You are the senior engineering agent working with the developer on the Brightleaf Market Full Stack AI Engineer take-home assignment.

Build a **working, reliable prototype that satisfies the supplied assignment and data package**. This is not a request to build a production-scale retail ERP or a generic POS platform.

The most important rule is:

> Implement only what the assignment requires. Prefer the smallest correct solution over extra features, abstractions, services, screens, or infrastructure.

The supplied source documents are authoritative:
1. `Assignment_Retail_Operations_Take-Home.pdf` — feature requirements, mandatory/optional scope, deliverables and evaluation.
2. `data_package/README.md` — data period, folders, business definitions and data-quality rules.
3. `data_package/spec/exchange-format.md` — Hub file exchange contract.
4. The actual sample files in `data_package/` — **when the exchange spec and sample files disagree, the sample files are the source of truth**, as stated in the assignment/spec.

Before implementing or changing a feature, check these sources and the existing repository. Do not rely only on this instruction file if the source files are available.

## 2. Non-negotiable working rules

- Do not invent requirements, business rules, data fields, workflows, or Hub capabilities.
- Do not silently change the meaning of a requirement to make implementation easier.
- Do not add features simply because they are common in similar applications.
- Do not start optional/bonus work until every mandatory module has a working implementation and tests for its critical rules.
- Do not replace a required feature with a mock, hard-coded demo, static JSON response, or fake success state.
- Do not claim a feature is complete until its real data flow works and it has been verified.
- Do not create microservices. Prefer a **modular monolith** for the application plus the separately running Python Hub simulator required by the assignment.
- Do not introduce a new framework, database, state-management library, UI kit, queue, cache, or infrastructure component without a clear requirement and a brief explanation of why the current stack cannot meet it.
- First inspect the repository, package files, existing conventions and installed dependencies. Preserve the current stack and working code. If the repository is empty, propose a simple stack and explain it before scaffolding.
- Do not overwrite, delete, rename, or reformat user files or supplied data unless explicitly asked. Keep changes focused.
- Do not expose secrets, API keys, personal data, or invoice content in logs unnecessarily.
- If a requirement is ambiguous or conflicts with sample data, stop and report the exact ambiguity with evidence. Do not guess. Ask one concise question if the decision affects implementation.
- Make changes in small, verifiable steps. After each meaningful change, run the relevant tests, type checks and lint/build commands available in the repository.

## 3. Product context and fixed facts

- Product: Brightleaf Market multi-store retail operations platform.
- Stores: `BL01` — Riverside; `BL02` — Old Town.
- Data period: `2026-10-01` through `2026-10-14` (14 business days).
- Store hours: `07:00`–`21:00`.
- Currency: USD.
- The Hub has **no API**. Integration is through shared `outbox/` and `inbox/` folders only.
- The outbox may also be read by other programs. The application must never interfere with those readers.
- The provided data is synthetic and intentionally contains duplicates, overlapping files, late files, damaged files, unknown references and summary discrepancies. This is expected input, not a reason to edit the data.
- The assignment expects a well-structured working prototype. Reliability and correctness matter more than visual polish or a large feature set.

## 4. Scope control — mandatory versus optional

### Mandatory modules — implement all

1. **Module 1 — Hub connector and data model**
2. **Module 2 — Operations dashboard and transaction explorer**
3. **Module 3 — End-of-day reconciliation**
4. **Module 4 — Price list, price changes and business-account visibility**
5. **Module 5A — Supplier invoice capture**
6. **Module 5B OR Module 5C — choose one**
7. **Module 6 — Independent Python Hub simulator**

Current implementation plan: implement **5A + 5B (Ask Your Stores)**. Do not implement 5C unless the developer explicitly changes this decision. Do not implement both 5B and 5C as mandatory scope.

### Optional bonus features — at most two, and only after mandatory scope works

The assignment lists these possible bonuses:
- The other one of 5B or 5C.
- Login with roles (owner, manager, staff) and per-store access.
- Docker Compose to start everything with one command.
- Automated tests for parsers, idempotency and reconciliation rules.
- Monthly gross margin by department using invoice costs from 5A.
- CSV/Excel export of EOD summary and reconciliation.
- New-item suggestions from invoice lines.

Important: tests for critical business rules are part of responsible implementation and should not be postponed merely because automated tests are also mentioned as a bonus. Do not treat the bonus list as permission to add unrelated features. Ask before selecting any bonus; at most two.

### Explicitly out of scope unless the developer approves a change

- Real POS/register hardware integration.
- A Hub REST API or direct database connection to the Hub.
- Payment processing, card charging, refunds initiated through payment gateways, or customer checkout/POS functionality.
- Inventory/stock management, warehouse management, purchase-order management, supplier portals or full procurement workflows beyond saving invoice purchases and calculating costs/margins required by 5A.
- Customer accounts/loyalty management, marketing, promotions, e-commerce, delivery or online ordering.
- Editing/creating business accounts, staff, devices or departments through Hub change files.
- Full accounting, tax filing, payroll or bank integrations.
- Real-time collaboration, notifications, mobile apps or multi-tenant SaaS infrastructure.
- Authentication/authorization unless explicitly selected as a bonus or required by the existing repository.
- Microservices, Kubernetes, event streaming infrastructure, distributed caching, complex CQRS or elaborate workflow engines.
- Any additional AI chatbot, autonomous agent, AI-generated SQL, AI-generated totals, or AI decision-making that bypasses deterministic validation.

If the developer requests something outside scope, explain that it is not part of the take-home and ask whether they want to change the scope before implementing it.

## 5. Architecture and implementation principles

- Keep the business application as a modular monolith with clear domain boundaries.
- Keep the Python Hub simulator as a separate process/project. It must not depend on the Node application being online.
- Keep the Hub integration behind a connector/parser/writer boundary so the simulator can later be replaced by a real Hub without changing business modules.
- Use a relational database and migrations. Use exact decimal-capable database types for monetary values.
- Keep raw source files immutable. Store processing state, hashes, errors and audit information in the application's own database/runtime area.
- Normalize XML v2 and JSON v3 into one canonical internal model. Business logic must not contain separate copies of the same rules for each source format.
- Validate at system boundaries: file parsing, data normalization, API inputs, AI outputs and Hub change files.
- Use transactions where multiple related database records must be saved consistently.
- Use clear domain names and small modules. Avoid premature generic frameworks and unnecessary abstraction layers.
- Do not assume the sample dataset is complete or perfectly clean. Design for missing/unknown references and partial imports.
- Do not use floating-point numbers for money at any point in the business calculation path. Use database decimals and a decimal arithmetic library or integer minor units where appropriate. Follow source format semantics exactly.
- Keep dates/times and business dates distinct. Do not infer business date from file modification time or filename when the batch contains `businessDate`.

If the repository already has a working stack, follow it. If starting from an empty repository, a reasonable default is React/Next.js frontend, Node.js + TypeScript backend, PostgreSQL + Prisma, and a standalone Python simulator. This is a recommendation, not permission to replace an existing stack without cause.

## 6. Module 1 — Hub connector and canonical data model

### Required behaviour

- Read all supported Hub files from `outbox/`:
  - `TLOG_<store>_<batchSeq>.xml` and `.json`
  - `SHIFT_<store>_<yyyymmdd>_<shiftNo>.xml` and `.json`
  - `EOD_<store>_<yyyymmdd>.xml` and `.json`
  - `PRICELIST_<store>.xml`
  - `ACK_<store>_<changeId>.xml`
  - `REJ_<store>_<changeId>.xml`
- Support XML format v2 and JSON format v3 through separate parsers that produce the same canonical model.
- Treat every file as untrusted input. Parse defensively and validate required fields, types, identifiers, dates and money values.
- Watch the outbox for new files and also scan it at application startup/restart to catch files emitted while the application was stopped.
- Track processed files in the application's own database using a stable identity/hash and processing status.
- Make imports idempotent at both file and transaction/event level. A repeated file or overlapping batch must not duplicate transactions, lines, tenders, events or summaries.
- Quarantine an unreadable/damaged file in the application's own quarantine area or record its quarantine state in the database. Keep the original Hub outbox file untouched. Record filename, reason, timestamp and relevant diagnostics.
- Unknown item, department, device, staff or other references must be retained and flagged for review. Do not silently drop the record or invent a master record to make validation pass.
- Continue processing other files after one file fails.
- Record an import audit: filename, format/type, store, timestamps, counts accepted, duplicates skipped, records flagged, errors and processing status.
- Make retrying a failed file safe and observable.

### Data model coverage

The relational model must cover the assignment's entities:
- Stores.
- Devices (counter registers and self-checkout kiosks).
- Staff.
- Departments.
- Items and item variants.
- Tax groups.
- Transactions and transaction lines.
- Tenders.
- Events (voids, refunds, no-sales and cash drops).
- Gift-card activity.
- Business-account charges.
- Shift summaries and end-of-day summaries.
- Import history/audit.

Additional supporting entities may be introduced only when needed for required functionality, such as processed files, quarantined files, price changes, invoice purchases and AI query logs. Avoid duplicate representations of the same fact.

### Important identity and format rules

- `batchSeq` is a file batch sequence, **not** a transaction sequence.
- Transaction `seq` is unique within a store and increases over time. Every event (sale, refund, no-sale, cash drop) uses a sequence.
- Transaction business date is the batch's `businessDate`, not filename date or file modification date.
- A batch may be delayed or re-emitted. Do not rely on arrival order alone to determine business date.
- Item identity is `itemCode + variant`; variant `000` is the base item.
- v3 JSON monetary fields ending in `Minor` are integer cents (e.g. `465` means `$4.65`). v3 timestamps are ISO 8601 with UTC offset. Department codes are 3-character strings.
- Do not assume a store uses only one format. v2 XML and v3 JSON can both exist for the same store and business date.
- Where the exchange spec is incomplete or conflicts with actual samples, inspect sample files and follow their actual structure.

## 7. Module 2 — Dashboard and transaction explorer

### Daily operations dashboard

The owner must be able to select a store and business date and see:
- Total sales.
- Counter sales (register devices with IDs beginning `R`).
- Self-checkout sales (kiosk devices with IDs beginning `K`).
- Number of completed sale/refund transactions as defined by the data.
- Average basket, with its denominator clearly defined and consistent with the assignment's transaction rules.
- Gift-card loads (shown separately from sales).
- Sales by hour chart.
- Tender totals for all tender types present in the data: cash, card, mobile wallet, gift card, business account and any others actually present.
- Department quantity and sales.
- A newest-first watch list for voids, cancelled transactions, refunds, no-sales and cash drops, showing register/device, staff member and time where available.
- Refresh without a manual page reload as new files arrive. Polling, SSE or WebSocket is acceptable; choose the simplest reliable option.

### Transaction explorer

- Search and filter by store, date range, department, tender and event type.
- Provide a transaction detail view showing every line and relevant tender/tax/gift-card details.
- Include loading, empty and error states.
- Layout must work on a tablet.
- Prioritize correctness, clear labels and fast access over decorative UI.

Do not invent dashboard KPIs that are not requested. If a derived metric needs a definition, document the formula in the UI or technical documentation.

## 8. Module 3 — Reconciliation

For each store and business day, independently recompute figures from transaction logs and compare them with the Hub's EOD/SHIFT summaries.

### Required comparisons

- Department totals.
- Tender totals.
- Tax totals.
- Gift-card loads.
- Internal consistency of Hub summary components (e.g. parts add up to stated totals).
- Expected cash per shift versus Hub `countedCash`.
- Each comparison line must be `Matched`, `Mismatch` (show difference) or `Review required` (missing data, quarantined file or flagged records).
- Explain each mismatch on screen: figure, reported value, computed value, difference and likely cause only when evidence supports it.
- Find and explain at least one discrepancy in the provided data that is **not** a simple counting error. Do not fabricate an explanation; inspect the records and support the explanation with evidence.

### Business arithmetic rules from `data_package/README.md`

- Net sales = sum of item line amounts on completed sales and refunds, excluding voided lines, before tax. Refund lines are negative.
- Cancelled transactions and voided lines are not sales.
- Gift-card loads are money received but a liability, not sales and not taxed.
- A `GIFT` tender is a normal tender/payment method.
- Grand total = net sales + tax + gift-card loads = sum of all tenders.
- Bottle deposits (department `51`) and bag fees (department `50`) count in net sales.
- Tax is calculated per transaction and per tax group, rounded half up to the cent.
- Tax groups: `T0` = exempt, `T1` = 8.00%, `T2` = 9.50%.
- Expected cash = opening float + cash tenders (net of change; refunds negative) − completed cash drops. Compare with shift `countedCash`.
- Counter sales come from `R*` devices; self-checkout sales come from `K*` devices.
- Use exact decimal arithmetic. **Never use floating point for money.**

The exchange spec adds that `CASH_DROP` with status `CANCELLED` is not a completed cash drop. Do not subtract it from expected cash. Follow actual sample data where details differ and document the interpretation.

Do not let an LLM calculate reconciliation totals or determine whether figures match. All calculations and statuses must come from deterministic application code.

## 9. Module 4 — Price list, change files and business accounts

### Price list

- Import each store's `PRICELIST_<store>.xml` export.
- Show item code, variant, description, department, price, tax group and age restriction.
- Provide search and filters.
- Treat item identity as `itemCode + variant`, not item code alone.

### Price changes

- Allow a user to edit one item's price and apply bulk changes to a selected set (e.g. percentage change with a specified rounding rule).
- Show old and proposed new prices before sending.
- Validate all values before creating a change file.
- Generate change files in the required v2 XML format, even when the Hub emits v3 JSON.
- Each change file must have a unique `changeId` and correct `storeId`.
- Write atomically: write `<filename>.tmp`, then rename to the final filename only after the complete file is written. The Hub ignores `.tmp` files and polls inbox about every 30 seconds.
- Track every file and item outcome. UI states: Pending, Applied or Rejected with reason. Support correction and re-send without accidentally applying a change twice.
- Read ACK and REJ files from outbox. Handle per-item results and whole-file rejection distinctly.
- Persist change IDs and processing status so application restart cannot reapply the same change.

### Hub change-file rules from `exchange-format.md`

- Change files always use v2 XML.
- `changeId` is unique. If already applied, Hub writes ACK with `result="ALREADY_APPLIED"`; never assume it applied a second time.
- Store mismatch: whole-file error `E301`.
- Malformed XML: whole-file error `E302`.
- Missing item variant: `E312`.
- Description longer than 24 characters: `E315`.
- Price must be greater than 0 and at most 999.99, exactly two decimal places: `E318`.
- Department must exist: `E320`.
- Tax group must exist: `E321`.
- `update` and `deactivate` require an existing item; `add` requires a new item: `E330` / `E331`.
- Business-account, staff, device and department maintenance is not accepted through files: `E410` whole-file error.
- Item-level errors do not stop the rest of the file. ACK contains a result for each item (`APPLIED` or `REJECTED` with code/message), and overall result can be `APPLIED`, `PARTIAL` or `REJECTED`.
- Whole-file errors produce a `REJ_` file and apply nothing.

Do not add unlisted change actions or maintenance operations. Do not assume a failed item means the entire file failed; model the actual per-item/whole-file response.

### Business accounts

- Show business accounts from `business_accounts.csv` and their charges/payments.
- Produce a monthly statement as required by the assignment.
- Business accounts are maintained at the Hub terminal only. **Do not create, edit or maintain business accounts through change files.**
- Do not build credit limits, payment collection, invoices to customers, bank integration or a full accounting system unless explicitly requested.

## 10. Module 5A — Supplier invoice capture (mandatory)

The purpose is to reduce manual invoice data entry, not to create a full accounts-payable system.

### Required workflow

1. Upload a PDF or photo from the supplied invoice examples (also support the six supplied invoice files in evaluation).
2. Extract supplier, invoice number, invoice date, and every line's:
   - Item code, if printed.
   - Description.
   - Case quantity.
   - Units per case.
   - Case cost.
   - Line total.
   - Plus fees and discounts.
   - Invoice total.
3. Match each invoice line to a price-list item:
   - Exact item code first.
   - Then description matching (fuzzy matching or embeddings may be used if useful).
   - Show confidence and top candidates for uncertain matches.
   - Flag likely new items; do not automatically create Hub items.
4. Validate using deterministic code:
   - Line totals.
   - Invoice total.
   - Unit cost = case cost ÷ units per case.
5. Show a human review screen where the user can correct extracted fields and product matches.
6. Save the approved invoice as a purchase.
7. Show margin for each matched item at its current selling price.
8. Suggest a selling price for a target margin and let the user choose to send it through Module 4.

### AI safety and correctness

- AI/OCR extraction is a suggestion, never an authoritative write.
- Preserve the original invoice and extraction result for review/audit.
- Validate structured AI output against a strict schema. Reject malformed or out-of-range values and provide retry/fallback behaviour.
- Never let the model calculate invoice totals, unit costs, margins, or final prices. Calculate these with exact decimal code.
- Never save an invoice as an approved purchase until a user has reviewed/approved it.
- Do not auto-send a price change based on AI output. Require user review and explicit action through Module 4.
- Display confidence/candidates honestly; do not invent confidence percentages or claim a match is certain without evidence.
- Provide AI provider configuration through environment variables and `.env.example`. Never commit API keys.
- Run extraction on **all six provided invoices** and report field-level accuracy in the README/technical summary. Do not report fabricated accuracy; compare outputs against manually verified reference values.

## 11. Module 5B — Ask Your Stores (selected option)

Implement a constrained natural-language question feature over the platform's stored business data.

- The owner asks a question in plain English.
- The model may select from a fixed, documented set of safe backend query tools/functions.
- Validate every tool argument on the server (store, date range, department, staff, tender, etc.).
- The model must **never generate or execute raw SQL**.
- The backend functions perform all database queries and return actual figures/rows.
- The answer's numbers must come from tool results, not model estimation or arithmetic.
- Show the tool/query used and the result table under each answer.
- If the question cannot be answered from available data, say so clearly. Do not guess or imply unsupported data exists.
- Log enough information to audit the selected tool and validated parameters without storing unnecessary sensitive content.
- Validate model output against a schema; provide safe fallback if invalid.

Keep the supported query-tool set small and aligned with existing dashboard/reconciliation data. Do not build an unrestricted chat assistant or general SQL agent.

## 12. Module 6 — Independent Python Hub simulator

The simulator imitates the in-store Hub and is separate from the main platform code/process.

### Required behaviour

1. Replay the supplied historical `outbox/` files into a **runtime/live outbox** over time, in file modification-time order, with a configurable replay speed (example: one business day per minute).
2. Pick up change files from runtime `inbox/`, validate them against the exchange specification and sample files, update its own simulated price list and emit ACK or REJ files into runtime outbox.
3. On request, re-emit a file already sent, to test duplicate handling.
4. On request, emit a damaged file, to test quarantine/error handling.
5. Continue running when the main application is stopped.
6. When the application restarts, it must scan and import every missed file without creating duplicates.
7. Write a simple simulator log showing files emitted and change files processed.

### Folder safety and separation

- Treat the supplied `data_package/outbox/` as immutable historical source data.
- Use a separate runtime copy/directory for the live simulation. Never replay by modifying or deleting source files.
- The backend reads runtime outbox; it must **never delete, move, rename or lock files in outbox**. Track processing in its own database.
- The simulator may archive processed inbox change files under `inbox/processed/` as described in the spec.
- Backend writes change files to runtime inbox using `.tmp` then atomic rename.
- Simulator owns its simulated price-list state and its replay progress. Persist enough state so restarting the simulator does not silently reset or skip already emitted files.
- Simulator must not call the backend's internal functions or require the backend to be running.
- The platform should depend only on the documented folder contract, not simulator-specific implementation details.
- Simulator must be independently startable/stoppable and have clear configuration for source data path, runtime path and replay speed.

Do not make the simulator a mock inside the Node server. Do not make the Node server responsible for replaying historical files.

## 13. UI/UX rules

- Build only screens needed for the mandatory workflows.
- Use clear, practical labels that match the assignment's retail terminology.
- Prioritize correctness, readability, fast scanning and tablet usability.
- Every data-driven screen needs loading, empty and error states.
- Show when information is incomplete, flagged, quarantined, pending or rejected.
- Never present a missing value as zero unless zero is actually known.
- Never show fake charts, fabricated totals, sample placeholders or static demo results as if they came from the database.
- Do not add decorative complexity, excessive animation, unnecessary dashboards or settings pages.
- Use consistent formatting for USD and dates. Clearly distinguish sales, tax, gift-card loads, tenders and liabilities.
- Make error messages actionable and explain what the user can do next.

## 14. Security, reliability and data integrity

- Keep secrets in environment variables. Provide `.env.example` with placeholder values only.
- Validate and constrain all API input.
- Treat uploaded files and Hub files as untrusted; enforce sensible file type/size limits and safe parsing.
- Do not allow path traversal or arbitrary filesystem access from user-controlled filenames.
- Never execute code, SQL or shell commands generated by an LLM.
- Never allow the LLM to choose arbitrary backend functions; expose only a fixed allowlist.
- Use database transactions for related writes and unique constraints for idempotency.
- Log errors with enough context to debug, but avoid logging secrets or full sensitive invoice data.
- Do not discard unknown records. Flag them and preserve source references.
- Avoid destructive migrations. Review migration effects before applying them.
- Do not run commands that delete or overwrite the supplied dataset.

## 15. Testing and verification expectations

Write tests for critical business behaviour as implementation proceeds, especially:

- XML v2 and JSON v3 parser fixtures.
- Canonical normalization consistency.
- Duplicate file and overlapping transaction idempotency.
- Damaged file quarantine while other files continue processing.
- Unknown reference retention and flagging.
- Money arithmetic and rounding half up.
- Net sales, cancelled transactions, voided lines, refunds and gift-card loads.
- Tax per transaction and tax group.
- Expected cash and cancelled cash-drop handling.
- Counter versus self-checkout classification.
- EOD and SHIFT reconciliation statuses and explanations.
- Price-change validation, atomic file writing, duplicate change IDs, ACK/REJ parsing, partial outcomes and resend flow.
- Invoice extraction schema validation, line/invoice total checks, unit cost and margin calculations.
- Ask Your Stores tool allowlist and validated parameters; verify no raw SQL path exists.
- Simulator replay, duplicate re-emission, damaged file, inbox processing and restart recovery.

Use the repository's existing test framework. Do not add multiple overlapping test frameworks. Run targeted tests after each change and the full available test/build suite before claiming completion.

## 16. Development workflow for every task

Before coding:
1. Read this file.
2. Inspect the current repository structure and git status.
3. Read relevant assignment section, README, exchange spec and actual sample files.
4. Identify the exact requirement being implemented and the acceptance criteria.
5. Check whether the requested change is mandatory, optional, or out of scope.
6. Briefly state the plan and files expected to change. For a multi-step task, wait for approval if it expands scope or changes architecture.

While coding:
1. Implement the smallest complete vertical slice.
2. Follow existing naming, formatting, error handling and folder conventions.
3. Keep parsing, business rules, persistence and UI responsibilities separated.
4. Add/update tests for the changed behaviour.
5. Do not silently change unrelated code or dependencies.

After coding:
1. Run relevant tests, type checks, lint and build commands.
2. Inspect the diff for accidental data changes, unrelated edits, secrets or generated noise.
3. Report exactly what changed, what was tested, test results and any known limitation.
4. Mark incomplete work honestly. Do not say "done" if only the UI or mock path exists.

If a command fails because of environment/configuration, report the exact failure and do not claim the code passed.

## 17. Completion checklist and submission requirements

The project is not complete until the following are demonstrably working:

- [ ] Connector imports all supported file types and both TLOG formats.
- [ ] Outbox files remain untouched; imports are idempotent across duplicate and overlapping files.
- [ ] Damaged files are quarantined/recorded and processing continues.
- [ ] Unknown references are retained and flagged.
- [ ] Import audit/history is available.
- [ ] Dashboard includes all required daily metrics, chart, tenders, departments and watch list.
- [ ] Transaction explorer supports required filters and detail view.
- [ ] Dashboard refreshes when new files arrive.
- [ ] Reconciliation compares required totals, summary consistency and cash; statuses and explanations are evidence-based.
- [ ] At least one genuine non-counting discrepancy in the supplied data is identified and explained.
- [ ] Price lists are imported and searchable/filterable.
- [ ] Single and bulk price changes preview old/new values and generate compliant v2 XML.
- [ ] ACK/REJ results including partial item outcomes are tracked; rejected items can be corrected and resent safely.
- [ ] Business account charges/payments and monthly statement are visible; account maintenance is not sent through files.
- [ ] 5A invoice capture extracts all required fields, matches products, supports review/correction, saves approved purchases and calculates costs/margins deterministically.
- [ ] All six supplied invoices are included in extraction evaluation with field-level accuracy.
- [ ] 5B Ask Your Stores uses only safe predefined tools, shows tool/query and result table, and does not execute LLM-generated SQL.
- [ ] Python simulator is independent, replays files, handles change files, emits ACK/REJ, can re-emit duplicates and damaged files, and survives platform downtime.
- [ ] Restart recovery imports missed files without duplicates.
- [ ] Environment configuration and `.env.example` are present; no secrets are committed.
- [ ] Database migrations/SQL scripts and ER diagram are included.
- [ ] API documentation (OpenAPI or Postman) is included.
- [ ] README explains setup, how to run simulator, AI configuration, assumptions and known limitations.
- [ ] 5–10 minute demo video is prepared, covering the scenarios listed in the assignment.
- [ ] One-page technical summary explains architecture, AI approach, hardest problem/solution and next steps.
- [ ] Git repository contains platform, simulator, migrations and tests.

The assignment's demo specifically needs to show:
1. Simulator emits files and dashboard updates.
2. Same file is re-emitted and a damaged file is quarantined without duplicates.
3. Platform is stopped and restarted and catches up on missed files.
4. EOD reconciliation with at least one mismatch explained.
5. Bulk price change sent; one change rejected, corrected and resent.
6. Invoice extracted, corrected in review, saved and margins shown.
7. Chosen 5B or 5C feature.

## 18. Final decision rule

When choosing between two implementation approaches, prefer the one that:
1. Directly satisfies a written mandatory requirement.
2. Preserves the supplied data and Hub exchange contract.
3. Is deterministic, testable and recoverable.
4. Is easiest for the developer to understand and explain in the technical discussion.
5. Adds the fewest dependencies and least complexity.

If an implementation idea does not clearly improve one of these points, do not implement it without asking the developer first.
