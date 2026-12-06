import re
import unicodedata
from decimal import ROUND_HALF_UP, Decimal
from uuid import uuid4
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, StringConstraints

from . import agent
from .database import connect
from .extractor import normalized, product_name
from .routes import audit
from .seed import product_key

router = APIRouter(prefix="/api/v1/bills")
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
PriceKind = Literal["unit", "line"]


class BillTranscript(BaseModel):
    transcript: Annotated[Text, Field(max_length=6000)]
    language: Literal["en", "hi", "hinglish", "bn"]


class BillLine(BaseModel):
    item: Annotated[Text, Field(max_length=160)]
    quantity: Annotated[Decimal, Field(gt=0, max_digits=7, decimal_places=3)]
    unit: Annotated[Text, Field(max_length=32)]
    price_kind: PriceKind
    price: Annotated[Decimal, Field(ge=0, max_digits=10, decimal_places=2)]


class BillInput(BaseModel):
    request_id: Annotated[Text, Field(max_length=80)]
    lines: Annotated[list[BillLine], Field(min_length=1, max_length=50)]
    payment_status: Literal["cash", "upi", "unpaid"] = "unpaid"
    discount_paise: int = Field(default=0, ge=0, le=1_000_000_000)
    tax_basis_points: int = Field(default=0, ge=0, le=10000)
    round_rupee: bool = False
    status: Literal["draft", "finalized"] = "finalized"


NUMBER = r"(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)"
UNIT = r"(?:kg|g|l|ml|kilos?|kilograms?|grams?|lit(?:er|re)s?|pieces?|pcs?|packets?|packs?|bottles?|किलो|ग्राम|लीटर|पीस|पैकेट|কেজি|গ্রাম|লিটার|পিস|প্যাকেট)"
MONEY = rf"(?:₹\s*(?P<symbol>{NUMBER})|(?<![0-9.,])(?P<spoken>{NUMBER})\s*(?:rupees?|rs\.?|rupaye?|रुपये|रुपए|रुपया|টাকা))(?![0-9]|[.,][0-9])"
MARKER = r"each|per\s+\w+|total|altogether|प्रति\s+\S+|कुल|মোট|প্রতি\s+\S+"
PRICE = re.compile(
    rf"(?:(?P<before>@|(?<!\S)(?:at|{MARKER})\s+)\s*)?{MONEY}"
    rf"(?:\s*(?P<after>{MARKER}|/\s*\w+))?[.!।]?\s*$",
    re.IGNORECASE,
)
START = re.compile(rf"^(?P<quantity>{NUMBER})\s*(?:(?P<unit>{UNIT})(?=\s|$)\s*)?(?P<item>.+)$", re.IGNORECASE)
END = re.compile(rf"^(?P<item>.+?)\s+(?P<quantity>{NUMBER})(?:\s*(?P<unit>{UNIT}))?$", re.IGNORECASE)
SEPARATOR = re.compile(r"\s*(?:[;\n+।]|\.(?=\s)|(?<![0-9]),|,(?![0-9]))\s*|\s+(?:and|aur|और|ও|এবং)\s+(?=[0-9])", re.IGNORECASE)
GROUPED_NUMBER = re.compile(r"(?<![0-9,.])[0-9]{1,3}(?:(?:,[0-9]{2})*,[0-9]{3}|(?:,[0-9]{3})+)(?![0-9,])")


def pricing_style(marker: str) -> PriceKind:
    return "line" if marker.strip().lower() in {"total", "altogether", "कुल", "মোট"} else "unit"


def parse_bill(payload: BillTranscript):
    transcript = "".join(
        str(unicodedata.decimal(char)) if char.isdecimal() else char for char in payload.transcript
    )
    transcript = GROUPED_NUMBER.sub(lambda match: match[0].replace(",", ""), transcript)
    clauses = [clause.strip() for clause in SEPARATOR.split(transcript) if clause.strip()]
    if len(clauses) > 50:
        raise HTTPException(422, "A bill can contain up to 50 items")
    lines = []
    for clause in clauses:
        price_match = PRICE.search(clause)
        price = None
        price_kind = None
        description = clause
        if price_match:
            description = clause[:price_match.start()].rstrip(" :-")
            markers = [price_match[name] for name in ("before", "after") if price_match[name]]
            styles = {pricing_style(marker) for marker in markers}
            if len(styles) == 1:
                price_kind = styles.pop()
                price = price_match["symbol"] or price_match["spoken"]
        measurement = START.fullmatch(description) or END.fullmatch(description)
        lines.append({
            "item": measurement["item"].strip() if measurement else description.strip(),
            "quantity": measurement["quantity"] if measurement else "",
            "unit": (measurement["unit"] or "pc") if measurement else "",
            "price": price or "",
            "price_kind": price_kind,
            "price_needs_review": bool(price_match and not price_kind),
        })
    return {"lines": lines}


UNIT_RATES = {
    "kg": ("mass", 1000), "g": ("mass", 1),
    "l": ("volume", 1000), "ml": ("volume", 1), "pc": ("count", 1),
}
UNIT_ALIASES = {
    alias: unit
    for unit, aliases in {
        "kg": "kilo kilos kilogram kilograms किलो কেজি",
        "g": "gram grams ग्राम গ্রাম",
        "l": "litre litres liter liters लीटर लिटर লিটার",
        "pc": "piece pieces pcs पीस পিস",
    }.items() for alias in aliases.split()
}


def canonical_unit(unit):
    return UNIT_ALIASES.get(unit.casefold(), unit.casefold())


def known_price(db, item, unit):
    canonical = canonical_unit(unit)
    candidates = db.execute("SELECT * FROM price_memory WHERE product_key = ?", (product_key(product_name(item)),))
    for row in sorted(candidates, key=lambda row: row["unit"] != canonical):
        if row["unit"] == canonical:
            return Decimal(row["price_paise"])
        source = UNIT_RATES.get(row["unit"])
        target = UNIT_RATES.get(canonical)
        if source and target and source[0] == target[0]:
            return Decimal(row["price_paise"]) * target[1] / source[1]
    return None


@router.post("/extract")
def extract_bill(payload: BillTranscript, request: Request):
    settings = request.app.state.settings
    result = parse_bill(payload)
    mode = "local_rule_engine"
    if settings.uses_adk:
        try:
            transcript = normalized(payload.transcript)
            proposed = agent.propose(settings, "bill", transcript=transcript, language=payload.language)
            grounded = []
            for line in proposed.lines:
                if line.evidence not in transcript or line.item.casefold() not in line.evidence.casefold():
                    continue
                stated = (line.price_evidence or "").strip()
                numeric = normalized(stated)
                quote = re.search(NUMBER, numeric)
                stated_price = (stated and stated in line.evidence and quote and line.price is not None
                                and Decimal(quote.group()) == line.price and line.price_kind)
                grounded.append({"item": line.item, "quantity": str(line.quantity or ""), "unit": line.unit or "",
                                 "price": str(line.price) if stated_price else "",
                                 "price_kind": line.price_kind if stated_price else None,
                                 "price_needs_review": bool(stated and not stated_price)})
            if grounded:
                result["lines"] = grounded
                mode = "live_ai"
        except Exception:
            pass
    with connect(settings.database_path) as db:
        for line in result["lines"]:
            if not line.pop("price_needs_review", False) and line["price"] == "" and line["unit"]:
                rate = known_price(db, line["item"], line["unit"])
                if rate is not None and rate == rate.to_integral_value():
                    line.update(price=f"{rate / 100:.2f}", price_kind="unit")
    return {**result, "extraction_mode": mode}


def calculate_bill(payload):
    lines = []
    for position, line in enumerate(payload.lines):
        price_paise = int(line.price * 100)
        amount = line.quantity * price_paise if line.price_kind == "unit" else Decimal(price_paise)
        total_paise = int(amount.to_integral_value(rounding=ROUND_HALF_UP))
        lines.append((position, line.item, format(line.quantity, "f"), line.unit,
                      line.price_kind, price_paise, total_paise))
    subtotal = sum(line[-1] for line in lines)
    if payload.discount_paise > subtotal:
        raise HTTPException(422, "Discount exceeds the subtotal")
    taxable = subtotal - payload.discount_paise
    tax = (taxable * payload.tax_basis_points + 5000) // 10000
    unrounded = taxable + tax
    rounded = ((unrounded + 50) // 100) * 100 if payload.round_rupee else unrounded
    return lines, {
        "subtotal_paise": subtotal, "discount_paise": payload.discount_paise, "tax_paise": tax,
        "rounding_paise": rounded - unrounded, "total_paise": rounded,
    }


@router.post("/preview")
def preview_bill(payload: BillInput):
    _, totals = calculate_bill(payload)
    return totals


def bill_view(db, bill) -> dict:
    collected = db.execute("SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE bill_id=?", (bill["id"],)).fetchone()[0]
    refunded = db.execute("SELECT COALESCE(SUM(amount_paise),0) FROM refunds WHERE bill_id=?", (bill["id"],)).fetchone()[0]
    sandbox_paid = db.execute("SELECT 1 FROM payments WHERE bill_id=? AND provider='sandbox'", (bill["id"],)).fetchone()
    return {
        **dict(bill),
        "collected_paise": collected,
        "refunded_paise": refunded,
        "sandbox_paid": bool(sandbox_paid),
        "lines": [dict(row) for row in db.execute(
            """SELECT item, quantity, unit, price_kind, price_paise, total_paise
               FROM bill_lines WHERE bill_id = ? ORDER BY position""",
            (bill["id"],),
        )],
    }


@router.post("")
def save_bill(payload: BillInput, request: Request):
    settings = request.app.state.settings
    with connect(settings.database_path, write=True) as db:
        saved = db.execute("SELECT * FROM bills WHERE request_id = ?", (payload.request_id,)).fetchone()
        if saved is not None and saved["status"] != "draft":
            return bill_view(db, saved)

        lines, totals = calculate_bill(payload)
        now = settings.now()
        if saved is not None:
            bill_id = saved["id"]
            db.execute(
                """UPDATE bills SET total_paise=?, discount_paise=?, tax_paise=?, rounding_paise=?,
                   payment_status=?, status=?, created_at=?, tax_basis_points=?, round_rupee=? WHERE id=?""",
                (totals["total_paise"], totals["discount_paise"], totals["tax_paise"],
                 totals["rounding_paise"], payload.payment_status, payload.status, now.isoformat(), payload.tax_basis_points, payload.round_rupee, bill_id),
            )
            db.execute("DELETE FROM bill_lines WHERE bill_id=?", (bill_id,))
        else:
            bill_id = db.execute(
                """INSERT INTO bills(request_id, created_at, timezone, total_paise, discount_paise,
                   tax_paise, rounding_paise, payment_status, status, tax_basis_points, round_rupee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (payload.request_id, now.isoformat(), settings.timezone.key, totals["total_paise"],
                 totals["discount_paise"], totals["tax_paise"], totals["rounding_paise"],
                 payload.payment_status, payload.status, payload.tax_basis_points, payload.round_rupee),
            ).lastrowid
        db.executemany(
            """INSERT INTO bill_lines
               (bill_id, position, item, quantity, unit, price_kind, price_paise, total_paise)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            ((bill_id, *line) for line in lines),
        )
        if payload.status == "finalized":
            for line in payload.lines:
                if line.price_kind == "unit":
                    db.execute("INSERT OR REPLACE INTO price_memory VALUES (?, ?, ?)",
                               (product_key(product_name(line.item)), canonical_unit(line.unit), int(line.price * 100)))
            if payload.payment_status == "cash":
                db.execute("INSERT INTO payments(provider, reference, bill_id, amount_paise, created_at) VALUES (?, ?, ?, ?, ?)",
                           ("cash", f"cash-{bill_id}", bill_id, totals["total_paise"], now.isoformat()))
        audit(db, "invoice_" + payload.status, bill_id, {"payment_status": payload.payment_status}, now)
        return bill_view(db, db.execute("SELECT * FROM bills WHERE id = ?", (bill_id,)).fetchone())


@router.get("")
def list_bills(request: Request, before: int = 2**63-1):
    with connect(request.app.state.settings.database_path) as db:
        return [dict(row) for row in db.execute(
            "SELECT id, created_at, timezone, total_paise, payment_status, status FROM bills WHERE id < ? ORDER BY id DESC LIMIT 50", (before,)
        )]


@router.get("/{bill_id}")
def get_bill(bill_id: int, request: Request):
    with connect(request.app.state.settings.database_path) as db:
        bill = db.execute("SELECT * FROM bills WHERE id = ?", (bill_id,)).fetchone()
        if bill is None:
            raise HTTPException(404, "Bill not found")
        return bill_view(db, bill)


class RefundInput(BaseModel):
    amount_paise: int = Field(gt=0, le=10**13)
    request_id: str = Field(min_length=1, max_length=80)
    reason: Text = Field(max_length=250)


@router.post("/{bill_id}/refunds")
def refund(bill_id: int, payload: RefundInput, request: Request):
    settings = request.app.state.settings
    with connect(settings.database_path, write=True) as db:
        existing = db.execute("SELECT * FROM refunds WHERE request_id=?", (payload.request_id,)).fetchone()
        if existing:
            if existing["bill_id"] != bill_id or existing["amount_paise"] != payload.amount_paise:
                raise HTTPException(409, "Refund key is already used")
            return dict(existing)
        bill = db.execute("SELECT * FROM bills WHERE id=?", (bill_id,)).fetchone()
        if not bill or bill["status"] != "finalized":
            raise HTTPException(409, "Refund requires a finalized invoice")
        paid = db.execute("SELECT COALESCE(SUM(amount_paise), 0) FROM payments WHERE bill_id=?", (bill_id,)).fetchone()[0]
        refunded = db.execute("SELECT COALESCE(SUM(amount_paise), 0) FROM refunds WHERE bill_id=?", (bill_id,)).fetchone()[0]
        if payload.amount_paise > paid - refunded:
            raise HTTPException(422, "Refund exceeds the remaining recorded payment")
        now = settings.now()
        row_id = db.execute(
            "INSERT INTO refunds(bill_id,amount_paise,reason,created_at,request_id) VALUES (?,?,?,?,?)",
            (bill_id, payload.amount_paise, payload.reason, now.isoformat(), payload.request_id),
        ).lastrowid
        audit(db, "invoice_refunded", bill_id, {"refund_id": row_id}, now)
        return dict(db.execute("SELECT * FROM refunds WHERE id=?", (row_id,)).fetchone())


@router.post("/{bill_id}/cancel")
def cancel_bill(bill_id: int, request: Request):
    settings = request.app.state.settings
    with connect(settings.database_path, write=True) as db:
        bill = db.execute("SELECT * FROM bills WHERE id=?", (bill_id,)).fetchone()
        if not bill:
            raise HTTPException(404, "Bill not found")
        if bill["status"] == "cancelled":
            return bill_view(db, bill)
        paid = db.execute("SELECT COALESCE(SUM(amount_paise), 0) FROM payments WHERE bill_id=?", (bill_id,)).fetchone()[0]
        refunded = db.execute("SELECT COALESCE(SUM(amount_paise), 0) FROM refunds WHERE bill_id=?", (bill_id,)).fetchone()[0]
        if paid > refunded or (paid and bill["status"] == "finalized"):
            raise HTTPException(409, "Keep the invoice and its refund history for a recorded payment")
        db.execute("UPDATE bills SET status='cancelled' WHERE id=?", (bill_id,))
        audit(db, "invoice_cancelled", bill_id, {}, settings.now())
        return bill_view(db, db.execute("SELECT * FROM bills WHERE id=?", (bill_id,)).fetchone())
