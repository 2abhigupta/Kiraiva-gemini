"""Run the multilingual dataset through the configured real ADK backend."""

from datetime import datetime
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))


def main():
    from app.config import load_settings
    from app.extractor import extract
    from app.models import ExtractNote

    settings = load_settings()
    if not settings.uses_adk:
        raise SystemExit("Set GOOGLE_CLOUD_PROJECT and configure ADC to run the live evaluation")
    clock = datetime(2026, 12, 6, 10, tzinfo=settings.timezone)
    cases = json.loads((ROOT / "backend/tests/voice_cases.json").read_text(encoding="utf-8"))
    failed = 0
    for case in cases:
        result = extract(ExtractNote(client_note_id=case["id"], transcript=case["text"], language=case["language"]),
                         settings, clock)
        cards = result["intents"]
        passed = (result["extraction_mode"] == "live_ai" and len(cards) == len(case["expected"])
                  and all(all(actual[key] == value for key, value in expected.items())
                          for actual, expected in zip(cards, case["expected"])))
        print(json.dumps({"id": case["id"], "passed": passed, "mode": result["extraction_mode"],
                          "actual": cards, "expected": case["expected"]}, ensure_ascii=False))
        failed += not passed
    raise SystemExit(int(bool(failed)))


if __name__ == "__main__":
    main()
