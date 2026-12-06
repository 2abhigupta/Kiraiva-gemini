# Cost estimate and verification

## Cost model

Planning estimate in USD for an authorized short demo. Rates can vary by consumption model, billing account, location and taxes. The table assumes 250 or 1,000 combined model turns, with an average of 2,500 input tokens and 650 response and reasoning tokens per turn. Direct audio transcription and ADK calls each count as turns. This is a usage estimate, with actual tokens and latency to be measured during live evaluation.

| Service | 250-turn demo | 1,000-turn demo | Basis |
| --- | ---: | ---: | --- |
| Gemini 3.5 Flash | $4.32 | $17.28 | Conservative published Global usage rates of $2.70 per million input tokens and $16.20 per million output tokens |
| Agent Runtime and sessions | $0.50 allowance | $2 allowance | $0.085 per vCPU-hour and $0.009 per GiB-hour, plus session storage and operations |
| Cloud Run | $0.75 allowance | $2 allowance | Request-based CPU, memory and requests. Zero minimum instances. |
| Firestore | $0.50 allowance | $3 allowance | Store projections multiply reads. Usage depends on record count and API traffic. |
| Build, Artifact Registry, Cloud Storage and logging | $1.50 allowance | $4 allowance | A small number of builds, container layers, private PDFs, and logs |
| **Estimated total** | **$7.57** | **$28.28** | Excludes separate Gemini Enterprise licenses and taxes |

A new Enterprise license may exceed the remaining credit and requires separate owner review. Configure actual regional rates and budget alerts before provisioning. A maximum instance count constrains concurrent Cloud Run capacity. It does not cap cumulative spending. The app bounds audio size, duration, model output, and requests per authenticated identity and project hour.

- [Gemini model pricing](https://cloud.google.com/model-garden/pricing)
- [Agent Runtime pricing](https://cloud.google.com/products/gemini-enterprise-agent-platform/pricing)
- [Cloud Run pricing](https://cloud.google.com/run/pricing)
- [Firestore pricing](https://cloud.google.com/firestore/pricing)

## Feature and verification checklist

| Capability | Status |
| --- | --- |
| Voice recording, editable transcript, fallback, four-language examples | Implemented. Local rules tested. Gemini audio and browser speech quality await live verification. |
| Shadow Shelf, Promise Memory, approval, restock and WhatsApp drafts | Implemented. Local backend tests cover the core business flow and approval enforcement. |
| Billing, price memory, currency arithmetic, invoice lifecycle, PDF, ledger totals and refunds | Implemented. Local backend tests cover deterministic arithmetic and ledger writes. A Hindi/Bengali PDF was rendered and visually inspected. |
| Payments | Signed sandbox processing and reconciliation are implemented. Sandbox transactions are simulated. Live merchant integrations require approved merchant APIs and are absent. |
| Firebase, Firestore and Cloud Storage | Adapters implemented. Real Firebase login and Cloud Storage require the authorized project. Firestore transactions, store isolation, and application restart persistence passed against the local emulator. |
| ADK and Gemini | Official SDK and deployable agent definition implemented and instantiated locally. Live model accuracy and Runtime calls require ADC and a project. |
| Cloud Run and Gemini Enterprise | Configuration, scripts and registration steps delivered. Shell syntax checks passed. Read-only preflight stopped because gcloud is unavailable. An authorized project, ADC, and Enterprise entitlements are also needed. No HTTPS URL or resource ID has been verified. |
| Progressive web app | Manifest, install assets and shell-only service worker implemented. Business writes require connectivity. |
| Remaining prototype limits | One owner identity per store, static multilingual aliases, in-app reminders while using the app, and conservative restock cues for products in Shadow Shelf. WhatsApp drafts start with deterministic templates and offer optional Gemini refinement. |

## Recorded test evidence

- Baseline archive before changes. 31 backend tests passed.
- Updated Python suite. 43 tests passed with a local Firestore emulator, including a store isolation and application restart test and six multilingual text fixtures. The emulator test used verified-identity fixtures for Firebase. Those fixtures exercise rule mode and do not establish Gemini accuracy.
- Vite production build and TypeScript check passed. Two Chromium mobile tests passed for review, restock, billing, PDF download, revenue, and denied microphone access. HTTP smoke checks returned 200 for the app shell, manifest, health, readiness, and public configuration.
- A generated 17 KB multilingual PDF rendered successfully with Poppler and was inspected.
- A live Gemini/Cloud Run deployment was not attempted because the project and credentials were unavailable. No live merchant payments were attempted.
