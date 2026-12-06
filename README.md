# Kiraiva

**Your shop’s second memory.** Don't change how India does business. Give its conversations a memory.

Kiraiva turns a kirana shopkeeper’s Hindi, Bengali, Hinglish, or English voice note into editable demand and promise cards. Once approved, those records inform stock orders, reminders, billing, and analytics. Team Spectrum built the prototype around PS 04, Real-World Voice AI with Google Gemini.

## Run locally

Install Python 3.12 or later, Node 24, and FFmpeg. Install Noto Sans, Noto Sans Devanagari, and Noto Sans Bengali for PDF rendering on Linux. On Windows the app uses Nirmala when present.

```sh
python -m venv .venv
# Activate .venv using the command appropriate for your shell.
pip install -r backend/requirements.txt pytest httpx
npm --prefix frontend ci
npm --prefix frontend run build
```

PowerShell, from the repository root:

```powershell
$env:KIRAIVA_WEB_ROOT = (Resolve-Path frontend/dist).Path
$env:LLM_PROVIDER = 'local'
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8135
```

Open [the local demo](http://127.0.0.1:8135). SQLite persists in `data/kiraiva.db`. The local instance is an unauthenticated synthetic demo and should be bound to loopback. Compose runs the same production image with local SQLite and a named volume. Use `docker compose up --build` and open port 3000.

For local development with Vite, launch FastAPI on port 8000 and run `npm --prefix frontend run dev`. For live local ADK, authenticate with ADC and set `LLM_PROVIDER=gemini`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, and `GOOGLE_GENAI_USE_VERTEXAI=true`. Cloud Run derives credentials from its workload identity. The optional `GEMINI_API_KEY` path supports local extraction and audio without ADK and is identified separately in the runbook.

## Walk through Kiraiva

1. Open the labelled Sharma Kirana Store demo.
2. Speak or type **Aaj 5 log Maggi maangne aaye, stock khatam tha. Kal Soma didi ko 2 litre doodh chahiye.**
3. Review five customer requests for Maggi and a two-litre milk promise. Set or clear the suggested 07:00 reminder, then save.
4. Check Shadow Shelf and Promise Memory. Open Smart Restock, inspect the observed requests, and prepare an editable wholesaler order.
5. Open **New bill**. Dictate a sale, resolve missing prices, and approve the invoice. Download its PDF. A demo UPI or unpaid invoice can receive a labelled sandbox payment.
6. Open Revenue and ask **Aaj kitni sales hui?**. Check the ledger source, date range, and collection and refund totals.

Local fallback runs the rules for supported examples. Use the full Gemini configuration for the judging demo. The demo drawer only fills or submits synthetic example input through the normal application endpoints.

## Verify and deploy

```sh
cd backend
python -m pytest -q
```

With the app running on port 8135, run `npm --prefix frontend run test:e2e` after installing Playwright Chromium. Use `python scripts/smoke.py http://127.0.0.1:8135` for HTTP readiness. `python scripts/evaluate_agent.py` runs the multilingual dataset against a real configured ADK backend and reports each result.

- [Deployment and Enterprise runbook](docs/deployment.md)
- [Architecture, Firestore schema, and API](docs/architecture.md)
- [Demo script and communications drafts](docs/demo.md)
- [Cost estimate and verification checklist](docs/verification.md)
