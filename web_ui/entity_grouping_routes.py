import sqlite3
from typing import Any, Dict, List, Optional
from fastapi import APIRouter
from pydantic import BaseModel
from core_engine.param_calibrator import DB_PATH

router = APIRouter(prefix="/api/entities", tags=["Entity Grouping"])

DEFAULT_SYSTEM_GROUPS = [
    "Napenergia",
    "Kazánház",
    "Alapadat",
    "Hálózati mérő",
]

GENERATOR_TYPE_LABELS = {
    "ac": "Klíma",
    "air_conditioner": "Klíma",
    "heat_pump": "Hőszivattyú",
    "wood_boiler": "Vegyes/Fatüzelésű kazán",
    "gas_boiler": "Gázkazán",
    "pellet_boiler": "Pellet kazán",
    "electric_convector": "Elektromos konvektor",
    "infrared_panel": "Infrapanel",
    "electric_heater": "Elektromos befújós",
    "electric_fan_heater": "Elektromos befújós",
    "fireplace": "Kandalló / Kályha",
}

EMITTER_TYPE_LABELS = {
    "radiator": "Radiátor",
    "fancoil": "Fancoil",
    "fan_coil": "Fancoil",
    "floor_heating": "Padlófűtés",
    "wall_heating": "Falfűtés",
    "ceiling_heating": "Mennyezetfűtés",
}


def _get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def ensure_entity_grouping_schema(conn: sqlite3.Connection) -> None:
    cols = [r[1] for r in conn.execute("PRAGMA table_info(monitored_entities)").fetchall()]
    if "target_type" not in cols:
        conn.execute("ALTER TABLE monitored_entities ADD COLUMN target_type TEXT DEFAULT ''")
    if "target_id" not in cols:
        conn.execute("ALTER TABLE monitored_entities ADD COLUMN target_id INTEGER DEFAULT NULL")

    conn.execute(
        "UPDATE monitored_entities SET group_name = 'Napenergia' WHERE LOWER(TRIM(COALESCE(group_name, ''))) = 'solar'"
    )
    conn.commit()


def normalize_group_name(conn: sqlite3.Connection, raw_group: Optional[str]) -> str:
    cleaned = (raw_group or "").strip()
    if not cleaned:
        return ""
    if cleaned.lower() == "solar":
        return "Napenergia"

    canonical_pool: List[str] = list(DEFAULT_SYSTEM_GROUPS)

    for r in conn.execute("SELECT name FROM rooms WHERE name IS NOT NULL AND TRIM(name) != ''").fetchall():
        canonical_pool.append(str(r["name"]).strip())

    for r in conn.execute(
        "SELECT DISTINCT group_name FROM monitored_entities WHERE group_name IS NOT NULL AND TRIM(group_name) != ''"
    ).fetchall():
        canonical_pool.append(str(r["group_name"]).strip())

    low = cleaned.lower()
    for candidate in canonical_pool:
        if candidate.lower() == low:
            return candidate
    return cleaned


def _format_emitter_category(row_dict: Dict[str, Any]) -> str:
    raw = str(
        row_dict.get("category")
        or row_dict.get("emitter_type")
        or row_dict.get("type")
        or ""
    ).strip()
    if not raw:
        name_low = str(row_dict.get("name") or "").lower()
        if "fancoil" in name_low or "fan-coil" in name_low:
            return "Fancoil"
        if "padló" in name_low:
            return "Padlófűtés"
        return "Radiátor"
    return EMITTER_TYPE_LABELS.get(raw.lower(), raw)


def _format_generator_category(row_dict: Dict[str, Any]) -> str:
    raw = str(
        row_dict.get("generator_type")
        or row_dict.get("category")
        or row_dict.get("type")
        or ""
    ).strip()
    if not raw:
        return "Hőtermelő"
    return GENERATOR_TYPE_LABELS.get(raw.lower(), raw)


def _is_central_generator(row_dict: Dict[str, Any]) -> bool:
    scope = str(
        row_dict.get("scope")
        or row_dict.get("location")
        or row_dict.get("placement")
        or ""
    ).strip().lower()
    if scope in ("central", "központi", "kozponti"):
        return True
    if row_dict.get("is_central") in (1, True, "1"):
        return True
    cat_low = _format_generator_category(row_dict).lower()
    return "kazán" in cat_low or "kazan" in cat_low


class EntityGroupingUpdateItem(BaseModel):
    entity_id: str
    friendly_name: Optional[str] = None
    role: str = "ignore"
    group_name: str = ""
    unit: Optional[str] = ""
    target_type: Optional[str] = ""
    target_id: Optional[int] = None


class EntityGroupingBulkPayload(BaseModel):
    items: List[EntityGroupingUpdateItem]


@router.get("/grouping-metadata")
def get_grouping_metadata():
    conn = _get_db()
    try:
        ensure_entity_grouping_schema(conn)

        rooms = [
            {"id": int(r["id"]), "name": str(r["name"]).strip()}
            for r in conn.execute("SELECT id, name FROM rooms ORDER BY id").fetchall()
            if r["name"]
        ]
        rooms_by_id = {rm["id"]: rm["name"] for rm in rooms}

        seen_lower = set()
        groups: List[str] = []

        def add_grp(g: str) -> None:
            val = (g or "").strip()
            if val and val.lower() not in seen_lower:
                seen_lower.add(val.lower())
                groups.append(val)

        for sys_g in DEFAULT_SYSTEM_GROUPS:
            add_grp(sys_g)
        for rm in rooms:
            add_grp(rm["name"])
        for row in conn.execute(
            "SELECT DISTINCT group_name FROM monitored_entities WHERE group_name IS NOT NULL ORDER BY group_name"
        ).fetchall():
            add_grp(str(row["group_name"]))

        # Hőleadók törzsadatok beolvasása
        emitters_map: Dict[int, Dict[str, Any]] = {}
        try:
            for r in conn.execute("SELECT * FROM heat_emitters ORDER BY id").fetchall():
                rd = dict(r)
                emitters_map[int(rd["id"])] = rd
        except sqlite3.Error:
            pass

        # Hőtermelők törzsadatok beolvasása
        generators_map: Dict[int, Dict[str, Any]] = {}
        try:
            for r in conn.execute("SELECT * FROM heat_generators ORDER BY id").fetchall():
                rd = dict(r)
                generators_map[int(rd["id"])] = rd
        except sqlite3.Error:
            pass

        # Helyiségekhez rendelt hőleadók
        room_emitters: List[Dict[str, Any]] = []
        try:
            for r in conn.execute("SELECT * FROM room_emitters ORDER BY room_id, id").fetchall():
                rd = dict(r)
                rid = int(rd["room_id"])
                em_id = int(rd["emitter_id"])
                em_def = emitters_map.get(em_id, {})
                cat_lbl = _format_emitter_category(em_def)
                em_name = str(em_def.get("name") or f"Hőleadó #{em_id}")
                qty = int(float(rd.get("quantity") or 1))
                kw = em_def.get("power_kw") or 0
                room_emitters.append({
                    "target_type": "room_emitter",
                    "target_id": int(rd["id"]),
                    "emitter_id": em_id,
                    "room_id": rid,
                    "room_name": rooms_by_id.get(rid, ""),
                    "label": f"{cat_lbl}: {em_name} ({qty}×, {kw} kW)",
                })
        except sqlite3.Error:
            pass

        # Helyiségekhez rendelt helyi hőtermelők
        room_generators: List[Dict[str, Any]] = []
        try:
            for r in conn.execute("SELECT * FROM room_generators ORDER BY room_id, id").fetchall():
                rd = dict(r)
                rid = int(rd["room_id"])
                gen_id = int(rd["generator_id"])
                gen_def = generators_map.get(gen_id, {})
                cat_lbl = _format_generator_category(gen_def)
                gen_name = str(gen_def.get("name") or f"Hőtermelő #{gen_id}")
                qty = int(float(rd.get("quantity") or 1))
                kw = gen_def.get("power_kw") or 0
                room_generators.append({
                    "target_type": "room_generator",
                    "target_id": int(rd["id"]),
                    "generator_id": gen_id,
                    "room_id": rid,
                    "room_name": rooms_by_id.get(rid, ""),
                    "label": f"{cat_lbl}: {gen_name} ({qty}×, {kw} kW)",
                })
        except sqlite3.Error:
            pass

        # Helyiségek nyílászárói (ablakok és ajtók) a nyitásérzékelők párosításához
        room_openings: List[Dict[str, Any]] = []
        for tbl_name in ("room_openings", "openings", "windows"):
            try:
                t_exists = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
                    (tbl_name,),
                ).fetchone()
                if not t_exists:
                    continue
                for r in conn.execute(f"SELECT * FROM {tbl_name} ORDER BY room_id, id").fetchall():
                    rd = dict(r)
                    rid_raw = rd.get("room_id")
                    if rid_raw is None:
                        continue
                    rid = int(rid_raw)
                    op_name = str(rd.get("name") or rd.get("opening_type") or f"Nyílászáró #{rd['id']}")
                    op_type_low = str(rd.get("opening_type") or rd.get("type") or op_name).lower()
                    is_door = any(k in op_type_low for k in ("ajtó", "ajto", "door", "erkély", "terasz"))
                    icon = "🚪" if is_door else "🪟"
                    area = rd.get("area_m2") or (
                        round(float(rd.get("width_m") or 0) * float(rd.get("height_m") or 0), 2)
                        if (rd.get("width_m") and rd.get("height_m"))
                        else None
                    )
                    area_txt = f", {area} m²" if area else ""
                    room_openings.append({
                        "target_type": "room_opening",
                        "target_id": int(rd["id"]),
                        "room_id": rid,
                        "room_name": rooms_by_id.get(rid, ""),
                        "is_door": is_door,
                        "label": f"{icon} Nyílászáró: {op_name}{area_txt}",
                    })
                if room_openings:
                    break
            except sqlite3.Error:
                continue

        # Összes definiált hőleadó és hőtermelő
        central_generators: List[Dict[str, Any]] = []
        all_catalog_devices: List[Dict[str, Any]] = []

        for em_id, em_def in emitters_map.items():
            cat_lbl = _format_emitter_category(em_def)
            em_name = str(em_def.get("name") or f"Hőleadó #{em_id}")
            kw = em_def.get("power_kw") or 0
            all_catalog_devices.append({
                "target_type": "heat_emitter",
                "target_id": em_id,
                "label": f"{cat_lbl}: {em_name} ({kw} kW)",
            })

        for gen_id, gen_def in generators_map.items():
            cat_lbl = _format_generator_category(gen_def)
            gen_name = str(gen_def.get("name") or f"Hőtermelő #{gen_id}")
            kw = gen_def.get("power_kw") or 0
            item_obj = {
                "target_type": "heat_generator",
                "target_id": gen_id,
                "label": f"{cat_lbl}: {gen_name} ({kw} kW)",
            }
            all_catalog_devices.append(item_obj)
            if _is_central_generator(gen_def):
                central_generators.append(item_obj)

        # Gépészeti komponensek
        hvac_components: List[Dict[str, Any]] = []
        try:
            for r in conn.execute("SELECT * FROM hvac_components ORDER BY id").fetchall():
                rd = dict(r)
                cname = rd.get("name") or rd.get("type") or f"Komponens #{rd['id']}"
                vol = rd.get("volume_l")
                pw = rd.get("power_w")
                extra = f" ({vol} L)" if vol else (f" ({pw} W)" if pw else "")
                hvac_components.append({
                    "target_type": "hvac_component",
                    "target_id": int(rd["id"]),
                    "label": f"Gépészet: {cname}{extra}",
                })
        except sqlite3.Error:
            pass

        saved_entities = [
            dict(r) for r in conn.execute("SELECT * FROM monitored_entities ORDER BY id").fetchall()
        ]

        return {
            "groups": groups,
            "rooms": rooms,
            "room_emitters": room_emitters,
            "room_generators": room_generators,
            "room_openings": room_openings,
            "central_generators": central_generators,
            "all_catalog_devices": all_catalog_devices,
            "hvac_components": hvac_components,
            "saved_entities": saved_entities,
        }
    finally:
        conn.close()


@router.post("/save-grouping")
def save_entity_grouping(payload: EntityGroupingBulkPayload):
    conn = _get_db()
    try:
        ensure_entity_grouping_schema(conn)
        for item in payload.items:
            eid = (item.entity_id or "").strip()
            if not eid:
                continue

            if item.role == "ignore":
                conn.execute("DELETE FROM monitored_entities WHERE entity_id = ?", (eid,))
                continue

            norm_group = normalize_group_name(conn, item.group_name)
            t_type = (item.target_type or "").strip()
            t_id = item.target_id if t_type else None

            existing = conn.execute(
                "SELECT id FROM monitored_entities WHERE entity_id = ?", (eid,)
            ).fetchone()

            if existing:
                conn.execute(
                    """
                    UPDATE monitored_entities SET
                        friendly_name = COALESCE(NULLIF(?, ''), friendly_name),
                        role = ?,
                        group_name = ?,
                        unit = COALESCE(?, unit),
                        target_type = ?,
                        target_id = ?
                    WHERE entity_id = ?
                    """,
                    (
                        item.friendly_name or "",
                        item.role,
                        norm_group,
                        item.unit,
                        t_type,
                        t_id,
                        eid,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO monitored_entities (
                        entity_id, friendly_name, role, group_name, unit, target_type, target_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        eid,
                        item.friendly_name or eid,
                        item.role,
                        norm_group,
                        item.unit or "",
                        t_type,
                        t_id,
                    ),
                )
        conn.commit()
        return {"status": "ok"}
    finally:
        conn.close()