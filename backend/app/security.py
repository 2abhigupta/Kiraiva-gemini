import hashlib

from fastapi import HTTPException, Request

from .database import connect
from .seed import seed


def initialize_cloud(app, settings):
    import firebase_admin
    from google.cloud import firestore

    app.state.firestore = firestore.Client(project=settings.cloud_project)
    app.state.firebase = firebase_admin.initialize_app(
        options={"projectId": settings.cloud_project}, name=f"kiraiva-{id(app)}",
    )


def authenticate(request: Request):
    from firebase_admin import auth
    from google.cloud.firestore import transactional

    settings = request.app.state.settings
    scheme, _, bearer = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not bearer:
        raise HTTPException(401, "Sign in to open your store")
    try:
        token = auth.verify_id_token(bearer, app=request.app.state.firebase)
    except (ValueError, auth.InvalidIdTokenError, auth.ExpiredIdTokenError) as exc:
        raise HTTPException(401, "Sign in again to open your store") from exc

    uid = token["uid"]
    demo = token.get("firebase", {}).get("sign_in_provider") == "anonymous"
    if demo and not settings.demo_enabled:
        raise HTTPException(403, "Demo access is disabled")
    if not demo and not token.get("email_verified"):
        raise HTTPException(403, "Verify your email before opening a store")
    client = request.app.state.firestore
    store_id = hashlib.sha256(f"{'demo' if demo else 'owner'}:{uid}".encode()).hexdigest()
    store = client.collection("stores").document(store_id)
    store_data = store.get(timeout=6).to_dict() or {}
    if not store_data:
        member = store.collection("memberships").document(store_id)
        user = client.collection("users").document(store_id)

        @transactional
        def create_store(transaction):
            if store.get(transaction=transaction, timeout=6).exists:
                return
            transaction.set(store, {"owner_uid": uid, "demo": demo, "revision": 0})
            transaction.set(member, {"uid": uid, "role": "owner"})
            transaction.set(user, {"uid": uid, "demo": demo})

        create_store(client.transaction(max_attempts=2))
    elif store_data.get("owner_uid") != uid or store_data.get("demo") != demo:
        raise HTTPException(403, "Store access denied")
    request.state.demo = demo
    request.state.store_id = store_id
    request.state.uid = uid
    return client, store


def bootstrap(request: Request):
    if request.state.demo:
        settings = request.app.state.settings
        with connect(settings.database_path) as db:
            initialized = db.execute("SELECT 1 FROM app_meta WHERE key = 'demo_initialized'").fetchone()
        if initialized is None:
            with connect(settings.database_path, write=True) as db:
                seed(db, settings.now())


def limit_ai(request: Request):
    from google.cloud.firestore import transactional

    client = request.app.state.firestore
    now = request.app.state.settings.now()
    hour = now.strftime("%Y%m%d%H")
    global_limit = client.collection("agent_rate_limits").document(hour)
    user_limit = global_limit.collection("users").document(request.state.store_id)

    @transactional
    def consume(transaction):
        total = (global_limit.get(transaction=transaction, timeout=4).to_dict() or {}).get("count", 0)
        used = (user_limit.get(transaction=transaction, timeout=4).to_dict() or {}).get("count", 0)
        if total >= 100 or used >= 20:
            raise HTTPException(429, "AI usage limit reached for this hour")
        transaction.set(global_limit, {"count": total + 1})
        transaction.set(user_limit, {"count": used + 1})

    consume(client.transaction(max_attempts=3))
