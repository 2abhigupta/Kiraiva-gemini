from datetime import timedelta

from .seed import product_key


def seed_finance(db, now):
    if db.execute("SELECT 1 FROM app_meta WHERE key='demo_finance'").fetchone():
        return
    for item, unit, rate in (("Apples", "kg", 18000), ("Milk", "l", 7000),
                             ("KitKat", "pc", 6000), ("Maggi", "pack", 1500), ("Flour", "kg", 4800)):
        db.execute("INSERT OR IGNORE INTO price_memory VALUES (?,?,?)", (product_key(item), unit, rate))
    for offset, quantity in ((0, 3), (1, 5), (2, 8), (4, 4), (7, 7), (13, 6)):
        stamp = (now - timedelta(days=offset)).replace(hour=8, minute=10).isoformat()
        total = quantity * 7000
        bill_id = db.execute("""INSERT INTO bills(request_id,created_at,timezone,total_paise,payment_status)
            VALUES (?,?,?,?,?)""", (f"sample-sale-{offset}", stamp, "Asia/Kolkata", total, "cash")).lastrowid
        db.execute("INSERT INTO bill_lines VALUES (?,?,?,?,?,?,?,?)",
                   (bill_id, 0, "Milk", str(quantity), "L", "unit", 7000, total))
        db.execute("""INSERT INTO payments(provider,reference,bill_id,amount_paise,created_at)
            VALUES (?,?,?,?,?)""", ("cash", f"sample-payment-{offset}", bill_id, total, stamp))
    db.execute("INSERT INTO expenses(label,amount_paise,created_at) VALUES (?,?,?)",
               ("Synthetic delivery expense", 8000, now.isoformat()))
    db.execute("INSERT INTO app_meta VALUES ('demo_finance','1')")
