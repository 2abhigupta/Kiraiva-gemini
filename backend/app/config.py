import os
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


@dataclass(frozen=True)
class Settings:
    database_path: Path
    timezone: ZoneInfo
    llm_provider: str = "auto"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash"

    cloud_project: str = ""
    model_location: str = "global"
    agent_resource: str = ""
    firebase_api_key: str = ""
    database_backend: str = "sqlite"
    demo_enabled: bool = True
    storage_bucket: str = ""

    @property
    def uses_adk(self) -> bool:
        return bool(self.cloud_project and self.llm_provider != "local")

    def now(self) -> datetime:
        return datetime.now(self.timezone)

    def providers(self) -> list[tuple[str, str]]:
        available = [("gemini", self.gemini_api_key)]
        return [(name, key) for name, key in available if key and self.llm_provider in ("auto", name)]


def load_settings() -> Settings:
    default_db = Path(__file__).resolve().parents[2] / "data" / "kiraiva.db"
    url = os.getenv("DATABASE_URL", f"sqlite:///{default_db.as_posix()}")
    if not url.startswith("sqlite:///") or not url.removeprefix("sqlite:///"):
        raise ValueError("DATABASE_URL must point to a SQLite file")
    provider = os.getenv("LLM_PROVIDER", "auto").strip().lower()
    if provider not in {"auto", "local", "gemini"}:
        raise ValueError("LLM_PROVIDER must be auto, local, or gemini")
    project = os.getenv("GOOGLE_CLOUD_PROJECT", "").strip()
    firebase_key = os.getenv("FIREBASE_WEB_API_KEY", "").strip()
    backend = os.getenv("KIRAIVA_DATABASE_BACKEND", "sqlite")
    if backend not in {"sqlite", "firestore"}:
        raise ValueError("KIRAIVA_DATABASE_BACKEND must be sqlite or firestore")
    if backend == "firestore" and not (project and firebase_key):
        raise ValueError("Firestore requires GOOGLE_CLOUD_PROJECT and FIREBASE_WEB_API_KEY")
    if os.getenv("K_SERVICE"):
        if backend != "firestore":
            raise ValueError("Cloud Run requires Firestore")
        if os.getenv("FIRESTORE_EMULATOR_HOST") or os.getenv("FIREBASE_AUTH_EMULATOR_HOST"):
            raise ValueError("Cloud Run requires production Firebase and Firestore endpoints")
    return Settings(
        database_path=Path(url.removeprefix("sqlite:///")),
        timezone=ZoneInfo(os.getenv("TZ", "Asia/Kolkata")),
        llm_provider=provider,
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash").strip() or "gemini-3.5-flash",
        cloud_project=project,
        model_location=os.getenv("KIRAIVA_MODEL_LOCATION", "global"),
        agent_resource=os.getenv("KIRAIVA_AGENT_RESOURCE", ""),
        firebase_api_key=firebase_key,
        database_backend=backend,
        demo_enabled=os.getenv("KIRAIVA_DEMO_ENABLED", "1") == "1",
        storage_bucket=os.getenv("KIRAIVA_STORAGE_BUCKET", ""),
    )
