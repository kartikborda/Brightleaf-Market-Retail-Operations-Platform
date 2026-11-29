# Brightleaf Market — Database ER Diagram

```mermaid
erDiagram
    Store ||--o{ Device : has
    Store ||--o{ Staff : employs
    Transaction ||--o{ TransactionLine : contains
    Transaction ||--o{ TransactionTender : has
    Transaction ||--o{ TransactionTax : has
    Transaction ||--o{ GiftCardActivity : records
    Transaction ||--o| CashDrop : records
    ProcessedFile ||--o{ Transaction : imports
    ProcessedFile ||--o{ ShiftSummary : imports
    ProcessedFile ||--o{ EodSummary : imports
    ChangeFile ||--o{ ChangeFileItem : contains
    BusinessAccount ||--o{ AccountCharge : receives
    Invoice ||--o{ InvoiceLine : contains
```

See [schema.prisma](file:///d:/brightleaf-market/apps/server/prisma/schema.prisma) and [migration.sql](file:///d:/brightleaf-market/apps/server/prisma/migrations/20261128191624_init/migration.sql) for exact column types (`NUMERIC(12,2)` for money, `NUMERIC(12,3)` for quantities, `NUMERIC(12,4)` for unit costs) and unique constraints (`(store_id, seq)`, `content_hash`, `change_id`).
