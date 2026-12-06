import os
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.mark.skipif(not os.getenv("FIRESTORE_EMULATOR_HOST"), reason="requires a local Firestore emulator")
def test_firestore_store_isolation_and_restart(tmp_path, monkeypatch):
    from firebase_admin import auth

    def identities(bearer, *, app):
        return {"uid": bearer, "firebase": {"sign_in_provider": "anonymous"}}

    monkeypatch.setattr(auth, "verify_id_token", identities)
    settings = Settings(tmp_path / "unused.db", ZoneInfo("Asia/Kolkata"), "local",
                        cloud_project="demo-kiraiva", firebase_api_key="emulator", database_backend="firestore")
    first = {"Authorization": "Bearer " + uuid4().hex}
    second = {"Authorization": "Bearer " + uuid4().hex}
    note = {"client_note_id": "isolation-test", "language": "en",
            "transcript": "Please keep two litres of milk for Soma tomorrow at 6 pm."}

    with TestClient(create_app(settings)) as client:
        assert client.get("/api/v1/notes").status_code == 401
        assert client.get("/api/v1/store", headers=first).status_code == 200
        assert client.get("/api/v1/store", headers=second).status_code == 200
        proposal = client.post("/api/v1/notes/extract", json=note, headers=first)
        assert proposal.status_code == 200, proposal.text
        review = proposal.json()
        payload = {**note, "approval_id": review["approval_id"], "intents": review["intents"]}
        assert client.post("/api/v1/notes/commit", json=payload, headers=second).status_code == 409
        approval = client.post("/api/v1/notes/commit", json=payload, headers=first)
        assert approval.status_code == 200, approval.text
        assert not tmp_path.joinpath("unused.db").exists()

    with TestClient(create_app(settings)) as restarted:
        first_notes = restarted.get("/api/v1/notes", headers=first).json()
        second_notes = restarted.get("/api/v1/notes", headers=second).json()
        assert any(row["client_note_id"] == note["client_note_id"] for row in first_notes)
        assert not any(row["client_note_id"] == note["client_note_id"] for row in second_notes)
