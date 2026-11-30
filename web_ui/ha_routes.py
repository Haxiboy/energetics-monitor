import json
import os
import sqlite3
import urllib.error
import urllib.request
from typing import List
from urllib.parse import urlparse
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api/ha", tags=["Home Assistant"])

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(BASE_DIR, "data", "energy_analytics.db")


def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


class HaConfigModel(BaseModel):
    ha_url: str
    # Üres token = a már elmentett token megtartása (a token sosem megy vissza a kliensnek).
    ha_token: str = ""


def _validate_ha_url(raw_url: str) -> str:
    """Csak http(s) sémájú, hosztot tartalmazó URL-t enged (SSRF / file:// ellen)."""
    url = (raw_url or "").strip().rstrip("/")
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(
            status_code=400,
            detail="Érvénytelen Home Assistant URL. Formátum: http(s)://host:port",
        )
    return url


def _load_stored_token(conn) -> str:
    row = conn.execute("SELECT ha_token FROM ha_config WHERE id = 1").fetchone()
    return (row["ha_token"] or "") if row else ""


class MonitoredEntityItem(BaseModel):
    entity_id: str
    friendly_name: str = ""
    role: str = "ignore"
    group_name: str = ""
    unit: str = ""


class MonitoredEntitiesSaveModel(BaseModel):
    items: List[MonitoredEntityItem]


def _fetch_ha_states(ha_url: str, ha_token: str):
    url = ha_url.rstrip("/") + "/api/states"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {ha_token.strip()}",
            "Content-Type": "application/json",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw)
    except urllib.error.HTTPError as e:
        raise HTTPException(status_code=e.code, detail=f"Home Assistant HTTP hiba ({e.code}): {e.reason}")
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Nem sikerült elérni a Home Assistant szervert: {e}")


@router.get("/config")
def get_ha_config():
    conn = get_db()
    row = conn.execute("SELECT ha_url, ha_token FROM ha_config WHERE id = 1").fetchone()
    conn.close()
    if not row:
        return {"ha_url": "http://homeassistant.local:8123", "has_token": False}
    # A tokent szándékosan nem adjuk vissza: aki az API-t eléri, ne tudja kiolvasni.
    return {"ha_url": row["ha_url"], "has_token": bool(row["ha_token"])}


@router.post("/config")
def save_ha_config(cfg: HaConfigModel):
    url = _validate_ha_url(cfg.ha_url)
    conn = get_db()
    try:
        token = cfg.ha_token.strip() or _load_stored_token(conn)
        conn.execute(
            "UPDATE ha_config SET ha_url = ?, ha_token = ? WHERE id = 1",
            (url, token),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "ok"}


@router.post("/test-connection")
def test_ha_connection(cfg: HaConfigModel):
    url = _validate_ha_url(cfg.ha_url)
    token = cfg.ha_token.strip()
    if not token:
        conn = get_db()
        try:
            token = _load_stored_token(conn)
        finally:
            conn.close()
    if not token:
        raise HTTPException(status_code=400, detail="Add meg a Home Assistant URL-t és a Tokent!")
    states = _fetch_ha_states(url, token)
    return {"status": "ok", "entity_count": len(states)}


@router.get("/entities")
def get_merged_entities():
    """Lekéri a HA élő entitásait és összefésüli az adatbázisban mentett szerepkörökkel."""
    conn = get_db()
    cfg = conn.execute("SELECT ha_url, ha_token FROM ha_config WHERE id = 1").fetchone()
    saved_rows = conn.execute("SELECT * FROM monitored_entities").fetchall()
    conn.close()

    saved_map = {r["entity_id"]: dict(r) for r in saved_rows}
    live_states = []

    if cfg and cfg["ha_url"] and cfg["ha_token"]:
        try:
            live_states = _fetch_ha_states(cfg["ha_url"], cfg["ha_token"])
        except HTTPException:
            # Ha a HA épp nem elérhető, a már mentett entitásokat akkor is visszaadjuk
            live_states = []

    merged = []
    seen_ids = set()

    for st in live_states:
        eid = st.get("entity_id", "")
        if not eid:
            continue
        seen_ids.add(eid)
        attrs = st.get("attributes", {})
        saved = saved_map.get(eid, {})
        detail_parts = []
        for attr_key, label, unit_suffix in [
            ("temperature", "T", "°C"),
            ("humidity", "RH", "%"),
            ("wind_speed", "Szél", " km/h"),
            ("current_temperature", "Belső", "°C"),
            ("hvac_action", "Üzem", ""),
        ]:
            val = attrs.get(attr_key)
            if val is not None and val != "":
                detail_parts.append(f"{label}: {val}{unit_suffix}")

        merged.append({
            "entity_id": eid,
            "friendly_name": saved.get("friendly_name") or attrs.get("friendly_name") or eid,
            "state": st.get("state", ""),
            "unit": saved.get("unit") or attrs.get("unit_of_measurement") or "",
            "details": " • ".join(detail_parts),
            "domain": eid.split(".")[0] if "." in eid else "",
            "role": saved.get("role", "ignore"),
            "group_name": saved.get("group_name", ""),
            "is_online": True,
        })

    # Mentett, de jelenleg nem élő entitások hozzáadása
    for eid, saved in saved_map.items():
        if eid not in seen_ids:
            merged.append({
                "entity_id": eid,
                "friendly_name": saved.get("friendly_name") or eid,
                "state": "unavailable",
                "unit": saved.get("unit") or "",
                "domain": eid.split(".")[0] if "." in eid else "",
                "role": saved.get("role", "ignore"),
                "group_name": saved.get("group_name", ""),
                "is_online": False,
            })

    return {"entities": merged, "ha_connected": len(live_states) > 0}


@router.post("/entities")
def save_monitored_entities(payload: MonitoredEntitiesSaveModel):
    conn = get_db()
    for item in payload.items:
        if item.role == "ignore":
            conn.execute("DELETE FROM monitored_entities WHERE entity_id = ?", (item.entity_id,))
        else:
            conn.execute(
                """
                INSERT INTO monitored_entities (entity_id, friendly_name, role, group_name, unit)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(entity_id) DO UPDATE SET
                    friendly_name = excluded.friendly_name,
                    role = excluded.role,
                    group_name = excluded.group_name,
                    unit = excluded.unit
                """,
                (item.entity_id, item.friendly_name, item.role, item.group_name.strip(), item.unit),
            )
    conn.commit()
    conn.close()
    return {"status": "ok"}