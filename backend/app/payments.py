import hashlib
import hmac
from io import BytesIO
import os
from typing import Protocol
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from .database import connect
from .invoices import _blob, store_name
from .routes import audit

router = APIRouter(prefix="/api/v1")


class PaymentEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    bill_id: int = Field(gt=0)
    amount_paise: int = Field(gt=0, le=10**13)


class PaymentProvider(Protocol):
    name: str

    def verify(self, body: bytes, signature: str) -> PaymentEvent: ...


class SandboxProvider:
    name = "sandbox"

    def __init__(self, key: bytes):
        self.key = key

    def sign(self, body: bytes) -> str:
        return hmac.new(self.key, body, hashlib.sha256).hexdigest()

    def verify(self, body: bytes, signature: str) -> PaymentEvent:
        if not hmac.compare_digest(self.sign(body), signature):
            raise HTTPException(401, "Invalid sandbox signature")
        try:
            return PaymentEvent.model_validate_json(body)
        except ValidationError as exc:
            raise HTTPException(422, "Invalid sandbox event") from exc


def process_payment(db, provider: PaymentProvider, event: PaymentEvent, now):
    previous = db.execute("SELECT * FROM payments WHERE reference=?", (event.reference,)).fetchone()
    if previous:
        if (previous["bill_id"], previous["amount_paise"], previous["provider"]) != (
            event.bill_id, event.amount_paise, provider.name
        ):
            raise HTTPException(409, "Payment reference is already used")
        return dict(previous)
    bill = db.execute("SELECT * FROM bills WHERE id=?", (event.bill_id,)).fetchone()
    if not bill or bill["status"] != "finalized":
        raise HTTPException(404, "Finalized invoice not found")
    paid = db.execute("SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE bill_id=?", (event.bill_id,)).fetchone()[0]
    if event.amount_paise != bill["total_paise"] - paid:
        raise HTTPException(409, "Sandbox payment must match the outstanding total")
    payment_id = db.execute(
        "INSERT INTO payments(provider,reference,bill_id,amount_paise,created_at) VALUES (?,?,?,?,?)",
        (provider.name, event.reference, event.bill_id, event.amount_paise, now.isoformat()),
    ).lastrowid
    db.execute("INSERT INTO reconciliations(payment_id,created_at,status) VALUES (?,?,?)",
               (payment_id, now.isoformat(), "matched"))
    audit(db, "sandbox_payment_matched", payment_id, {"invoice_id": event.bill_id}, now)
    return dict(db.execute("SELECT * FROM payments WHERE id=?", (payment_id,)).fetchone())


def sandbox(request):
    if not getattr(request.state, "demo", True):
        raise HTTPException(403, "Sandbox is available in demonstration stores")
    return SandboxProvider(request.app.state.sandbox_key)


@router.post("/payments/sandbox/sync")
def sync_demo(event: PaymentEvent, request: Request):
    provider = sandbox(request)
    body = event.model_dump_json().encode()
    verified = provider.verify(body, provider.sign(body))
    settings = request.app.state.settings
    with connect(settings.database_path, write=True) as db:
        return process_payment(db, provider, verified, settings.now())


@router.post("/payments/sandbox/webhook")
async def sandbox_webhook(request: Request):
    provider = sandbox(request)
    if not os.getenv("KIRAIVA_SANDBOX_SECRET"):
        raise HTTPException(503, "External sandbox events are disabled")
    body = await request.body()
    if len(body) > 4096:
        raise HTTPException(413, "Sandbox event is too large")
    event = provider.verify(body, request.headers.get("x-kiraiva-signature", ""))

    def save():
        settings = request.app.state.settings
        with connect(settings.database_path, write=True) as db:
            return process_payment(db, provider, event, settings.now())

    return await run_in_threadpool(save)


@router.get("/payments")
def list_payments(request: Request):
    with connect(request.app.state.settings.database_path) as db:
        return [dict(row) for row in db.execute("""SELECT p.*, r.status AS reconciliation
            FROM payments p LEFT JOIN reconciliations r ON r.payment_id=p.id
            ORDER BY p.id DESC LIMIT 50""")]


class StoreSettings(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@router.get("/settings")
def settings_view(request: Request):
    with connect(request.app.state.settings.database_path) as db:
        return {"name": store_name(db, request), "demo": getattr(request.state, "demo", True)}


@router.patch("/settings")
def update_settings(payload: StoreSettings, request: Request):
    if getattr(request.state, "demo", True):
        raise HTTPException(403, "Demo store name is fixed")
    settings = request.app.state.settings
    name = payload.name.strip()
    if not name:
        raise HTTPException(422, "Enter a store name")
    with connect(settings.database_path, write=True) as db:
        db.execute("INSERT OR REPLACE INTO app_meta VALUES ('store_name', ?)", (name,))
        audit(db, "store_settings_updated", "store", {}, settings.now())
    return {"name": name, "demo": False}


@router.post("/payments/qr")
async def upload_qr(request: Request):
    if getattr(request.state, "demo", True):
        raise HTTPException(403, "Merchant QR upload is available in owner stores")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > 2 * 1024 * 1024:
            raise HTTPException(413, "Upload a PNG or JPEG under 2 MiB")

    def save():
        from PIL import Image
        blob = _blob(request, "merchant-qr.png")
        if blob is None:
            raise HTTPException(503, "Cloud Storage is required for merchant images")
        try:
            with Image.open(BytesIO(data)) as image:
                if image.format not in {"PNG", "JPEG"} or image.width * image.height > 4_000_000:
                    raise ValueError
                out = BytesIO()
                image.convert("RGB").save(out, format="PNG")
        except (OSError, ValueError, Image.DecompressionBombError) as exc:
            raise HTTPException(422, "Upload a valid merchant PNG or JPEG") from exc
        blob.upload_from_string(out.getvalue(), content_type="image/png", timeout=12)
        settings = request.app.state.settings
        with connect(settings.database_path, write=True) as db:
            audit(db, "merchant_qr_uploaded", "store", {}, settings.now())
        return {"status": "saved"}

    return await run_in_threadpool(save)


@router.get("/payments/qr")
def get_qr(request: Request):
    blob = _blob(request, "merchant-qr.png")
    if blob is None or not blob.exists(timeout=5):
        raise HTTPException(404, "This store has no merchant QR")
    return Response(blob.download_as_bytes(timeout=8), media_type="image/png",
                    headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})
