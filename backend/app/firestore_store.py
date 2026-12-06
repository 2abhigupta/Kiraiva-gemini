"""Firestore persistence for the prototype's bounded store datasets."""

import hashlib
import json
import sqlite3
from contextlib import contextmanager
from contextvars import ContextVar

from fastapi import HTTPException

current_store: ContextVar = ContextVar("current_store", default=None)
TABLES = {
    "app_meta": ("store_settings", ("key",)),
    "voice_notes": ("agent_sessions", ("id",)),
    "shelf_items": ("products", ("id",)),
    "demand_entries": ("demand_records", ("id",)),
    "promises": ("customer_reservations", ("id",)),
    "restock": ("restock_drafts", ("id",)),
    "bills": ("invoices", ("id",)),
    "bill_lines": ("invoice_items", ("bill_id", "position")),
    "approvals": ("approval_requests", ("id",)),
    "audit_events": ("audit_events", ("id",)),
    "inventory": ("inventory", ("product_key", "unit")),
    "price_memory": ("product_prices", ("product_key", "unit")),
    "expenses": ("expenses", ("id",)),
    "payments": ("payments", ("id",)),
    "refunds": ("refunds", ("id",)),
    "reconciliations": ("reconciliation_records", ("id",)),
    "sqlite_sequence": ("record_sequences", ("name",)),
}
MAX_RECORDS_PER_COLLECTION = 2000
MAX_WRITES = 450


def document_key(row, keys):
    return hashlib.sha256(json.dumps([row[key] for key in keys], ensure_ascii=False).encode()).hexdigest()


def rows_by_key(db, table, keys):
    return {
        document_key(row, keys): dict(row)
        for row in db.execute(f"SELECT * FROM {table}")
    }


def _revision(store):
    return (store.get(timeout=6).to_dict() or {}).get("revision", 0)


def _restore(store, db):
    before = {}
    for table, (collection, _) in TABLES.items():
        docs = list(store.collection(collection).limit(MAX_RECORDS_PER_COLLECTION + 1).stream(timeout=8))
        if len(docs) > MAX_RECORDS_PER_COLLECTION:
            raise HTTPException(503, "Store exceeds the prototype data limit")
        rows = {doc.id: doc.to_dict() for doc in docs}
        before[table] = rows
        if table == "sqlite_sequence":
            db.execute("DELETE FROM sqlite_sequence")
        if rows:
            columns = [column["name"] for column in db.execute(f"PRAGMA table_info({table})")]
            for row in rows.values():
                present = [column for column in columns if column in row]
                placeholders = ", ".join("?" for _ in present)
                db.execute(f"INSERT INTO {table} ({', '.join(present)}) VALUES ({placeholders})",
                           tuple(row[column] for column in present))
    return before


def _persist(store, client, db, before, revision):
    from google.cloud.firestore import transactional

    changes = []
    for table, (collection, keys) in TABLES.items():
        previous = before[table]
        current = rows_by_key(db, table, keys)
        if len(current) > MAX_RECORDS_PER_COLLECTION:
            raise HTTPException(409, "Store exceeds the prototype data limit")
        base = store.collection(collection)
        changes.extend((base.document(key), value) for key, value in current.items() if previous.get(key) != value)
        changes.extend((base.document(key), None) for key in previous.keys() - current.keys())
    if not changes:
        return
    if len(changes) > MAX_WRITES:
        raise HTTPException(409, "This operation exceeds the prototype transaction limit")

    @transactional
    def commit(transaction):
        snapshot = store.get(transaction=transaction, timeout=6).to_dict() or {}
        if snapshot.get("revision", 0) != revision:
            raise HTTPException(409, "Store changed. Please try again.")
        for document, value in changes:
            if value is None:
                transaction.delete(document)
            else:
                transaction.set(document, value)
        transaction.set(store, {"revision": revision + 1}, merge=True)

    commit(client.transaction(max_attempts=2))


@contextmanager
def connect_firestore(context, schema, write):
    client, store = context
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    try:
        db.executescript(schema)
        revision = _revision(store)
        before = _restore(store, db)
        if _revision(store) != revision:
            raise HTTPException(409, "Store changed. Please try again.")
        db.commit()
        db.execute("PRAGMA foreign_keys = ON")
        yield db
        if write:
            _persist(store, client, db, before, revision)
    finally:
        db.close()
