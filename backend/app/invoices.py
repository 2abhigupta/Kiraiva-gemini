from io import BytesIO
from pathlib import Path
import hashlib
import os

from fastapi import APIRouter, HTTPException, Request, Response

from .billing import bill_view
from .database import connect

router = APIRouter(prefix="/api/v1")
DEFAULT_NAME = "My Kirana Store"
DEMO_NAME = "Sharma Kirana Store"


def setting(db, key, fallback=""):
    row = db.execute("SELECT value FROM app_meta WHERE key=?", (key,)).fetchone()
    return row["value"] if row else fallback


def store_name(db, request):
    return DEMO_NAME if getattr(request.state, "demo", True) else setting(db, "store_name", DEFAULT_NAME)


def _blob(request, filename):
    settings = request.app.state.settings
    if not settings.storage_bucket:
        return None
    from google.cloud import storage
    store_id = getattr(request.state, "store_id", "local-demo")
    return storage.Client(project=settings.cloud_project).bucket(settings.storage_bucket).blob(f"{store_id}/{filename}")


def invoice_pdf(bill, name, qr=None):
    from fpdf import FPDF
    from fpdf.fonts import FontFace

    pdf = FPDF()
    pdf.add_page()
    base = Path(os.getenv("KIRAIVA_PDF_FONT_DIR", "/usr/share/fonts/truetype/noto"))
    nirmala = Path("C:/Windows/Fonts/Nirmala.ttc")
    if nirmala.exists():
        pdf.add_font("Invoice", fname=str(nirmala))
    elif (base / "NotoSans-Regular.ttf").exists():
        pdf.add_font("Invoice", fname=str(base / "NotoSans-Regular.ttf"))
        pdf.add_font("Hindi", fname=str(base / "NotoSansDevanagari-Regular.ttf"))
        pdf.add_font("Bengali", fname=str(base / "NotoSansBengali-Regular.ttf"))
        pdf.set_fallback_fonts(["Hindi", "Bengali"])
    else:
        raise RuntimeError("Install Noto Sans, Devanagari and Bengali fonts for invoice rendering")
    pdf.set_text_shaping(True)
    pdf.set_font("Invoice", size=22)
    pdf.set_text_color(17, 36, 62)
    pdf.multi_cell(0, 11, name, new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Invoice", size=11)
    pdf.multi_cell(0, 7, f"Invoice {bill['id']:06d} | {bill['created_at'][:16].replace('T', ' ')} IST",
                   new_x="LMARGIN", new_y="NEXT")
    status = {"cash": "Cash recorded", "upi": "UPI requested", "unpaid": "Unpaid"}[bill["payment_status"]]
    if bill.get("sandbox_paid"):
        status = "Sandbox payment recorded"
    pdf.multi_cell(0, 7, status, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)

    def inr(paise):
        return f"INR {paise // 100:,}.{paise % 100:02d}"

    with pdf.table(col_widths=(44, 16, 21, 19), line_height=9, headings_style=FontFace(emphasis="")) as table:
        for values in [["Item", "Quantity", "Rate", "Amount"], *[
            [line["item"], f"{line['quantity']} {line['unit']}",
             inr(line["price_paise"]) + (" / " + line["unit"] if line["price_kind"] == "unit" else ""),
             inr(line["total_paise"])] for line in bill["lines"]
        ]]:
            row = table.row()
            for value in values:
                row.cell(value)
    pdf.ln(5)
    for label, key in (("Discount", "discount_paise"), ("Tax", "tax_paise"), ("Rounding", "rounding_paise"),
                       ("Total", "total_paise")):
        value = bill[key]
        if value or key == "total_paise":
            pdf.cell(0, 7, f"{label}: {'-' if value < 0 else ''}{inr(abs(value))}", align="R",
                     new_x="LMARGIN", new_y="NEXT")
    if qr:
        pdf.ln(4)
        pdf.cell(0, 7, "Merchant payment QR", new_x="LMARGIN", new_y="NEXT")
        pdf.image(BytesIO(qr), w=34)
    return bytes(pdf.output())


@router.get("/bills/{bill_id}/pdf")
def download_invoice(bill_id: int, request: Request):
    settings = request.app.state.settings
    with connect(settings.database_path) as db:
        row = db.execute("SELECT * FROM bills WHERE id=?", (bill_id,)).fetchone()
        if not row or row["status"] != "finalized":
            raise HTTPException(404, "Finalized invoice not found")
        bill = bill_view(db, row)
        name = store_name(db, request)
    qr = None
    blob = _blob(request, "merchant-qr.png")
    if blob and bill["payment_status"] in {"upi", "unpaid"} and not getattr(request.state, "demo", True):
        if blob.exists(timeout=5):
            qr = blob.download_as_bytes(timeout=8)
    data = invoice_pdf(bill, name, qr)
    version = hashlib.sha256(f"{name}:{bill['collected_paise']}:{bill['refunded_paise']}".encode()
                             + (qr or b"")).hexdigest()[:16]
    destination = _blob(request, f"invoices/{bill_id}-{version}.pdf")
    if destination:
        from google.api_core.exceptions import PreconditionFailed
        try:
            destination.upload_from_string(data, content_type="application/pdf", if_generation_match=0, timeout=10)
        except PreconditionFailed:
            data = destination.download_as_bytes(timeout=10)
    return Response(data, media_type="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="kiraiva-invoice-{bill_id}.pdf"',
        "Cache-Control": "no-store",
    })
