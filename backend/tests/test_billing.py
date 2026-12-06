import sqlite3
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.database import SCHEMA
from app.main import create_app


@pytest.fixture
def settings(tmp_path):
    return Settings(tmp_path / "shop.db", ZoneInfo("Asia/Kolkata"), "local")


def test_extract_explicit_and_ambiguous_prices(settings):
    with TestClient(create_app(settings)) as client:
        response = client.post("/api/v1/bills/extract", json={
            "language": "bn",
            "transcript": "০.৫ লিটার দুধ ৭০ টাকা প্রতি লিটার; 2 pieces KitKat ₹160 total; 1 kg apples ₹90; 1 kg rice",
        })
        assert response.status_code == 200
        milk, chocolate, apples, rice = response.json()["lines"]
        assert milk == {"item": "দুধ", "quantity": "0.5", "unit": "লিটার", "price": "70", "price_kind": "unit"}
        assert chocolate["price_kind"] == "line"
        assert chocolate["price"] == "160"
        assert [(line["price"], line["price_kind"]) for line in (apples, rice)] == [("", None), ("", None)]


def test_bill_rounding_retry_restart_and_legacy_database(settings):
    with sqlite3.connect(settings.database_path) as db:
        db.executescript(SCHEMA.split("CREATE TABLE IF NOT EXISTS bills")[0])
        db.execute("INSERT INTO app_meta(key, value) VALUES ('existing', 'keep')")
    payload = {"request_id": "counter-1", "lines": [
        {"item": "दूध", "quantity": "0.5", "unit": "L", "price_kind": "unit", "price": "70.01"},
        {"item": "KitKat", "quantity": "2", "unit": "pc", "price_kind": "line", "price": "160"},
    ]}
    with TestClient(create_app(settings)) as client:
        response = client.post("/api/v1/bills", json=payload)
        assert response.status_code == 200, response.text
        bill = response.json()
        assert bill["lines"][0]["total_paise"] == 3501
        assert bill["total_paise"] == 19501
        assert bill["created_at"].endswith("+05:30")
        assert client.post("/api/v1/bills", json=payload).json() == bill

    with TestClient(create_app(settings)) as client:
        assert client.get(f"/api/v1/bills/{bill['id']}").json() == bill
        assert len(client.get("/api/v1/bills").json()) == 1
        assert client.get("/api/v1/bills/9999").status_code == 404
    with sqlite3.connect(settings.database_path) as db:
        assert db.execute("SELECT value FROM app_meta WHERE key = 'existing'").fetchone() == ("keep",)


@pytest.mark.parametrize(("field", "value"), [
    ("price_kind", None), ("price", "-1"), ("price", "0.001"), ("quantity", "0"), ("item", "   "),
])
def test_invalid_bill_creates_no_record(settings, field, value):
    line = {"item": "Milk", "quantity": "0.5", "unit": "L", "price_kind": "unit", "price": "70"}
    line[field] = value
    with TestClient(create_app(settings)) as client:
        assert client.post("/api/v1/bills", json={"request_id": "bad", "lines": [line]}).status_code == 422
        assert client.get("/api/v1/bills").json() == []
