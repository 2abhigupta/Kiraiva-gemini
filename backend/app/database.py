import sqlite3
from contextlib import contextmanager
from pathlib import Path

from .firestore_store import connect_firestore, current_store

SCHEMA = """
CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY, client_note_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    proposed TEXT NOT NULL, created_at TEXT NOT NULL, consumed_at TEXT
);
CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, reference TEXT NOT NULL,
    details TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inventory (
    product_key TEXT NOT NULL, unit TEXT NOT NULL, on_hand REAL NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (product_key, unit)
);
CREATE TABLE IF NOT EXISTS price_memory (
    product_key TEXT NOT NULL, unit TEXT NOT NULL, price_paise INTEGER NOT NULL,
    PRIMARY KEY (product_key, unit)
);
CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, amount_paise INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT NOT NULL, reference TEXT NOT NULL UNIQUE,
    bill_id INTEGER NOT NULL REFERENCES bills(id), amount_paise INTEGER NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS refunds (
    id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id INTEGER NOT NULL REFERENCES bills(id),
    amount_paise INTEGER NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS reconciliations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, payment_id INTEGER NOT NULL REFERENCES payments(id),
    created_at TEXT NOT NULL, status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS voice_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_note_id TEXT NOT NULL UNIQUE,
    transcript TEXT NOT NULL,
    language TEXT NOT NULL,
    intents TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shelf_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_name TEXT NOT NULL,
    product_key TEXT NOT NULL,
    reason TEXT NOT NULL,
    active_cycle INTEGER NOT NULL DEFAULT 1,
    restocked_at TEXT,
    UNIQUE (product_key, reason)
);
CREATE TABLE IF NOT EXISTS demand_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id INTEGER NOT NULL REFERENCES voice_notes(id) ON DELETE CASCADE,
    shelf_id INTEGER NOT NULL REFERENCES shelf_items(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    cycle INTEGER NOT NULL,
    occurred_on TEXT NOT NULL,
    customer_count INTEGER NOT NULL,
    requested_quantity REAL,
    requested_unit TEXT,
    substitute_accepted TEXT,
    missed_count INTEGER,
    UNIQUE (note_id, position)
);
CREATE INDEX IF NOT EXISTS demand_by_shelf ON demand_entries(shelf_id, cycle, occurred_on);
CREATE TABLE IF NOT EXISTS promises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    note_id INTEGER NOT NULL REFERENCES voice_notes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    customer_name TEXT NOT NULL,
    product_name TEXT NOT NULL,
    product_key TEXT NOT NULL,
    quantity REAL,
    unit TEXT,
    due_date TEXT,
    due_time TEXT,
    suggested_reminder_time TEXT NOT NULL,
    reminder_time TEXT,
    status TEXT NOT NULL,
    UNIQUE (note_id, position)
);
CREATE INDEX IF NOT EXISTS promises_by_product ON promises(product_key, status, due_date);
CREATE TABLE IF NOT EXISTS restock (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shelf_id INTEGER NOT NULL UNIQUE REFERENCES shelf_items(id) ON DELETE CASCADE,
    order_quantity REAL,
    order_unit TEXT,
    selected INTEGER NOT NULL DEFAULT 1,
    order_status TEXT NOT NULL DEFAULT 'draft',
    sent_at TEXT
);
CREATE TABLE IF NOT EXISTS bills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    timezone TEXT NOT NULL,
    total_paise INTEGER NOT NULL,
    discount_paise INTEGER NOT NULL DEFAULT 0,
    tax_paise INTEGER NOT NULL DEFAULT 0,
    rounding_paise INTEGER NOT NULL DEFAULT 0,
    tax_basis_points INTEGER NOT NULL DEFAULT 0,
    round_rupee INTEGER NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    status TEXT NOT NULL DEFAULT 'finalized'
);
CREATE TABLE IF NOT EXISTS bill_lines (
    bill_id INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    item TEXT NOT NULL,
    quantity TEXT NOT NULL,
    unit TEXT NOT NULL,
    price_kind TEXT NOT NULL,
    price_paise INTEGER NOT NULL,
    total_paise INTEGER NOT NULL,
    PRIMARY KEY (bill_id, position)
);
"""


@contextmanager
def connect(path: Path, *, write: bool = False):
    store = current_store.get()
    if store is not None:
        with connect_firestore(store, SCHEMA, write) as db:
            yield db
        return
    db = sqlite3.connect(path, timeout=8)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def initialize(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with connect(path) as db:
        db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE")
        columns = {row["name"] for row in db.execute("PRAGMA table_info(bills)")}
        additions = {
            "discount_paise": "INTEGER NOT NULL DEFAULT 0",
            "tax_paise": "INTEGER NOT NULL DEFAULT 0",
            "rounding_paise": "INTEGER NOT NULL DEFAULT 0",
            "tax_basis_points": "INTEGER NOT NULL DEFAULT 0",
            "round_rupee": "INTEGER NOT NULL DEFAULT 0",
            "payment_status": "TEXT NOT NULL DEFAULT 'unpaid'",
            "status": "TEXT NOT NULL DEFAULT 'finalized'",
        }
        for name, definition in additions.items():
            if name not in columns:
                db.execute(f"ALTER TABLE bills ADD COLUMN {name} {definition}")
