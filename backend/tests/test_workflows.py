from datetime import datetime
import json
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def client(tmp_path):
    settings = Settings(tmp_path / "kiraiva.db", ZoneInfo("Asia/Kolkata"), "local")
    with TestClient(create_app(settings)) as session:
        yield session


def test_approval_requires_matching_review(client):
    note = {
        "client_note_id": "voice-one", "language": "hinglish",
        "transcript": "Aaj 5 log Maggi maangne aaye, stock khatam tha. Kal Soma didi ko 2 litre doodh chahiye.",
    }
    assert client.post("/api/v1/notes/commit", json={**note, "intents": []}).status_code == 409
    review = client.post("/api/v1/notes/extract", json=note).json()
    payload = {**note, "intents": review["intents"], "approval_id": review["approval_id"]}
    assert client.post("/api/v1/notes/commit", json={**payload, "transcript": "other"}).status_code == 409
    assert client.post("/api/v1/notes/commit", json={**payload, "intents": payload["intents"] * 2}).status_code == 422
    result = client.post("/api/v1/notes/commit", json=payload)
    assert result.status_code == 200
    assert client.post("/api/v1/notes/commit", json=payload).json() == result.json()
    again = client.post("/api/v1/notes/extract", json={**note, "client_note_id": "voice-two"}).json()
    assert again["possible_duplicate"] is True
    events = client.get("/api/v1/activity").json()
    assert {row["kind"] for row in events} >= {"voice_suggestion", "voice_approved"}


def test_ledger_sandbox_refund_pdf_and_idempotency(client):
    invoice = {
        "request_id": "day-sales", "payment_status": "upi", "status": "draft",
        "lines": [{"item": "Milk", "quantity": "0.5", "unit": "L", "price_kind": "unit", "price": "80"}],
        "discount_paise": 100, "tax_basis_points": 500, "round_rupee": True,
    }
    preview = client.post("/api/v1/bills/preview", json=invoice).json()
    assert preview == {"subtotal_paise": 4000, "discount_paise": 100, "tax_paise": 195,
                       "rounding_paise": 5, "total_paise": 4100}
    draft = client.post("/api/v1/bills", json=invoice).json()
    bill_id = draft["id"]
    assert client.get(f"/api/v1/bills/{bill_id}/pdf").status_code == 404
    assert client.get("/api/v1/analytics").json()["gross_sales_paise"] == 0
    final = client.post("/api/v1/bills", json={**invoice, "status": "finalized"}).json()
    assert final["id"] == bill_id
    assert final["total_paise"] == 4100
    assert client.get("/api/v1/analytics").json()["collected_paise"] == 0
    event = {"bill_id": bill_id, "amount_paise": 4100, "reference": "demo-transaction"}
    synced = client.post("/api/v1/payments/sandbox/sync", json=event)
    assert synced.status_code == 200
    assert client.post("/api/v1/payments/sandbox/sync", json=event).json() == synced.json()
    refund = {"amount_paise": 1250, "reason": "Returned part of order", "request_id": "refund-1"}
    assert client.post(f"/api/v1/bills/{bill_id}/refunds", json=refund).status_code == 200
    assert client.post(f"/api/v1/bills/{bill_id}/refunds", json=refund).status_code == 200
    assert client.post(f"/api/v1/bills/{bill_id}/refunds", json={**refund, "amount_paise": 4100,
                       "request_id": "refund-2"}).status_code == 422
    summary = client.post("/api/v1/analytics/ask", json={"text": "Aaj kitni sales hui?"}).json()["summary"]
    assert (summary["gross_sales_paise"], summary["collected_paise"], summary["refunds_paise"],
            summary["net_sales_paise"]) == (4100, 4100, 1250, 2850)
    pdf = client.get(f"/api/v1/bills/{bill_id}/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF-")


def test_inventory_and_price_memory_do_not_turn_requests_into_units(client):
    assert client.get("/api/v1/store").json()["demo"] is True
    restock = client.get("/api/v1/restock").json()
    maggi = next(row for row in restock if row["product_name"] == "Maggi")
    assert maggi["customer_count"] == 12
    assert maggi["evidence"]["candidates"] == []
    assert client.post("/api/v1/inventory", json={"product":"Milk","unit":"L","on_hand":2}).status_code == 200
    milk = client.post("/api/v1/bills/extract", json={"transcript":"1000 ml milk","language":"en"}).json()
    assert milk["lines"][0]["price"] == "0.07"
    ambiguous = client.post("/api/v1/bills/extract", json={"transcript":"2 L milk ₹110","language":"en"}).json()
    assert ambiguous["lines"][0]["price"] == ""
    assert ambiguous["lines"][0]["price_kind"] is None


def test_sandbox_signature_and_demo_qr_restriction(client, monkeypatch):
    monkeypatch.setenv("KIRAIVA_SANDBOX_SECRET", "test-marker")
    response = client.post("/api/v1/payments/sandbox/webhook", content=b"{}", headers={"x-kiraiva-signature":"bad"})
    assert response.status_code == 401
    assert client.post("/api/v1/payments/qr", content=b"example").status_code == 403


def test_agent_proposals_are_validated_and_store_identity_is_not_an_argument():
    from app.agent import Proposal
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        Proposal.model_validate({"tool": "get_revenue_summary", "store_id": "other"})
    with pytest.raises(ValidationError):
        Proposal.model_validate({"tool": "finalize_invoice"})


CASES = json.loads((Path(__file__).parent / "voice_cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[case["id"] for case in CASES])
def test_multilingual_evaluation(case, tmp_path):
    from app.extractor import extract
    from app.models import ExtractNote

    settings = Settings(tmp_path / "test.db", ZoneInfo("Asia/Kolkata"), "local")
    clock = datetime(2026, 12, 6, 10, tzinfo=settings.timezone)
    note = ExtractNote(client_note_id=case["id"], transcript=case["text"], language=case["language"])
    result = extract(note, settings, clock)
    assert len(result["intents"]) == len(case["expected"])
    for actual, expected in zip(result["intents"], case["expected"]):
        assert {key: actual[key] for key in expected} == expected
