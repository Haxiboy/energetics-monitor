"""Alap biztonsági réteg az Energetics Monitor API-hoz.

- Opcionális HTTP Basic hitelesítés: ha az ``ENERGY_UI_PASSWORD`` környezeti
  változó be van állítva, minden kéréshez (UI és API) felhasználónév + jelszó
  kell. A böngésző natívan bekéri, a frontend kódját nem kell módosítani.
  Felhasználónév: ``ENERGY_UI_USER`` (alapértelmezés: ``admin``).
- Origin ellenőrzés: a módosító (nem GET/HEAD/OPTIONS) kéréseket elutasítja,
  ha az ``Origin`` fejléc más hosztról érkezik, mint amit a kérés címez.
  Ez véd a CSRF támadások ellen (idegen weboldal nem küldhet módosító kérést).
- Host allowlist: ha az ``ENERGY_ALLOWED_HOSTS`` (vesszővel elválasztott
  lista, pl. ``localhost,127.0.0.1,192.168.1.10``) be van állítva, más ``Host``
  fejlécű kérést nem szolgál ki. Ez véd a DNS-rebinding ellen.
- Beépített terminál: csak akkor engedélyezett, ha ``ENERGY_ENABLE_TERMINAL=1``.
"""

import base64
import binascii
import os
import secrets
from urllib.parse import urlparse

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def terminal_enabled() -> bool:
    return os.environ.get("ENERGY_ENABLE_TERMINAL", "").strip().lower() in {"1", "true", "yes", "on"}


def allowed_hosts() -> list:
    raw = os.environ.get("ENERGY_ALLOWED_HOSTS", "")
    return [h.strip() for h in raw.split(",") if h.strip()]


def _check_basic_auth(header_value: str, user: str, password: str) -> bool:
    if not header_value or not header_value.lower().startswith("basic "):
        return False
    try:
        decoded = base64.b64decode(header_value[6:].strip()).decode("utf-8")
    except (binascii.Error, UnicodeDecodeError):
        return False
    got_user, sep, got_pass = decoded.partition(":")
    if not sep:
        return False
    user_ok = secrets.compare_digest(got_user.encode("utf-8"), user.encode("utf-8"))
    pass_ok = secrets.compare_digest(got_pass.encode("utf-8"), password.encode("utf-8"))
    return user_ok and pass_ok


class SecurityMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        password = os.environ.get("ENERGY_UI_PASSWORD", "")
        if password:
            user = os.environ.get("ENERGY_UI_USER", "admin")
            if not _check_basic_auth(request.headers.get("authorization", ""), user, password):
                return Response(
                    status_code=401,
                    content="Hitelesítés szükséges.",
                    headers={"WWW-Authenticate": 'Basic realm="Energetics Monitor", charset="UTF-8"'},
                )

        if request.method.upper() not in SAFE_METHODS:
            origin = request.headers.get("origin")
            if origin and origin != "null":
                origin_host = urlparse(origin).netloc.lower()
                req_host = (request.headers.get("host") or "").lower()
                if not origin_host or origin_host != req_host:
                    return JSONResponse(status_code=403, content={"detail": "Idegen eredetű kérés elutasítva."})
            elif origin == "null":
                return JSONResponse(status_code=403, content={"detail": "Idegen eredetű kérés elutasítva."})

        return await call_next(request)
