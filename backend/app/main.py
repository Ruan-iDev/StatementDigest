"""Flow FastAPI application – 100% local, no cloud services."""

from datetime import datetime
from pathlib import Path

from sqlalchemy.orm import sessionmaker

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    auth,
    bank_profiles,
    disclaimers,
    imports,
    ledgers,
    license as license_api,
    cloud_link,
    local_data,
    mobile,
    pdf_preview,
    profiles,
    reports,
    rules,
    settings,
    transactions,
)
from app.api.hosted import (
    PHONE_SESSION_COOKIE,
    attach_phone_memory,
    clear_phone_session_cookie,
    router as hosted_router,
)
from app.config import ensure_data_dirs, get_settings
from app.database import SessionLocal, init_db
from app.guest_sessions import is_guest_token
from app.models import AuthSession
from app.modules.registry import mount_modules, modules_public_payload
from app.security import hash_token
from app.webauthn_flow import router as webauthn_router

ensure_data_dirs()
app_settings = get_settings()

app = FastAPI(
    title="Flow API",
    description="Local-first personal finance: statements → ledgers → P&L",
    version="2.1.17",
)


# Public paths (no session required)
_AUTH_PUBLIC_EXACT = {
    "/api/health",
    "/api/auth/status",
    "/api/auth/login",
    "/api/auth/webauthn/login/options",
    "/api/auth/webauthn/login/verify",
    "/api/auth/register",
    "/api/auth/guest",
    "/api/hosted/login",
    "/api/auth/suggest-password",
    "/api/license/status",
    "/api/license/activate",
    "/api/cloud-link/callback",
    "/docs",
    "/openapi.json",
    "/redoc",
}

# Mutations always allowed for auth + license (even in read-only trial)
_LICENSE_WRITE_ALWAYS = (
    "/api/health",
    "/api/auth/",
    "/api/license/",
    "/api/cloud-link/",
    "/api/mobile/link/",
    "/api/mobile/session",
    "/api/mobile/host/",
)

@app.middleware("http")
async def require_auth_middleware(request: Request, call_next):
    path = request.url.path
    if request.method == "OPTIONS":
        return await call_next(request)
    if path in _AUTH_PUBLIC_EXACT or path.startswith("/docs") or path.startswith("/redoc"):
        return await call_next(request)
    if (
        path == "/api/hosted/pair"
        or path.startswith("/api/hosted/pair/")
        or path == "/api/hosted/invite"
        or path.startswith("/api/hosted/invite/")
        or path == "/api/hosted/device"
        or path == "/api/hosted/session"
        or path == "/api/hosted/announce"
    ):
        return await call_next(request)
    if not path.startswith("/api/"):
        response = await call_next(request)
        if app_settings.hosted and request.query_params.get("business"):
            attach_phone_memory(request, response)
        return response

    auth_header = request.headers.get("Authorization") or ""
    token = None
    used_cookie = False
    if auth_header.lower().startswith("bearer "):
        token = auth_header.split(" ", 1)[1].strip()
    if not token and app_settings.hosted:
        token = (request.cookies.get(PHONE_SESSION_COOKIE) or "").strip()
        used_cookie = bool(token)
    if not token:
        return JSONResponse({"detail": "Not authenticated. Please log in."}, status_code=401)

    # Guest sessions: full app access for try-before-account (writes allowed).
    # Token is in-memory only; data still lands in local SQLite like a normal session.
    if is_guest_token(token):
        request.state.is_guest = True
        return await call_next(request)

    request.state.is_guest = False
    hosted_token = None
    tenant_engine = None
    if app_settings.hosted:
        from app.hosted_tenants import engine_for_token, hosted_engine

        tenant_engine = engine_for_token(token)
        if tenant_engine is None:
            expired = JSONResponse(
                {"detail": "Session expired or invalid. Please log in."}, status_code=401
            )
            if used_cookie:
                clear_phone_session_cookie(expired, request)
            return expired
        hosted_token = hosted_engine.set(tenant_engine)
    db = sessionmaker(bind=tenant_engine)() if tenant_engine is not None else SessionLocal()
    try:
        sess = (
            db.query(AuthSession)
            .filter(
                AuthSession.token_hash == hash_token(token),
                AuthSession.revoked.is_(False),
                AuthSession.expires_at > datetime.utcnow(),
            )
            .first()
        )
        if not sess:
            if hosted_token is not None:
                hosted_engine.reset(hosted_token)
            expired = JSONResponse(
                {"detail": "Session expired or invalid. Please log in."}, status_code=401
            )
            if used_cookie:
                clear_phone_session_cookie(expired, request)
            return expired
    finally:
        db.close()

    # Option C: after trial — allow viewing (GET) but block edits/exports until unlock
    write_exempt = any(path == p or path.startswith(p) for p in _LICENSE_WRITE_ALWAYS)
    if not write_exempt:
        from app.license import get_license_status

        ldb = sessionmaker(bind=tenant_engine)() if tenant_engine is not None else SessionLocal()
        try:
            st = get_license_status(ldb)
            if st.read_only:
                method = request.method.upper()
                is_export = "/pdf" in path or path.rstrip("/").endswith("/export")
                is_mutation = method not in ("GET", "HEAD", "OPTIONS")
                if is_mutation or is_export:
                    if hosted_token is not None:
                        hosted_engine.reset(hosted_token)
                    return JSONResponse(
                        {
                            "detail": (
                                "Read-only mode: your 30-day tester access has ended. "
                                "You can view your data, but changes and exports need an unlock key."
                            ),
                            "code": "trial_read_only",
                            "days_remaining": st.days_remaining,
                            "expired": True,
                            "licensed": st.licensed,
                            "read_only": True,
                        },
                        status_code=402,
                    )
        finally:
            ldb.close()

    engine_token = None
    if tenant_engine is None and request.headers.get("x-flow-device") == "mobile" and token:
        from app.mobile_session import engine_for_token as mobile_engine_for_token
        from app.mobile_session import mobile_engine

        bound = mobile_engine_for_token(token)
        if bound is not None:
            engine_token = mobile_engine.set(bound)
    try:
        return await call_next(request)
    finally:
        if engine_token is not None:
            from app.mobile_session import mobile_engine

            mobile_engine.reset(engine_token)
        if hosted_token is not None:
            from app.hosted_tenants import hosted_engine

            hosted_engine.reset(hosted_token)


# CORS must be outermost so early 401/402/403 JSONResponses from auth still get
# Access-Control-* headers. (add_middleware inserts at front of the stack.)
# Do not use "*" with allow_credentials=True — browsers reject that combo.
app.add_middleware(
    CORSMiddleware,
    allow_origins=app_settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(auth.router, prefix="/api")
app.include_router(webauthn_router, prefix="/api")
app.include_router(license_api.router, prefix="/api")
app.include_router(profiles.router, prefix="/api")
app.include_router(disclaimers.router, prefix="/api")
app.include_router(local_data.router, prefix="/api")
app.include_router(cloud_link.router, prefix="/api")
app.include_router(mobile.router, prefix="/api")
app.include_router(hosted_router, prefix="/api")
app.include_router(settings.router, prefix="/api")
app.include_router(ledgers.router, prefix="/api")
app.include_router(bank_profiles.router, prefix="/api")
app.include_router(imports.router, prefix="/api")
app.include_router(transactions.router, prefix="/api")
app.include_router(rules.router, prefix="/api")
app.include_router(reports.router, prefix="/api")
app.include_router(pdf_preview.router, prefix="/api")
mount_modules(app)


@app.on_event("startup")
def on_startup() -> None:
    from app.config import write_boot_status

    write_boot_status("database")
    init_db()
    if not app_settings.hosted:
        from app.services.cloud_provision import resume_interrupted
        from app.services.cloud_sync import start_background_sync

        resume_interrupted()
        start_background_sync()
    # Silent trial start on first open of this install
    from app.database import SessionLocal
    from app.license import ensure_trial_started

    db = SessionLocal()
    try:
        ensure_trial_started(db)
    finally:
        db.close()
    write_boot_status("ready")


@app.get("/api/modules")
def list_modules():
    """Enabled bolt-on modules shipped with this build."""
    return {"modules": modules_public_payload()}


@app.get("/api/health")
def health():
    # Keep in sync with repo root VERSION (desktop builds may set LEDGERFLOW_APP_VERSION).
    import os

    version = (os.environ.get("LEDGERFLOW_APP_VERSION") or "2.1.19").strip() or "2.1.19"

    return {
        "status": "ok",
        "app": "Flow",
        "local": not app_settings.hosted,
        "version": version,
    }


def _mount_hosted_ui() -> None:
    """Serve the exported phone site from the same origin as the API."""
    raw = (app_settings.ui_dir or "").strip()
    if not app_settings.hosted or not raw:
        return
    root = Path(raw)
    if not root.is_dir():
        return

    @app.get("/")
    def hosted_home():
        return RedirectResponse("/m/")

    app.mount("/", StaticFiles(directory=str(root), html=True), name="hosted-ui")


_mount_hosted_ui()
