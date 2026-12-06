import re
from collections import Counter
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from . import agent
from .billing import canonical_unit, known_price
from .database import connect
from .models import Language, Name, Unit
from .extractor import product_name
from .routes import audit, promises_view, restock_view
from .seed import product_key

router = APIRouter(prefix="/api/v1")
Period = Literal["today", "yesterday", "month"]


def bounds(today: date, period: Period):
    if period == "month":
        return today.replace(day=1), today
    day = today - timedelta(days=period == "yesterday")
    return day, day


def summary(db, start, end):
    dates = (start.isoformat(), end.isoformat())
    counts = {}
    for key, table, column, extra in (
        ("gross_sales_paise", "bills", "total_paise", "AND status='finalized'"),
        ("collected_paise", "payments", "amount_paise", ""),
        ("refunds_paise", "refunds", "amount_paise", ""),
        ("expenses_paise", "expenses", "amount_paise", ""),
    ):
        counts[key] = db.execute(
            f"SELECT COALESCE(SUM({column}),0) FROM {table} WHERE substr(created_at,1,10) BETWEEN ? AND ? {extra}",
            dates,
        ).fetchone()[0]
    totals_by_day = db.execute(
        """SELECT substr(created_at,1,10) AS day, SUM(total_paise) AS total_paise FROM bills
           WHERE substr(created_at,1,10) BETWEEN ? AND ? AND status='finalized' GROUP BY day ORDER BY day""",
        dates,
    )
    counts["net_sales_paise"] = counts["gross_sales_paise"] - counts["refunds_paise"]
    demand = db.execute("""SELECT s.product_name, SUM(d.customer_count) AS requests
        FROM demand_entries d JOIN shelf_items s ON s.id=d.shelf_id WHERE d.occurred_on BETWEEN ? AND ?
        GROUP BY s.product_name ORDER BY requests DESC, s.product_name LIMIT 10""", dates)
    qualified = db.execute("""SELECT s.product_name, requested_quantity, requested_unit
        FROM demand_entries d JOIN shelf_items s ON s.id=d.shelf_id
        WHERE d.occurred_on BETWEEN ? AND ? AND requested_quantity IS NOT NULL AND requested_unit IS NOT NULL
        AND missed_count IS NULL AND substitute_accepted IS NULL""", dates)
    missed = []
    from decimal import Decimal, ROUND_HALF_UP
    for row in qualified:
        rate = known_price(db, row["product_name"], row["requested_unit"])
        if rate is not None:
            missed.append(int((rate * Decimal(str(row["requested_quantity"]))).to_integral_value(rounding=ROUND_HALF_UP)))
    last_payment = db.execute("SELECT MAX(created_at) FROM payments").fetchone()[0]
    return {**counts, "start": dates[0], "end": dates[1], "source": "store ledger",
            "last_payment_sync": last_payment, "daily": [dict(row) for row in totals_by_day],
            "top_unmet": [dict(row) for row in demand],
            "estimated_missed_paise": sum(missed) if missed else None,
            "priced_demand_records": len(missed)}


@router.get("/analytics")
def analytics(request: Request, period: Period = "today"):
    settings = request.app.state.settings
    now = settings.now()
    with connect(settings.database_path) as db:
        result = summary(db, *bounds(now.date(), period))
    return {**result, "as_of": now.isoformat(), "demo": getattr(request.state, "demo", True)}


class Question(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    language: Language = "hinglish"


def inferred_query(text):
    text = text.casefold()
    if any(word in text for word in ("compare", "तुलना", "তুলনা")):
        return "compare_sales_periods", "today"
    period = "month" if any(word in text for word in ("month", "mahine", "महीन", "মাস")) else "today"
    if any(word in text for word in ("yesterday", "kal", "कल", "গতকাল")) and period != "month":
        period = "yesterday"
    if any(word in text for word in ("demand", "unavailable", "missed", "স্টক", "मांग")):
        return "get_demand_summary", period
    if any(word in text for word in ("promise", "reservation", "रिमाइंडर", "প্রতিশ্রুতি")):
        return "get_pending_promises", period
    if any(word in text for word in ("restock", "order", "ऑर्डर", "অর্ডার")):
        return "generate_restock_draft", period
    if any(word in text for word in ("sale", "revenue", "bikri", "बिक्री", "বিক্রি", "আয়")):
        return "get_revenue_summary", period
    return None, period


@router.post("/analytics/ask")
def ask(payload: Question, request: Request):
    settings = request.app.state.settings
    tool, period = inferred_query(payload.text)
    mode = "local_rule_engine"
    if settings.uses_adk:
        try:
            selection = agent.propose(settings, "query", transcript=payload.text, language=payload.language)
            if selection.tool:
                tool, period, mode = selection.tool, selection.period, "live_ai"
        except Exception:
            pass
    if tool is None:
        raise HTTPException(422, "Ask about sales, demand, promises or restock")
    now = settings.now()
    with connect(settings.database_path) as db:
        if tool == "get_pending_promises":
            facts = {"promises": [row for row in promises_view(db, now.date()) if row["group"] != "completed"][:15]}
        elif tool == "generate_restock_draft":
            facts = {"items": restock_view(db, now.date())[:15]}
        elif tool == "compare_sales_periods":
            facts = {p: summary(db, *bounds(now.date(), p)) for p in ("today", "yesterday")}
        else:
            facts = {"summary": summary(db, *bounds(now.date(), period))}
    return {"tool": tool, "mode": mode, **facts, "as_of": now.isoformat(),
            "demo": getattr(request.state, "demo", True), "source": "store ledger"}


class Expense(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    amount_paise: int = Field(gt=0, le=10**10)


@router.post("/expenses", status_code=201)
def record_expense(expense: Expense, request: Request):
    settings = request.app.state.settings
    now = settings.now()
    with connect(settings.database_path, write=True) as db:
        row = db.execute("INSERT INTO expenses(label,amount_paise,created_at) VALUES (?,?,?)",
                         (expense.label, expense.amount_paise, now.isoformat())).lastrowid
        audit(db, "expense_recorded", row, {}, now)
    return {"id": row}


@router.get("/activity")
def activity(request: Request, before: int = 2**63-1):
    with connect(request.app.state.settings.database_path) as db:
        rows = db.execute("SELECT * FROM audit_events WHERE id < ? ORDER BY id DESC LIMIT 40", (before,))
        return [dict(row) for row in rows]


class InventoryInput(BaseModel):
    product: Name
    unit: Unit
    on_hand: float = Field(ge=0, le=1000000, allow_inf_nan=False)


@router.post("/inventory")
def record_inventory(payload: InventoryInput, request: Request):
    settings = request.app.state.settings
    now = settings.now()
    product = product_key(product_name(payload.product))
    unit = canonical_unit(payload.unit)
    with connect(settings.database_path, write=True) as db:
        db.execute("INSERT OR REPLACE INTO inventory VALUES (?,?,?,?)", (product, unit, payload.on_hand, now.isoformat()))
        audit(db, "inventory_updated", "store", {}, now)
    return {"status": "saved"}



class DraftRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1500)
    language: Language


@router.post("/messages/draft")
def message_draft(payload: DraftRequest, request: Request):
    settings = request.app.state.settings
    original = payload.text.strip()
    if settings.uses_adk and original:
        try:
            result = agent.propose(settings, "message", draft=original, language=payload.language)
            candidate = result.reply.strip()
            line_items = [line.strip() for line in original.splitlines()[1:] if line.strip()]
            if (candidate and not re.search(r"https?://|www\.", candidate, flags=re.IGNORECASE)
                    and Counter(re.findall(r"\d+[.,:]?\d*", original)) == Counter(re.findall(r"\d+[.,:]?\d*", candidate))
                    and all(line in candidate for line in line_items)):
                return {"draft": candidate, "mode": "live_ai"}
        except Exception:
            pass
    return {"draft": original, "mode": "local_rule_engine"}
