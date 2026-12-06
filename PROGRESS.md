# Kiraiva progress

The archived milestone log below refers to the original SQLite prototype. See [verification.md](docs/verification.md) for the current implementation and actual test results, and [deployment.md](docs/deployment.md) for the Cloud Run and Gemini Enterprise handoff.

## Original prototype milestones

- [x] M1 — Repo Scaffold & Docker Plumbing
- [x] M2 — Backend DB, Hybrid Extractor, Seed & Tests
- [x] M3 — Frontend Shell, i18n, Home & Voice Capture/Confirm Flow
- [x] M4 — Shadow Shelf, Promises, Smart Restock & Voice History
- [x] M5 — Polish, README & Full Docker E2E Verification

## Milestone notes

Initial workspace inspection found no files, Git metadata, or Docker command on PATH.

### M1

- Created the Git scaffold, ignore rules, environment example, Compose services, FastAPI health route, Vite/Tailwind entry point, Dockerfiles, Nginx proxy, and npm lockfile.
- Verified `npm run build`, FastAPI health HTTP 200 in-process, and the Compose YAML structure. The Windows workspace lacked a Docker engine. The container verification was completed in M5.
- Initialized `main` in the empty workspace. The workspace started without a Git remote.

### M2

- Created `backend/app/{config,database,models,extractor,seed,routes}.py` and `backend/tests/test_extractor.py`. Updated `backend/app/main.py` for app startup and API routing.
- Verified `cd backend; python -m pytest -q` (23 passed). Includes all four demos, locale/date rules, mocked provider grounding and fallback, concurrent idempotency, edit/delete, restock, reset, and SQLite persistence across app startup.
- Live providers are optional and were exercised with mocks. No provider key is configured.

### M3

- Created `frontend/src/App.tsx`, `types.ts`, `api/{client,useResource}.ts`, `i18n/strings.ts`, `pages/HomePage.tsx`, and the shell, dialog, resource, demo, microphone, and review components. Updated `main.tsx` and `styles.css`.
- Verified `cd frontend; npm run build`, including the TypeScript check. Demo buttons call the real extraction endpoint. Recording starts only from the dedicated button and typed notes remain available without speech recognition.

### M4

- Created `pages/{ShadowShelfPage,PromisesPage,RestockPage,HistoryPage}.tsx` and `components/WhatsAppModal.tsx` under `frontend/src/`. Wired navigation, history edits, shared refresh state, styles, and localized labels in the app shell.
- Verified `cd frontend; npm run build`. Order generation checks the selected quantities and units. Opening a WhatsApp draft requires an explicit click and sending confirmation is a separate record update.

### M5

- Added `README.md` with Compose and local startup, configuration, API reference, and a 60-second demo. Updated `frontend/index.html` for the favicon and `frontend/src/components/{Modal,MicModal}.tsx` for typed-note focus. Fixed history re-extraction date anchoring in `backend/app/routes.py` and added its regression test to `backend/tests/test_extractor.py`.
- Verified a clean `npm ci`, the production build, all 24 backend tests, and HTTP 200 for the frontend and proxied health endpoint on port 3000 using Vite preview and FastAPI. Chrome mobile emulation covered the four real demo extracts, reset, persistence in Voice History, filter and order flows, WhatsApp draft links, promises, language switching, and typed history edit/delete.
- Restarted the actual local FastAPI process against the same isolated SQLite file. Notes, Shadow Shelf, promises, and restock responses matched exactly before and after the restart, including the browser-created note and confirmed order.
- A fresh GitHub Actions Ubuntu checkout passed `docker compose up --build -d` and `docker compose restart`. The run verified Nginx's frontend, asset serving, SPA fallback and API proxy on port 3000, the no-key health mode, idempotent note save, sent order confirmation, SQLite persistence across restart, and clean Git status. The verification ran on `verify/docker-compose-m5`. The workflow was merged into `main` in PR #1. [Docker verification run](https://github.com/nottherajyk/kiraiva-AI/actions/runs/46439698610)
- Pushed the milestone commits to `main` on `nottherajyk/kiraiva-AI` and set the local branch to track `origin/main`.
