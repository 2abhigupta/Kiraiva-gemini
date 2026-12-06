# Kiraiva architecture

```mermaid
flowchart LR
    PWA["React PWA<br/>Record, review, approve"] --> AUTH["Firebase Authentication"]
    PWA --> API["FastAPI on Cloud Run"]
    API -->|Audio only| GEM["Gemini Flash transcription"]
    API -->|Validated proposal request| ADK["Kiraiva ADK orchestrator<br/>Agent Runtime"]
    ENTERPRISE["Gemini Enterprise"] --> ADK
    ADK -->|Proposals and read requests| API
    API -->|Authorized reads and approved writes| DB["Firestore"]
    API --> PDF["PDF renderer"]
    PDF --> GCS["Private Cloud Storage"]
    API -. "Local development" .-> SQLITE["SQLite"]
```

## Data

Firestore uses `stores/{storeId}`. FastAPI derives the store ID from the verified Firebase UID and whether the session is anonymous. Demo identities receive an isolated synthetic ledger. The database is server-owned and denies direct client access. The browser uses the same API contract for local SQLite and Cloud Run.

| Collection under a store | Purpose |
| --- | --- |
| `memberships` | Owner identity and role |
| `products`, `demand_records` | Normalized demand identities, reasons and cycles, source note, customer counts, quantities and dates |
| `customer_reservations` | Due date, time, quantity, reminder and status |
| `restock_drafts`, `inventory` | Editable draft quantities, send confirmation and optional owner-provided quantities on hand |
| `invoices`, `invoice_items`, `product_prices` | Immutable finalized line snapshots, price memory, tax and discount totals, and payment method |
| `payments`, `refunds`, `expenses`, `reconciliation_records` | Paise-denominated ledger events |
| `agent_sessions`, `approval_requests`, `audit_events` | Transcripts, proposals, confirmations and reviewed activity |
| `store_settings`, `record_sequences` | Store metadata and stable numeric IDs |

The model never acts as an authority for store identity, prices, totals, or payment outcomes. The app validates source evidence, stores the proposal, and applies the owner-reviewed cards in a separate transaction. The deployed tools request reads using predefined names. FastAPI scopes and executes those reads. Dates are anchored in Asia/Kolkata. File download uses an authenticated backend route. A QR image can be displayed independently of collection status.

The Firestore adapter keeps one document per business record and uses an in-memory SQLite projection to reuse the existing relational workflows. It verifies a store revision before and after loading and compare-and-swaps that revision with the changed documents. This is a prototype design optimized for small demo stores. It rejects collections above 2,000 records and writes above 450 changes. For larger stores, replace the projection with incremental repository queries. Static multilingual aliases and per-promise reminder fields are used in this build.

## HTTP API

FastAPI exposes OpenAPI at `/openapi.json` and Swagger UI at `/docs`. Cloud requests for business data require a verified Firebase bearer token. Lists such as invoices, notes, and activity accept a numeric `before` cursor. Keep transient conflict retries tied to the same client request key.

| Routes under `/api/v1` | Workflow |
| --- | --- |
| `GET /config`, `GET /health`, `GET /ready` | Public startup configuration and checks |
| `GET /store`, `GET /dashboard` | Open the current store, seed its demo once, and fetch overview metrics |
| `POST /notes/transcribe`, `POST /notes/extract`, `POST /notes/commit` | Transcribe audio, propose action cards, then approve and save |
| `GET /notes`, `PATCH/DELETE /notes/{id}`, `GET /activity` | Transcript history, owner edits, and audit events |
| `GET /shadow-shelf`, `GET /promises`, `PATCH /promises/{id}` | Demand and promise records |
| `GET /restock/suggestions`, `GET /restock`, `PATCH /restock/{id}`, `POST /restock/confirm-sent` | Evidence, editable order and owner-reported send |
| `POST /bills/extract`, `POST /bills/preview`, `GET/POST /bills` | Voice POS, calculation, drafts, finalization and history |
| `GET /bills/{id}/pdf`, `POST /bills/{id}/refunds`, `POST /bills/{id}/cancel` | Invoicing and adjustments |
| `GET /payments`, `POST /payments/sandbox/sync`, `POST /payments/sandbox/webhook`, `GET/POST /payments/qr` | Payment ledger, sandbox provider and merchant image |
| `GET /analytics`, `POST /analytics/ask`, `POST /expenses`, `POST /inventory`, `GET/PATCH /settings` | Analytics, verified data lookup, expenses and owner settings |
