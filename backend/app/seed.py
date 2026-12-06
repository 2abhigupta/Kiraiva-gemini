import json
from datetime import date, datetime, timedelta

from .models import CommitNote, DemandIntent, PromiseIntent


def seed(db, now: datetime) -> None:
    # This marker also preserves an intentionally emptied demo after a restart.
    if db.execute("SELECT 1 FROM app_meta WHERE key = 'demo_initialized'").fetchone():
        return
    today = now.date()
    tomorrow = today + timedelta(days=1)
    demands = [
        ("Maggi", "out_of_stock", 5, today),
        ("Maggi", "out_of_stock", 7, today - timedelta(days=2)),
        ("Amul Butter", "out_of_stock", 8, today - timedelta(days=1)),
        ("Oats", "never_carried", 6, today - timedelta(days=3)),
        ("Dark Chocolate", "never_carried", 3, today - timedelta(days=5)),
    ]
    for index, (product, reason, count, day) in enumerate(demands):
        detail = "we don't carry it" if reason == "never_carried" else "it was out of stock"
        note = CommitNote(
            client_note_id=f"demo-shelf-{index}",
            transcript=f"{count} customers asked for {product}, but {detail}.",
            language="en",
            intents=[DemandIntent(
                type="unmet_demand", product_name=product, reason=reason,
                customer_count=count, occurred_on=day,
            )],
        )
        insert_note(db, note, datetime.combine(day, now.time(), now.tzinfo))
    promises = [
        ("Soma Didi", "Milk", 2, "L", tomorrow, "07:00", "pending"),
        ("Rahul Bhai", "Sugar", 1, "kg", today, "18:00", "pending"),
        ("Meena Aunty", "Bread", 2, "packets", tomorrow, "08:00", "reserved"),
    ]
    for index, (person, product, qty, unit, day, reminder, status) in enumerate(promises):
        note = CommitNote(
            client_note_id=f"demo-promise-{index}",
            transcript=f"Keep {qty} {unit} {product} for {person}, {'today' if day == today else 'tomorrow'}.",
            language="en",
            intents=[PromiseIntent(
                type="customer_promise", customer_name=person, product_name=product,
                quantity=qty, unit=unit, due_date=day, reminder_time=reminder, status=status,
            )],
        )
        insert_note(db, note, now)
    db.execute(
        """INSERT INTO restock(shelf_id, order_quantity, order_unit)
           SELECT id, 12, 'packs' FROM shelf_items WHERE product_key = 'maggi'"""
    )
    db.execute("INSERT INTO app_meta VALUES ('demo_initialized', '1')")


def reset(db, now: datetime) -> None:
    db.execute("DELETE FROM voice_notes")
    db.execute("DELETE FROM shelf_items")
    db.execute("DELETE FROM app_meta WHERE key = 'demo_initialized'")
    seed(db, now)


def product_key(name: str) -> str:
    return " ".join(name.casefold().split())


def store_intents(intents: list) -> str:
    return json.dumps([intent.model_dump(mode="json") for intent in intents], ensure_ascii=False)


def insert_note(db, note: CommitNote, now: datetime) -> int:
    stamp = now.isoformat()
    cursor = db.execute(
        """INSERT INTO voice_notes(client_note_id, transcript, language, intents, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(client_note_id) DO NOTHING""",
        (note.client_note_id, note.transcript, note.language, store_intents(note.intents), stamp, stamp),
    )
    if cursor.rowcount == 0:
        return db.execute("SELECT id FROM voice_notes WHERE client_note_id = ?", (note.client_note_id,)).fetchone()["id"]
    note_id = cursor.lastrowid
    sync_actions(db, note_id, note.intents, now.date())
    return note_id


def sync_actions(db, note_id: int, intents: list, note_day: date, previous_intents: list | None = None) -> None:
    previous_demands = {}
    for row in db.execute(
        "SELECT * FROM demand_entries WHERE note_id = ? ORDER BY position", (note_id,),
    ):
        previous_demands.setdefault(row["shelf_id"], []).append(row)
    old_promises = {}
    for row in db.execute("SELECT * FROM promises WHERE note_id = ? ORDER BY position", (note_id,)):
        key = (row["product_key"], product_key(row["customer_name"]))
        old_promises.setdefault(key, []).append(row)

    # Free positions while retaining IDs so reordering cards cannot cause uniqueness collisions.
    for table in ("demand_entries", "promises"):
        db.execute(f"UPDATE {table} SET position = -position - 1 WHERE note_id = ?", (note_id,))

    for position, intent in enumerate(intents):
        if isinstance(intent, DemandIntent):
            key = product_key(intent.product_name)
            db.execute(
                """INSERT INTO shelf_items(product_name, product_key, reason) VALUES (?, ?, ?)
                   ON CONFLICT(product_key, reason) DO NOTHING""",
                (intent.product_name, key, intent.reason),
            )
            shelf = db.execute(
                "SELECT id, active_cycle FROM shelf_items WHERE product_key = ? AND reason = ?",
                (key, intent.reason),
            ).fetchone()
            matches = previous_demands.get(shelf["id"], [])
            prior = matches.pop(0) if matches else None
            day = intent.occurred_on or (date.fromisoformat(prior["occurred_on"]) if prior else note_day)
            values = (
                position, day.isoformat(), intent.customer_count, intent.requested_quantity,
                intent.requested_unit, intent.substitute_accepted, intent.missed_count,
            )
            if prior:
                db.execute(
                    """UPDATE demand_entries SET position = ?, occurred_on = ?, customer_count = ?,
                       requested_quantity = ?, requested_unit = ?, substitute_accepted = ?, missed_count = ? WHERE id = ?""",
                    (*values, prior["id"]),
                )
            else:
                db.execute(
                    """INSERT INTO demand_entries(note_id, shelf_id, cycle, position, occurred_on, customer_count,
                       requested_quantity, requested_unit, substitute_accepted, missed_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (note_id, shelf["id"], shelf["active_cycle"], *values),
                )
            continue

        key = (product_key(intent.product_name), product_key(intent.customer_name))
        matches = old_promises.get(key, [])
        prior = matches.pop(0) if matches else None
        fields = intent.model_dump(mode="json")
        mutable = ("quantity", "unit", "due_date", "due_time", "suggested_reminder_time", "reminder_time", "status")
        if prior and previous_intents:
            original = previous_intents[prior["position"]]
            for field in mutable:
                if fields[field] == original.get(field):
                    fields[field] = prior[field]
        values = (position, intent.customer_name, intent.product_name, key[0], *(fields[field] for field in mutable))
        if prior:
            db.execute(
                """UPDATE promises SET position = ?, customer_name = ?, product_name = ?, product_key = ?,
                   quantity = ?, unit = ?, due_date = ?, due_time = ?, suggested_reminder_time = ?, reminder_time = ?, status = ?
                   WHERE id = ?""",
                (*values, prior["id"]),
            )
        else:
            db.execute(
                """INSERT INTO promises(note_id, position, customer_name, product_name, product_key, quantity, unit,
                   due_date, due_time, suggested_reminder_time, reminder_time, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (note_id, *values),
            )

    for table in ("demand_entries", "promises"):
        db.execute(f"DELETE FROM {table} WHERE note_id = ? AND position < 0", (note_id,))
    prune_restock(db)


def prune_restock(db) -> None:
    db.execute(
        """DELETE FROM restock WHERE NOT EXISTS (
               SELECT 1 FROM demand_entries d JOIN shelf_items s ON s.id = d.shelf_id
               WHERE d.shelf_id = restock.shelf_id AND d.cycle = s.active_cycle
           )"""
    )
