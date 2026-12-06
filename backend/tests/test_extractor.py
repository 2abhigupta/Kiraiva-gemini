from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app import extractor
from app.config import Settings
from app.main import create_app
from app.models import ExtractNote

DEMOS = [
    ("hinglish", "Aaj 5 log Maggi maangne aaye, stock khatam tha. Kal Soma didi ko 2 litre doodh chahiye."),
    ("bn", "আজ তিনজন ম্যাগি চেয়েছিল, স্টক ছিল না। কাল সোমা দিদির জন্য দুই লিটার দুধ রেখে দিও।"),
    ("hinglish", "Is hafte 6 log protein bars maangne aaye, hum rakhte nahi hain."),
    ("hinglish", "Maggi nahi thi, teen logon ne Yippee li aur do bina liye gaye. Rahul bhai ko shayad 1 kg chini chahiye."),
]


@pytest.fixture
def settings(tmp_path):
    return Settings(tmp_path / "kiraiva.db", ZoneInfo("Asia/Kolkata"), "local")


def run_extract(settings, text, language="hinglish"):
    return extractor.extract(
        ExtractNote(client_note_id="test", transcript=text, language=language),
        settings, datetime(2026, 11, 29, 20, 30, tzinfo=timezone.utc),
    )


@pytest.mark.parametrize("case,count,reason", [(0, 5, "out_of_stock"), (1, 3, "out_of_stock"), (2, 6, "never_carried"), (3, 5, "out_of_stock")])
def test_demo(settings, case, count, reason):
    language, text = DEMOS[case]
    result = run_extract(settings, text, language)
    demand, *promises = result["intents"]
    assert result["extraction_mode"] == "local_rule_engine"
    assert demand["customer_count"] == count
    assert demand["requested_quantity"] is None
    assert demand["reason"] == reason
    assert demand["product_name"] == ("Protein Bars" if case == 2 else "Maggi")
    if case in (0, 1):
        promise, = promises
        assert promise["customer_name"] == "Soma Didi"
        assert promise["product_name"] == "Milk"
        assert (promise["quantity"], promise["unit"]) == (2, "L")
        assert promise["due_date"] == "2026-12-01"
        assert promise["due_time"] is None
        assert promise["suggested_reminder_time"] == "07:00"
        assert promise["status"] == ("pending" if case == 0 else "reserved")
    elif case == 2:
        assert promises == []
    else:
        promise, = promises
        assert demand["substitute_accepted"] == "Yippee (3)"
        assert demand["missed_count"] == 2
        assert promise["status"] == "tentative"
        assert promise["product_name"] == "Sugar"
        assert (promise["quantity"], promise["unit"]) == (1, "kg")


@pytest.mark.parametrize(
    "language,text,customer,product,quantity,due,due_time",
    [
        ("hi", "परसों राहुल भाई को आधा किलो चीनी चाहिए।", "Rahul Bhai", "Sugar", 0.5, "2026-12-02", None),
        ("hi", "कल सोमा दीदी के लिए दो लीटर दूध सुबह ७ बजे रख देना।", "Soma Didi", "Milk", 2, "2026-12-01", "07:00"),
        ("en", "Please keep two litres of milk for Soma tomorrow at 6 pm.", "Soma", "Milk", 2, "2026-12-01", "18:00"),
        ("bn", "কাল সোমা দিদির জন্য দুই লিটার দুধ রেখে দিও।", "Soma Didi", "Milk", 2, "2026-12-01", None),
    ],
)
def test_languages(settings, language, text, customer, product, quantity, due, due_time):
    promise, = run_extract(settings, text, language)["intents"]
    assert (promise["customer_name"], promise["product_name"], promise["quantity"]) == (customer, product, quantity)
    assert (promise["due_date"], promise["due_time"]) == (due, due_time)


def test_multiple_actions_without_sentences(settings):
    text = "Aaj 5 log 2 packets Maggi maangne aaye aur kal Soma didi ko aadha kilo chini chahiye"
    demand, promise = run_extract(settings, text)["intents"]
    assert (demand["customer_count"], demand["requested_quantity"]) == (5, 2)
    assert (promise["quantity"], promise["product_name"]) == (0.5, "Sugar")


@pytest.mark.parametrize("word,value", [("ek", 1), ("do", 2), ("teen", 3), ("chaar", 4), ("paanch", 5), ("chhe", 6), ("saat", 7), ("aath", 8), ("तीन", 3), ("पांच", 5), ("পাঁচ", 5)])
def test_spoken_count(settings, word, value):
    demand, = run_extract(settings, f"Aaj {word} log Maggi maangne aaye, stock khatam tha.")["intents"]
    assert demand["customer_count"] == value
    assert demand["requested_quantity"] is None


def test_provider_grounding_and_fallback(settings, monkeypatch):
    settings = Settings(settings.database_path, settings.timezone, "gemini", gemini_api_key="test")
    phrase = "Beena set a bottle of rose syrup aside for Friday"
    proposed = [
        {"type": "customer_promise", "evidence": phrase, "product": "rose syrup", "customer": "Beena", "due_time": "23:00"},
        {"type": "customer_promise", "evidence": phrase, "product": "rose syrup", "customer": "Made Up"},
        {"type": "unmet_demand", "evidence": "invented", "product": "rice"},
    ]
    monkeypatch.setattr(extractor, "_call_provider", lambda *_: proposed)
    result = run_extract(settings, phrase, "en")
    assert result["extraction_mode"] == "live_ai"
    promise, = result["intents"]
    assert (promise["product_name"], promise["customer_name"], promise["due_time"]) == ("Rose Syrup", "Beena", None)

    def provider_error(*_):
        raise OSError("No connection")

    monkeypatch.setattr(extractor, "_call_provider", provider_error)
    result = run_extract(settings, DEMOS[0][1])
    assert result["extraction_mode"] == "local_rule_engine"
    assert len(result["intents"]) == 2


def extract_payload(client, case=0, client_note_id="idempotent-note"):
    language, text = DEMOS[case]
    response = client.post("/api/v1/notes/extract", json={
        "client_note_id": client_note_id, "transcript": text, "language": language,
    })
    assert response.status_code == 200, response.text
    return {
        key: response.json()[key]
        for key in ("client_note_id", "transcript", "language", "intents", "approval_id")
    }


def test_atomic_commit_idempotency_and_restart(settings):
    with TestClient(create_app(settings)) as client:
        payload = extract_payload(client)
        assert len(client.get("/api/v1/notes").json()) == 8
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: client.post("/api/v1/notes/commit", json=payload), range(4)))
        assert all(response.status_code == 200 for response in results)
        ids = {response.json()["note"]["id"] for response in results}
        assert len(ids) == 1
        assert len(client.get("/api/v1/notes").json()) == 9
        assert results[0].json()["shadow_shelf"][0]["customer_count"] == 17
        assert len(client.get("/api/v1/promises").json()) == 4

    with TestClient(create_app(settings)) as restarted:
        assert len(restarted.get("/api/v1/notes").json()) == 9
        assert restarted.get("/api/v1/shadow-shelf", params={"search": "Maggi"}).json()[0]["customer_count"] == 17
        assert restarted.post("/api/v1/demo/reset").status_code == 200
        assert len(restarted.get("/api/v1/notes").json()) == 8


def test_history_extraction_keeps_the_original_date_context(settings, monkeypatch):
    note_time = datetime(2026, 11, 30, 12, tzinfo=settings.timezone)
    monkeypatch.setattr(Settings, "now", lambda _: note_time)
    with TestClient(create_app(settings)) as client:
        payload = extract_payload(client)
        assert client.post("/api/v1/notes/commit", json=payload).status_code == 200
        note_time = datetime(2026, 12, 2, 12, tzinfo=settings.timezone)
        rerun = extract_payload(client)
    assert rerun["intents"][0]["occurred_on"] == "2026-11-30"
    assert rerun["intents"][1]["due_date"] == "2026-12-01"


def test_edit_delete_restock_cycle_and_order(settings):
    with TestClient(create_app(settings)) as client:
        payload = extract_payload(client)
        saved = client.post("/api/v1/notes/commit", json=payload).json()
        note_id, promise_id = saved["note"]["id"], saved["promises"][0]["id"]
        maggi = saved["shadow_shelf"][0]["id"]
        assert client.patch(f"/api/v1/promises/{promise_id}", json={"status": "fulfilled"}).status_code == 200
        confirmed = client.post("/api/v1/restock/confirm-sent")
        assert confirmed.json()["confirmed_count"] == 1
        assert confirmed.json()["items"][0]["order_status"] == "sent_confirmed"
        assert client.post("/api/v1/restock/confirm-sent").json()["confirmed_count"] == 0

        item = client.post(f"/api/v1/shadow-shelf/{maggi}/mark-restocked").json()
        assert (item["customer_count"], item["historical_customer_count"]) == (0, 17)
        assert client.get("/api/v1/restock").json() == []
        assert client.post(f"/api/v1/shadow-shelf/{maggi}/restock-toggle").status_code == 409

        del payload["client_note_id"]
        del payload["approval_id"]
        payload["intents"][0]["customer_count"] = 4
        payload["intents"].reverse()
        edited = client.patch(f"/api/v1/notes/{note_id}", json=payload).json()
        assert edited["promises"][0]["id"] == promise_id
        assert edited["promises"][0]["status"] == "fulfilled"
        assert edited["shadow_shelf"][0]["historical_customer_count"] == 16
        assert edited["shadow_shelf"][0]["customer_count"] == 0
        assert client.delete(f"/api/v1/notes/{note_id}").status_code == 204
        assert client.get(f"/api/v1/promises", params={"group": "completed"}).json() == []
        assert client.get("/api/v1/shadow-shelf", params={"search": "Maggi", "timeframe": "today"}).json()[0]["historical_customer_count"] == 12

        new_payload = extract_payload(client, 3, "new-cycle")
        new_cycle = client.post("/api/v1/notes/commit", json=new_payload).json()["shadow_shelf"][0]
        assert (new_cycle["customer_count"], new_cycle["historical_customer_count"]) == (5, 17)
        restock_id = client.post(f"/api/v1/shadow-shelf/{maggi}/restock-toggle").json()["restock_id"]
        assert client.post("/api/v1/restock/confirm-sent").status_code == 422
        assert client.patch(f"/api/v1/restock/{restock_id}", json={"selected": False}).status_code == 200
        assert client.post("/api/v1/restock/confirm-sent").json()["confirmed_count"] == 0
