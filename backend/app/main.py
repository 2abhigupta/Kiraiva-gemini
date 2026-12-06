from contextlib import asynccontextmanager
from pathlib import Path
import os
import secrets

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .accounting import router as accounting_router
from .billing import router as billing_router
from .config import Settings, load_settings
from .database import connect, initialize
from .invoices import router as invoice_router
from .payments import router as payment_router
from .routes import router
from .seed import seed
from .firestore_store import current_store
from .security import authenticate, bootstrap, initialize_cloud, limit_ai


def create_app(settings: Settings | None = None, *, web_root: Path | None = None) -> FastAPI:
    settings = settings or load_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if settings.database_backend == "firestore":
            initialize_cloud(app, settings)
        else:
            initialize(settings.database_path)
            with connect(settings.database_path, write=True) as db:
                seed(db, settings.now())
        yield

    app = FastAPI(title="Kiraiva", version="1.0.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.sandbox_key = os.environ.get("KIRAIVA_SANDBOX_SECRET", "").encode() or secrets.token_bytes(32)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "Authorization"],
    )
    @app.get("/api/v1/config")
    def public_config():
        return {"firebase_api_key": settings.firebase_api_key,
                "auth_required": settings.database_backend == "firestore",
                "demo_enabled": settings.demo_enabled}

    @app.get("/api/v1/ready")
    def ready(request: Request):
        try:
            if settings.database_backend == "firestore":
                request.app.state.firestore.collection("stores").limit(1).get(timeout=4)
            else:
                with connect(settings.database_path) as db:
                    db.execute("SELECT 1").fetchone()
        except Exception:
            raise HTTPException(503, "Storage unavailable")
        return {"status": "ready", "database": settings.database_backend}

    @app.middleware("http")
    async def store_access(request: Request, call_next):
        path = request.url.path
        if (settings.database_backend != "firestore" or not path.startswith("/api/v1/")
                or path in {"/api/v1/config", "/api/v1/health", "/api/v1/ready"} or request.method == "OPTIONS"):
            return await call_next(request)
        marker = None
        try:
            store = await run_in_threadpool(authenticate, request)
            marker = current_store.set(store)
            if path == "/api/v1/store" and request.method == "GET":
                await run_in_threadpool(bootstrap, request)
            if path in {"/api/v1/notes/extract", "/api/v1/notes/transcribe", "/api/v1/bills/extract", "/api/v1/analytics/ask", "/api/v1/messages/draft"}:
                await run_in_threadpool(limit_ai, request)
            response = await call_next(request)
            response.headers["Cache-Control"] = "no-store"
            return response
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
        finally:
            if marker is not None:
                current_store.reset(marker)

    app.include_router(router)
    app.include_router(billing_router)
    app.include_router(accounting_router)
    app.include_router(invoice_router)
    app.include_router(payment_router)
    if web_root is not None:
        app.mount("/", StaticFiles(directory=web_root, html=True), name="frontend")
    return app


frontend_root = os.getenv("KIRAIVA_WEB_ROOT")
app = create_app(web_root=Path(frontend_root) if frontend_root else None)
