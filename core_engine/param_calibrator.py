import json
import math
import os
import re
import sqlite3
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB_PATH = os.path.join(BASE_DIR, "data", "energy_analytics.db")

# Garázsajtó altípusok: (megnevezés, U_mag [W/m²K], perem hőhíd Ψ [W/mK], U_min, U_max, középső illesztési hézag?)
GARAGE_DOOR_SPECS = {
    "solid_wood": (
        "Tömörfa garázsajtó",
        1.85, 0.22, 1.80, 2.50, False,
    ),
    "insulated_wood_40": (
        "Hőszigetelt fa garázsajtó (40–45 mm, PU/EPS)",
        1.05, 0.16, 1.10, 1.50, False,
    ),
    "insulated_double_wood": (
        "Hőszigetelt kétszárnyú fa garázsajtó",
        1.08, 0.16, 1.20, 1.60, True,
    ),
    "thick_wood_60": (
        "Vastagított fa garázsajtó (60+ mm)",
        0.76, 0.12, 0.80, 1.10, False,
    ),
}


def get_db(db_path: str = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def ensure_opening_schema(conn: sqlite3.Connection) -> None:
    """Biztonságosan bővíti a window_types és room_openings táblákat az új nyílászáró-oszlopokkal."""
    try:
        wt_exists = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='window_types'"
        ).fetchone()
        if wt_exists:
            wt_cols = {r[1] for r in conn.execute("PRAGMA table_info(window_types)").fetchall()}
            for cname, cdef in [
                ("glass_width_cm", "REAL DEFAULT 0"),
                ("glass_height_cm", "REAL DEFAULT 0"),
                ("glass_area_m2", "REAL DEFAULT 0"),
                ("garage_door_type", "TEXT DEFAULT ''"),
            ]:
                if cname not in wt_cols:
                    conn.execute(f"ALTER TABLE window_types ADD COLUMN {cname} {cdef}")

        ro_exists = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='room_openings'"
        ).fetchone()
        if ro_exists:
            ro_cols = {r[1] for r in conn.execute("PRAGMA table_info(room_openings)").fetchall()}
            for cname, cdef in [
                ("secondary_window_type_id", "INTEGER DEFAULT NULL"),
                ("air_gap_mode", "TEXT DEFAULT 'closed'"),
            ]:
                if cname not in ro_cols:
                    conn.execute(f"ALTER TABLE room_openings ADD COLUMN {cname} {cdef}")
        conn.commit()
    except sqlite3.Error:
        pass


def ensure_calibration_tables(conn: sqlite3.Connection) -> None:
    ensure_opening_schema(conn)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS hvac_math_params (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            buffer_pump_start_temp REAL DEFAULT 34.0,
            buffer_pump_hysteresis REAL DEFAULT 0.0,
            min_usable_return_temp REAL DEFAULT 29.0,
            buffer_max_temp REAL DEFAULT 80.0,
            buffer_standby_loss_wk REAL DEFAULT 1.8,
            heating_circuit_flow_lpm REAL DEFAULT 6.0,
            active_circuits_count INTEGER DEFAULT 1,
            primary_flow_lpm REAL DEFAULT 12.0,
            heat_exchanger_eff_pct REAL DEFAULT 92.0,
            specific_heat_kj_kgk REAL DEFAULT 4.186,
            boiler_nominal_kw REAL DEFAULT 12.0,
            boiler_efficiency_pct REAL DEFAULT 78.0,
            min_useful_dt_k REAL DEFAULT 3.0,
            pump_threshold_mode TEXT DEFAULT 'static',
            pump_threshold_entity_id TEXT DEFAULT '',
            return_threshold_mode TEXT DEFAULT 'static',
            return_threshold_entity_id TEXT DEFAULT '',
            boiler_threshold_mode TEXT DEFAULT 'static',
            boiler_threshold_entity_id TEXT DEFAULT ''
        )
    """)
    conn.execute("INSERT OR IGNORE INTO hvac_math_params (id) VALUES (1)")

    # Meglévő tábla biztonságos bővítése a hibrid termosztát-oszlopokkal
    cols = [r[1] for r in conn.execute("PRAGMA table_info(hvac_math_params)").fetchall()]
    extra_cols = [
        ("pump_threshold_mode", "TEXT DEFAULT 'static'"),
        ("pump_threshold_entity_id", "TEXT DEFAULT ''"),
        ("return_threshold_mode", "TEXT DEFAULT 'static'"),
        ("return_threshold_entity_id", "TEXT DEFAULT ''"),
        ("boiler_threshold_mode", "TEXT DEFAULT 'static'"),
        ("boiler_threshold_entity_id", "TEXT DEFAULT ''"),
    ]
    for cname, cdef in extra_cols:
        if cname not in cols:
            conn.execute(f"ALTER TABLE hvac_math_params ADD COLUMN {cname} {cdef}")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS calibrated_system_params (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            updated_at TEXT,
            buffer_volume_l REAL DEFAULT 0.0,
            buffer_standby_loss_wk REAL DEFAULT 0.0,
            buffer_loss_source TEXT DEFAULT 'theoretical',
            medium_type TEXT DEFAULT 'water',
            specific_heat_kj_kgk REAL DEFAULT 4.186,
            heat_exchanger_eff REAL DEFAULT 0.92,
            has_manifold_flow INTEGER DEFAULT 0,
            manifold_circuits_count INTEGER DEFAULT 1,
            manifold_total_flow_lpm REAL DEFAULT 6.0,
            u_wall_wm2k REAL DEFAULT 0.30,
            u_roof_wm2k REAL DEFAULT 0.15,
            b_roof_factor REAL DEFAULT 0.92,
            u_floor_wm2k REAL DEFAULT 1.35,
            b_floor_factor REAL DEFAULT 0.50,
            psi_plinth_wmk REAL DEFAULT 0.75,
            h_plinth_wk REAL DEFAULT 0.0,
            h_envelope_wk REAL DEFAULT 0.0,
            h_windows_wk REAL DEFAULT 0.0,
            h_ventilation_wk REAL DEFAULT 0.0,
            h_total_wk REAL DEFAULT 0.0,
            thermal_mass_kwh_k REAL DEFAULT 0.0,
            building_time_constant_h REAL DEFAULT 0.0,
            total_solar_aperture_m2 REAL DEFAULT 0.0
        )
    """)
    conn.execute("INSERT OR IGNORE INTO calibrated_system_params (id) VALUES (1)")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS calibrated_emitter_params (
            emitter_id INTEGER PRIMARY KEY,
            name TEXT,
            category TEXT,
            active_nominal_kw REAL DEFAULT 0.0,
            passive_nominal_kw REAL DEFAULT 0.0,
            passive_ratio REAL DEFAULT 1.0,
            delta_t_nominal_k REAL DEFAULT 50.0,
            exponent_active REAL DEFAULT 1.30,
            exponent_passive REAL DEFAULT 1.30
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS calibrated_room_params (
            room_id INTEGER PRIMARY KEY,
            room_name TEXT,
            area_m2 REAL DEFAULT 0.0,
            volume_m3 REAL DEFAULT 0.0,
            is_heated INTEGER DEFAULT 1,
            h_opaque_wk REAL DEFAULT 0.0,
            h_windows_wk REAL DEFAULT 0.0,
            h_vent_wk REAL DEFAULT 0.0,
            h_total_wk REAL DEFAULT 0.0,
            solar_aperture_m2 REAL DEFAULT 0.0,
            installed_active_kw REAL DEFAULT 0.0,
            installed_passive_kw REAL DEFAULT 0.0
        )
    """)
    conn.commit()


def _to_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip().replace(",", ".")
    if not s or s.lower() in ("unknown", "unavailable", "none", "nan"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def _normalize_frame_material(raw: Any) -> str:
    f = str(raw or "pvc").strip().lower().replace(" ", "")
    if f in ("pvc_alu", "pvc+alu", "pvc-alu", "pvcalu", "alu_pvc", "alu+pvc"):
        return "pvc_alu"
    if f in ("wood_alu", "wood+alu", "fa+alu", "fa_alu"):
        return "wood_alu"
    if f == "wood_old" or ("old" in f and ("wood" in f or "fa" in f)):
        return "wood_old"
    if "wood" in f or f == "fa" or "fa_" in f:
        return "wood"
    if "alu" in f:
        return "alu"
    if "pvc" in f or "műanyag" in f or "muanyag" in f:
        return "pvc"
    return f or "pvc"


def _normalize_garage_subtype(wt: Dict[str, Any]) -> str:
    raw = str(wt.get("garage_door_type") or "").strip().lower()
    if raw in GARAGE_DOOR_SPECS:
        return raw
    blob = f"{raw} {wt.get('frame_material') or ''} {wt.get('name') or ''}".lower()
    if any(k in blob for k in ("thick_wood_60", "60+", "60 mm", "60mm", "vastag")):
        return "thick_wood_60"
    if any(k in blob for k in ("insulated_double_wood", "kétszárny", "ketszarny", "double")):
        return "insulated_double_wood"
    if any(k in blob for k in ("insulated_wood_40", "hőszigetelt", "hoszigetelt", "40–45", "40-45", "pu", "polisztirol")):
        return "insulated_wood_40"
    return "solid_wood"


def compute_opening_thermal_specs(wt: Dict[str, Any]) -> Dict[str, Any]:
    """
    Méretfüggő épületfizikai U-érték és szoláris paraméter számítás (EN ISO 10077-1 közelítés).
    Támogatja:
      - window, door, garage_door kategóriák
      - keretanyagok: pvc, pvc_alu (pvc+alu), wood, wood_old, wood_alu, alu
      - üveg nélküli ajtók / garázsajtók (glazing_layers == 0 vagy gas_lowe == 'none')
      - egyedi üvegméret (glass_width_cm, glass_height_cm, glass_area_m2)
      - 4 garázsajtó altípus méretfüggő peremhatással
    """
    op_type = str(wt.get("opening_type") or "window").strip().lower()
    if op_type in ("garage", "garazsajto", "garázsajtó"):
        op_type = "garage_door"

    w_cm = _to_float(wt.get("width_cm")) or 0.0
    h_cm = _to_float(wt.get("height_cm")) or 0.0
    w_m = w_cm / 100.0 if w_cm > 0 else (_to_float(wt.get("width_m")) or 0.0)
    h_m = h_cm / 100.0 if h_cm > 0 else (_to_float(wt.get("height_m")) or 0.0)

    area_m2 = _to_float(wt.get("area_m2") or wt.get("surface_m2")) or 0.0
    if area_m2 <= 0.0 and w_m > 0.0 and h_m > 0.0:
        area_m2 = w_m * h_m
    if (w_m <= 0.0 or h_m <= 0.0) and area_m2 > 0.0:
        if op_type == "door":
            w_m = min(1.1, max(0.75, math.sqrt(area_m2 * 0.48)))
            h_m = area_m2 / w_m
        elif op_type == "garage_door":
            h_m = 2.1
            w_m = max(1.0, area_m2 / h_m)
        else:
            w_m = math.sqrt(area_m2)
            h_m = w_m

    explicit_u = None
    for k in ("u_value", "u_wm2k", "uw", "u_val", "u_window", "thermal_transmittance"):
        val = _to_float(wt.get(k))
        if val is not None and val > 0.1:
            explicit_u = val
            break

    raw_layers = _to_float(wt.get("glazing_layers"))
    gas_lowe = str(wt.get("gas_lowe") or "").strip().lower()
    if raw_layers is not None:
        layers = int(round(raw_layers))
    else:
        layers = 0 if op_type == "garage_door" else 2

    if gas_lowe in ("none", "nincs", "no_glass", "solid", "tomor", "tömör"):
        layers = 0

    has_glass = layers > 0
    has_lowe = "lowe" in gas_lowe
    has_argon = "argon" in gas_lowe or "krypton" in gas_lowe

    if layers >= 3:
        u_g = 0.65 if has_lowe else 1.60
        g_val = 0.52 if has_lowe else 0.68
        psi_g = 0.040 if has_lowe else 0.060
    elif layers == 2:
        if has_lowe:
            u_g = 1.10
            g_val = 0.62
            psi_g = 0.045
        elif has_argon:
            u_g = 1.40
            g_val = 0.72
            psi_g = 0.055
        else:
            u_g = 2.70
            g_val = 0.76
            psi_g = 0.065
    elif layers == 1:
        u_g = 5.70
        g_val = 0.85
        psi_g = 0.070
    else:
        u_g = 0.0
        g_val = 0.0
        psi_g = 0.0

    gw_cm = _to_float(wt.get("glass_width_cm")) or 0.0
    gh_cm = _to_float(wt.get("glass_height_cm")) or 0.0
    ga_explicit = _to_float(wt.get("glass_area_m2")) or 0.0

    glass_area_m2 = 0.0
    glass_perim_m = 0.0

    if has_glass and area_m2 > 0.0:
        if gw_cm > 0.0 and gh_cm > 0.0:
            gw_m = gw_cm / 100.0
            gh_m = gh_cm / 100.0
            glass_area_m2 = min(area_m2 * 0.92, gw_m * gh_m)
            glass_perim_m = 2.0 * (gw_m + gh_m)
        elif ga_explicit > 0.0:
            glass_area_m2 = min(area_m2 * 0.92, ga_explicit)
            glass_perim_m = 4.0 * math.sqrt(glass_area_m2)
        else:
            frame_norm = _normalize_frame_material(wt.get("frame_material"))
            if op_type == "window":
                bf = 0.12 if frame_norm in ("pvc_alu", "wood_old") else 0.115
                mullion = 0.11 if w_m >= 1.35 else 0.0
                gw_m = max(0.0, w_m - 2.0 * bf - mullion)
                gh_m = max(0.0, h_m - 2.0 * bf)
                glass_area_m2 = min(area_m2 * 0.85, gw_m * gh_m)
                if mullion > 0.0 and gw_m > 0.0 and gh_m > 0.0:
                    glass_perim_m = 2.0 * (gw_m + 2.0 * gh_m)
                elif gw_m > 0.0 and gh_m > 0.0:
                    glass_perim_m = 2.0 * (gw_m + gh_m)
            elif op_type == "door":
                gw_m = max(0.0, w_m - 0.30)
                gh_m = max(0.0, h_m - 0.65)
                glass_area_m2 = min(area_m2 * 0.65, gw_m * gh_m)
                if gw_m > 0.0 and gh_m > 0.0:
                    glass_perim_m = 2.0 * (gw_m + gh_m)
            else:
                glass_area_m2 = area_m2 * 0.12
                glass_perim_m = 4.0 * math.sqrt(glass_area_m2)

    opaque_area_m2 = max(0.0, area_m2 - glass_area_m2)
    glass_fraction = (glass_area_m2 / area_m2) if area_m2 > 0.0 else 0.0

    garage_subtype = ""
    if op_type == "garage_door":
        garage_subtype = _normalize_garage_subtype(wt)
        _, u_core, psi_edge, u_min, u_max, has_center = GARAGE_DOOR_SPECS[garage_subtype]
        perim_m = 2.0 * (w_m + h_m) if (w_m > 0.0 and h_m > 0.0) else (4.0 * math.sqrt(max(area_m2, 1.0)))
        edge_len = perim_m + (h_m if has_center else 0.0)
        u_opaque_raw = u_core + (psi_edge * edge_len / max(area_m2, 1.0))
        u_opaque = min(u_max, max(u_min, u_opaque_raw))
    else:
        frame_norm = _normalize_frame_material(wt.get("frame_material"))
        if frame_norm == "pvc_alu":
            u_frame = 1.25
            u_door_panel = 1.15
        elif frame_norm == "pvc":
            u_frame = 1.30
            u_door_panel = 1.25
        elif frame_norm == "wood_old":
            u_frame = 2.20
            u_door_panel = 2.40
        elif frame_norm == "wood_alu":
            u_frame = 1.35
            u_door_panel = 1.25
        elif frame_norm == "wood":
            u_frame = 1.45
            u_door_panel = 1.55
        elif frame_norm == "alu":
            u_frame = 2.10
            u_door_panel = 1.75
        else:
            u_frame = 1.50
            u_door_panel = 1.50

        if op_type == "door":
            bf_door = 0.115
            inner_w = max(0.0, w_m - 2.0 * bf_door)
            inner_h = max(0.0, h_m - 2.0 * bf_door)
            inner_area = min(area_m2, inner_w * inner_h)
            frame_only_area = max(0.0, area_m2 - inner_area)
            panel_only_area = max(0.0, opaque_area_m2 - frame_only_area)
            if opaque_area_m2 > 0.01:
                u_opaque = ((frame_only_area * u_frame) + (panel_only_area * u_door_panel)) / opaque_area_m2
            else:
                u_opaque = u_frame
        else:
            u_opaque = u_frame

    if explicit_u is not None:
        u_w = explicit_u
    elif area_m2 > 0.01:
        u_w = ((glass_area_m2 * u_g) + (opaque_area_m2 * u_opaque) + (glass_perim_m * psi_g)) / area_m2
    else:
        if op_type == "garage_door" or not has_glass:
            u_w = u_opaque
        else:
            ff = 0.45 if op_type == "door" else 0.28
            u_w = ((1.0 - ff) * u_g) + (ff * u_opaque) + (0.08 if has_lowe else 0.12)

    return {
        "opening_type": op_type,
        "garage_door_type": garage_subtype,
        "area_m2": round(area_m2, 3),
        "glass_area_m2": round(glass_area_m2, 3),
        "opaque_area_m2": round(opaque_area_m2, 3),
        "glass_fraction": round(glass_fraction, 3),
        "has_glass": has_glass and (glass_area_m2 > 0.005 or area_m2 <= 0.01),
        "u_w": round(u_w, 2),
        "g_val": round(g_val, 3) if has_glass else 0.0,
    }


def compute_effective_opening_specs(
    primary_wt: Dict[str, Any],
    secondary_wt: Optional[Dict[str, Any]] = None,
    air_gap_mode: str = "closed",
) -> Dict[str, Any]:
    """
    Szimpla vagy dupla (külső + belső sík, légréssel sorba kötött) nyílászáró effektív hőátbocsátása.
    Dupla nyílászárónál a nyílás felülete csak egyszer számít, az U-érték soros hőellenállásból adódik:
      R_eff = 1/U_külső + 1/U_belső - (R_si + R_se) + R_légrés
    """
    p = compute_opening_thermal_specs(primary_wt)
    if not secondary_wt:
        p["is_double"] = False
        return p

    s = compute_opening_thermal_specs(secondary_wt)
    eff_area = p["area_m2"] if p["area_m2"] > 0.0 else s["area_m2"]
    u1 = max(0.15, float(p["u_w"]))
    u2 = max(0.15, float(s["u_w"]))

    mode = str(air_gap_mode or "closed").strip().lower()
    r_gap = 0.09 if mode in ("slightly_ventilated", "ventilated", "leaky") else 0.18
    r_eff = (1.0 / u1) + (1.0 / u2) - 0.17 + r_gap
    u_eff = 1.0 / max(0.25, r_eff)

    if p["has_glass"] and s["has_glass"]:
        eff_glass_frac = min(p["glass_fraction"], s["glass_fraction"])
        eff_glass_area = eff_area * eff_glass_frac
        eff_g = round(p["g_val"] * s["g_val"] * 0.88, 3)
        eff_has_glass = True
    else:
        eff_glass_frac = 0.0
        eff_glass_area = 0.0
        eff_g = 0.0
        eff_has_glass = False

    return {
        "opening_type": p["opening_type"],
        "garage_door_type": p.get("garage_door_type") or s.get("garage_door_type") or "",
        "area_m2": round(eff_area, 3),
        "glass_area_m2": round(eff_glass_area, 3),
        "opaque_area_m2": round(max(0.0, eff_area - eff_glass_area), 3),
        "glass_fraction": round(eff_glass_frac, 3),
        "has_glass": eff_has_glass,
        "u_w": round(u_eff, 2),
        "g_val": eff_g,
        "is_double": True,
        "primary_u_w": p["u_w"],
        "secondary_u_w": s["u_w"],
        "air_gap_mode": mode,
    }


def _read_rows(conn: sqlite3.Connection, table: str) -> List[Dict[str, Any]]:
    try:
        return [dict(r) for r in conn.execute(f"SELECT * FROM {table}").fetchall()]
    except sqlite3.Error:
        return []


def _parse_iso_ts(ts_str: str) -> Optional[float]:
    if not ts_str:
        return None
    try:
        return datetime.fromisoformat(ts_str.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _fetch_single_ha_state(ha_url: str, ha_token: str, entity_id: str) -> Optional[Dict[str, Any]]:
    if not ha_url or not ha_token or not entity_id:
        return None
    url = f"{ha_url.rstrip('/')}/api/states/{urllib.parse.quote(entity_id.strip())}"
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {ha_token.strip()}",
            "Content-Type": "application/json",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def resolve_operational_thresholds(
    conn: sqlite3.Connection,
    live_states_map: Optional[Dict[str, Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Feloldja a puffer-, visszatérő- és kazánküszöböket statikus vagy élő HA termosztát alapján."""
    ensure_calibration_tables(conn)
    row = dict(conn.execute("SELECT * FROM hvac_math_params WHERE id = 1").fetchone())

    cfg = conn.execute("SELECT ha_url, ha_token FROM ha_config WHERE id = 1").fetchone()
    ha_url = cfg["ha_url"] if cfg else ""
    ha_token = cfg["ha_token"] if cfg else ""

    def get_entity_state(eid: str) -> Optional[Dict[str, Any]]:
        clean = (eid or "").strip()
        if not clean:
            return None
        if live_states_map and clean in live_states_map:
            return live_states_map[clean]
        return _fetch_single_ha_state(ha_url, ha_token, clean)

    def resolve_single(mode_key: str, eid_key: str, fallback_key: str, default_val: float) -> Dict[str, Any]:
        mode = str(row.get(mode_key) or "static").strip().lower()
        eid = str(row.get(eid_key) or "").strip()
        fallback = _to_float(row.get(fallback_key))
        if fallback is None:
            fallback = default_val

        if mode == "thermostat" and eid:
            st_obj = get_entity_state(eid)
            if st_obj:
                attrs = st_obj.get("attributes") or {}
                raw_state = str(st_obj.get("state") or "").lower()
                hvac_act = str(attrs.get("hvac_action") or "").lower()
                target_temp = _to_float(attrs.get("temperature")) or _to_float(st_obj.get("state"))
                current_temp = _to_float(attrs.get("current_temperature"))
                is_active = (hvac_act == "heating") or (raw_state in ("heat", "heating", "on", "true", "1"))
                effective_val = target_temp if target_temp is not None else fallback
                return {
                    "mode": "thermostat",
                    "entity_id": eid,
                    "friendly_name": attrs.get("friendly_name") or eid,
                    "effective_value": round(effective_val, 2),
                    "current_temp": round(current_temp, 2) if current_temp is not None else None,
                    "state": raw_state,
                    "hvac_action": hvac_act or raw_state,
                    "is_active": is_active,
                    "online": raw_state not in ("unavailable", "unknown", ""),
                }

        return {
            "mode": "static",
            "entity_id": eid,
            "friendly_name": "",
            "effective_value": round(fallback, 2),
            "current_temp": None,
            "state": "static",
            "hvac_action": "static",
            "is_active": None,
            "online": True,
        }

    pump_res = resolve_single("pump_threshold_mode", "pump_threshold_entity_id", "buffer_pump_start_temp", 34.0)
    ret_res = resolve_single("return_threshold_mode", "return_threshold_entity_id", "min_usable_return_temp", 29.0)
    boiler_res = resolve_single("boiler_threshold_mode", "boiler_threshold_entity_id", "min_useful_dt_k", 3.0)

    return {
        "raw_params": row,
        "pump_start": pump_res,
        "min_usable_return": ret_res,
        "boiler_charge": boiler_res,
    }


def _fetch_ha_history(ha_url: str, ha_token: str, entity_ids: List[str], hours: int = 24) -> Dict[str, List[Dict[str, Any]]]:
    if not ha_url or not ha_token or not entity_ids:
        return {}
    start_dt = datetime.now(timezone.utc) - timedelta(hours=hours)
    start_iso = urllib.parse.quote(start_dt.isoformat())
    filter_ids = urllib.parse.quote(",".join(entity_ids))
    url = f"{ha_url.rstrip('/')}/api/history/period/{start_iso}?filter_entity_id={filter_ids}&minimal_response&no_attributes"

    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Bearer {ha_token.strip()}",
            "Content-Type": "application/json",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=4) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
            out: Dict[str, List[Dict[str, Any]]] = {}
            for series in raw:
                if series and isinstance(series, list):
                    eid = series[0].get("entity_id")
                    if eid:
                        out[eid] = series
            return out
    except Exception:
        return {}


def compute_indexed_emitter_kw(
    nominal_kw: float,
    supply_temp: float,
    return_temp: float,
    room_temp: float,
    delta_t_nominal: float,
    exponent: float,
) -> float:
    """Pillanatnyi hőleadás (kW) számítása előremenő/visszatérő/szoba ΔT alapján."""
    if nominal_kw <= 0.0 or delta_t_nominal <= 0.0:
        return 0.0
    mean_water_temp = 0.5 * (supply_temp + return_temp)
    dt_actual = mean_water_temp - room_temp
    if dt_actual <= 0.5:
        return 0.0
    return nominal_kw * ((dt_actual / delta_t_nominal) ** exponent)


def _extract_manifold_flows(manifold_comp: Dict[str, Any]) -> Dict[str, Any]:
    """Kinyeri az osztó-gyűjtő körönkénti és összesített térfogatáramát JSON vagy szöveges mezőkből."""
    loops: List[float] = []

    for key, val in manifold_comp.items():
        if key in ("id", "volume_l", "power_w", "power_kw"):
            continue
        if isinstance(val, str) and (val.strip().startswith("[") or val.strip().startswith("{")):
            try:
                parsed = json.loads(val)
                if isinstance(parsed, list) and len(parsed) > 0:
                    extracted = []
                    for elem in parsed:
                        if isinstance(elem, (int, float)) and elem > 0:
                            extracted.append(float(elem))
                        elif isinstance(elem, dict):
                            for fk in ("flow", "flow_lpm", "flow_rate", "lpm", "value", "val"):
                                fv = _to_float(elem.get(fk))
                                if fv and fv > 0:
                                    extracted.append(fv)
                                    break
                    if extracted:
                        loops = extracted
                        break
                elif isinstance(parsed, dict):
                    sub = parsed.get("loops") or parsed.get("circuits") or parsed.get("flows")
                    if isinstance(sub, list) and sub:
                        extracted = [_to_float(x) for x in sub if (_to_float(x) or 0) > 0]
                        if extracted:
                            loops = [float(x) for x in extracted if x is not None]
                            break
            except Exception:
                pass

    blob_low = " ".join(str(v) for v in manifold_comp.values() if v is not None).lower()

    if not loops:
        per_loop = re.findall(r"(?:^|[\s,;])\d+\s*:\s*(\d+(?:[.,]\d+)?)\s*(?:l/perc|lpm)", blob_low)
        if per_loop:
            loops = [float(x.replace(",", ".")) for x in per_loop if float(x.replace(",", ".")) > 0]

    if loops:
        return {
            "has_manifold_flow": True,
            "circuits_count": len(loops),
            "total_flow_lpm": round(sum(loops), 2),
            "loops": [round(x, 2) for x in loops],
        }

    m_tot = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:l/perc|lpm)", blob_low)
    m_cnt = re.search(r"(\d+)\s*kör", blob_low)
    if m_tot:
        tot = float(m_tot.group(1).replace(",", "."))
        cnt = max(1, int(m_cnt.group(1))) if m_cnt else 1
        per_c = round(tot / cnt, 2)
        return {
            "has_manifold_flow": True,
            "circuits_count": cnt,
            "total_flow_lpm": round(tot, 2),
            "loops": [per_c] * cnt,
        }

    return {
        "has_manifold_flow": False,
        "circuits_count": 1,
        "total_flow_lpm": 6.0,
        "loops": [],
    }


def _calibrate_buffer_and_hydraulics(conn: sqlite3.Connection, include_ha_history: bool = False) -> Dict[str, Any]:
    components = _read_rows(conn, "hvac_components")
    buffer_comp = None
    manifold_comp = None

    for comp in components:
        blob = " ".join(str(v) for v in comp.values() if v is not None).lower()
        if not buffer_comp and ("puffer" in blob or "buffer" in blob):
            buffer_comp = comp
        if not manifold_comp and ("osztó" in blob or "oszto" in blob or "manifold" in blob):
            manifold_comp = comp

    vol_l = 0.0
    ins_mm = 100.0
    ins_type = ""
    has_internal_hx = False
    medium_type = "water"
    cp_kj_kgk = 4.186

    if buffer_comp:
        blob = " ".join(str(v) for v in buffer_comp.values() if v is not None).lower()
        vol_l = (
            _to_float(buffer_comp.get("volume_l"))
            or _to_float(buffer_comp.get("volume"))
            or _to_float(buffer_comp.get("capacity"))
            or 0.0
        )
        if vol_l <= 0:
            m_vol = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:l|liter)\b", blob)
            if m_vol:
                vol_l = float(m_vol.group(1).replace(",", "."))

        ins_mm = (
            _to_float(buffer_comp.get("insulation_thickness_mm"))
            or _to_float(buffer_comp.get("insulation_mm"))
            or 0.0
        )
        if ins_mm <= 0:
            m_cm = re.search(r"(\d+(?:[.,]\d+)?)\s*cm", blob)
            m_mm = re.search(r"(\d+(?:[.,]\d+)?)\s*mm", blob)
            if m_cm:
                ins_mm = float(m_cm.group(1).replace(",", ".")) * 10.0
            elif m_mm:
                ins_mm = float(m_mm.group(1).replace(",", "."))
            else:
                ins_mm = 50.0

        ins_type = blob
        has_internal_hx = ("hőcserélő" in blob) or ("csőkígyó" in blob) or ("coil" in blob)

        if "40%" in blob and ("glikol" in blob or "glycol" in blob or "fagyálló" in blob):
            medium_type = "glycol_40"
            cp_kj_kgk = 3.680
        elif "30%" in blob and ("glikol" in blob or "glycol" in blob or "fagyálló" in blob):
            medium_type = "glycol_30"
            cp_kj_kgk = 3.820
        elif "glikol" in blob or "glycol" in blob or "fagyálló" in blob:
            medium_type = "glycol_20"
            cp_kj_kgk = 3.950

    hx_eff = 0.92 if has_internal_hx else 0.99

    if any(k in ins_type for k in ("pur", "pir", "poliuretán", "polyurethane")):
        lam = 0.026
    elif any(k in ins_type for k in ("polifoam", "alukasírozott", "pe", "xps", "eps")):
        lam = 0.035
    elif any(k in ins_type for k in ("gyapot", "wool", "vlies")):
        lam = 0.039
    else:
        lam = 0.036

    if vol_l > 0:
        vol_m3 = max(0.05, vol_l / 1000.0)
        surface_m2 = 5.65 * (vol_m3 ** (2.0 / 3.0))
        thickness_m = max(0.005, ins_mm / 1000.0)
        rad_factor = 0.92 if "alukasírozott" in ins_type else 1.0
        theo_loss_wk = round((lam / thickness_m) * surface_m2 * rad_factor * 1.18, 2)
    else:
        theo_loss_wk = 0.0

    final_loss_wk = theo_loss_wk
    loss_source = "theoretical"
    emp_info = None

    if vol_l > 0 and include_ha_history:
        emp_res = _estimate_empirical_buffer_loss(conn, vol_l, cp_kj_kgk)
        emp_info = emp_res
        if emp_res.get("found") and emp_res.get("loss_wk"):
            final_loss_wk = emp_res["loss_wk"]
            loss_source = f"empirical_ha ({emp_res['sample_count']} ablak)"
    elif vol_l > 0:
        prev_sys = conn.execute("SELECT buffer_standby_loss_wk, buffer_loss_source FROM calibrated_system_params WHERE id = 1").fetchone()
        if prev_sys and str(prev_sys["buffer_loss_source"] or "").startswith("empirical_ha") and (prev_sys["buffer_standby_loss_wk"] or 0) > 0:
            final_loss_wk = float(prev_sys["buffer_standby_loss_wk"])
            loss_source = str(prev_sys["buffer_loss_source"])

    manifold_info = (
        _extract_manifold_flows(manifold_comp)
        if manifold_comp
        else {"has_manifold_flow": False, "circuits_count": 1, "total_flow_lpm": 6.0, "loops": []}
    )

    return {
        "buffer_volume_l": vol_l,
        "buffer_standby_loss_wk": final_loss_wk,
        "theoretical_loss_wk": theo_loss_wk,
        "empirical_info": emp_info,
        "buffer_loss_source": loss_source,
        "medium_type": medium_type,
        "specific_heat_kj_kgk": cp_kj_kgk,
        "heat_exchanger_eff": hx_eff,
        "has_manifold_flow": 1 if manifold_info["has_manifold_flow"] else 0,
        "manifold_circuits_count": manifold_info["circuits_count"],
        "manifold_total_flow_lpm": manifold_info["total_flow_lpm"],
        "manifold_loops": manifold_info["loops"],
    }


def _estimate_empirical_buffer_loss(conn: sqlite3.Connection, volume_l: float, cp_kj_kgk: float) -> Dict[str, Any]:
    cfg = conn.execute("SELECT ha_url, ha_token FROM ha_config WHERE id = 1").fetchone()
    if not cfg or not cfg["ha_url"] or not cfg["ha_token"]:
        return {"found": False, "note": "Nincs HA kapcsolat."}

    monitored = _read_rows(conn, "monitored_entities")
    buf_eid = next((r["entity_id"] for r in monitored if r["role"] == "buffer_temp"), None)
    pump_eids = [r["entity_id"] for r in monitored if r["role"] == "pump_state"]
    boiler_room_eid = next(
        (r["entity_id"] for r in monitored if r["role"] == "room_temp" and "kazán" in (r.get("group_name") or "").lower()),
        None,
    )

    if not buf_eid:
        return {"found": False, "note": "Nincs buffer_temp entitás kijelölve."}

    query_ids = [buf_eid] + pump_eids + ([boiler_room_eid] if boiler_room_eid else [])
    hist = _fetch_ha_history(cfg["ha_url"], cfg["ha_token"], query_ids, hours=24)
    buf_series = hist.get(buf_eid, [])
    if len(buf_series) < 4:
        return {"found": False, "note": "Kevés historikus adatpont."}

    temp_points = []
    for pt in buf_series:
        ts = _parse_iso_ts(pt.get("last_changed") or pt.get("last_updated"))
        val = _to_float(pt.get("state"))
        if ts is not None and val is not None:
            temp_points.append((ts, val))
    temp_points.sort(key=lambda x: x[0])

    pump_events = []
    for peid in pump_eids:
        for pt in hist.get(peid, []):
            ts = _parse_iso_ts(pt.get("last_changed") or pt.get("last_updated"))
            st = str(pt.get("state") or "").lower()
            if ts is not None and st not in ("unknown", "unavailable"):
                is_on = st in ("on", "true", "1", "heating", "active") or ((_to_float(st) or 0.0) > 0)
                pump_events.append((ts, is_on))
    pump_events.sort(key=lambda x: x[0])

    def was_pump_on(t0: float, t1: float) -> bool:
        if not pump_events:
            return False
        state_at_t0 = False
        for ts, is_on in pump_events:
            if ts <= t0:
                state_at_t0 = is_on
            elif ts < t1:
                if is_on:
                    return True
            else:
                break
        return state_at_t0

    amb_temp = 18.0
    if boiler_room_eid and hist.get(boiler_room_eid):
        amb_vals = [_to_float(p.get("state")) for p in hist[boiler_room_eid]]
        amb_vals = [v for v in amb_vals if v is not None]
        if amb_vals:
            amb_temp = sum(amb_vals) / len(amb_vals)

    samples_wk = []
    step_sec = 1500
    window_sec = 3600

    i = 0
    while i < len(temp_points) - 1:
        t0, v0 = temp_points[i]
        j = i + 1
        while j < len(temp_points) and (temp_points[j][0] - t0) < window_sec:
            j += 1
        if j >= len(temp_points):
            break

        t1, v1 = temp_points[j]
        dt_hours = (t1 - t0) / 3600.0
        drop_k = v0 - v1

        if (
            0.9 <= dt_hours <= 3.0
            and v0 >= 38.0
            and 0.05 <= drop_k <= 2.2
            and not was_pump_on(t0, t1)
        ):
            avg_buf = (v0 + v1) / 2.0
            dt_amb = avg_buf - amb_temp
            if dt_amb > 10.0:
                loss_watts = (volume_l * (cp_kj_kgk / 3.6) * drop_k) / dt_hours
                ua_wk = loss_watts / dt_amb
                if 0.3 <= ua_wk <= 9.0:
                    samples_wk.append(ua_wk)

        while i < len(temp_points) and (temp_points[i][0] - t0) < step_sec:
            i += 1

    if not samples_wk:
        return {"found": False, "note": "Nem volt 60 perces szivattyú-mentes lehűlési szakasz."}

    return {
        "found": True,
        "loss_wk": round(sum(samples_wk) / len(samples_wk), 2),
        "sample_count": len(samples_wk),
        "ambient_temp": round(amb_temp, 1),
    }


def _calibrate_emitters(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    emitters = _read_rows(conn, "heat_emitters")
    calibrated: List[Dict[str, Any]] = []

    for em in emitters:
        em_id = em.get("id")
        if em_id is None:
            continue
        name = str(em.get("name") or f"Hőleadó #{em_id}")
        blob = " ".join(str(v) for v in em.values() if v is not None).lower()

        nom_kw = (
            _to_float(em.get("power_kw"))
            or _to_float(em.get("nominal_power_kw"))
            or _to_float(em.get("rated_power_kw"))
            or 0.0
        )
        if nom_kw <= 0.0:
            pw = _to_float(em.get("power_w")) or _to_float(em.get("nominal_power_w"))
            if pw:
                nom_kw = pw / 1000.0

        if "fancoil" in blob or "fan-coil" in blob or "fan coil" in blob:
            category = "fancoil"
            if "parapet" in blob or "álló" in blob:
                passive_ratio = 0.135
            elif "mennyezet" in blob or "kazettás" in blob:
                passive_ratio = 0.095
            else:
                passive_ratio = 0.115

            passive_kw = round(nom_kw * passive_ratio, 3)
            dt_nom = 30.0
            exp_active = 1.05
            exp_passive = 1.28
        elif any(
            k in blob
            for k in ("padlófűt", "padlofut", "falfűt", "falfut", "mennyezetfűt", "mennyezetfut", "felületfűt", "surface", "underfloor")
        ):
            category = "surface"
            passive_ratio = 1.0
            passive_kw = nom_kw
            dt_nom = 15.0
            exp_active = 1.10
            exp_passive = 1.10
        else:
            category = "radiator"
            passive_ratio = 1.0
            passive_kw = nom_kw
            dt_nom = 50.0
            exp_active = 1.30
            exp_passive = 1.30

        calibrated.append({
            "emitter_id": int(em_id),
            "name": name,
            "category": category,
            "active_nominal_kw": round(nom_kw, 3),
            "passive_nominal_kw": passive_kw,
            "passive_ratio": passive_ratio,
            "delta_t_nominal_k": dt_nom,
            "exponent_active": exp_active,
            "exponent_passive": exp_passive,
        })

    return calibrated


def _calibrate_windows(conn: sqlite3.Connection) -> Dict[str, Any]:
    w_types = {int(w["id"]): w for w in _read_rows(conn, "window_types") if w.get("id") is not None}
    openings = _read_rows(conn, "room_openings")
    unheated_room_ids = {
        int(r["id"])
        for r in _read_rows(conn, "rooms")
        if r.get("id") is not None and r.get("is_heated", 1) in (0, False, "0")
    }

    orientation_weights = {
        "d": 1.00, "dél": 1.00, "s": 1.00,
        "dk": 0.85, "dny": 0.85, "se": 0.85, "sw": 0.85,
        "k": 0.62, "ny": 0.62, "kelet": 0.62, "nyugat": 0.62, "e": 0.62, "w": 0.62,
        "ék": 0.35, "ény": 0.35, "ne": 0.35, "nw": 0.35,
        "é": 0.25, "észak": 0.25, "n": 0.25,
    }

    by_room: Dict[int, Dict[str, float]] = {}
    openings_calibrated: List[Dict[str, Any]] = []
    total_h_win = 0.0
    total_sol_ap = 0.0
    total_win_area = 0.0

    for op in openings:
        wt_id_raw = op.get("window_type_id")
        if wt_id_raw is None:
            continue
        wt_id = int(wt_id_raw)
        wt = w_types.get(wt_id)
        if not wt:
            continue

        sec_id_raw = op.get("secondary_window_type_id")
        sec_wt = w_types.get(int(sec_id_raw)) if (sec_id_raw is not None and str(sec_id_raw).strip() != "") else None
        air_gap_mode = str(op.get("air_gap_mode") or "closed").strip().lower()

        # Ha a room_openings megadta az opening_type-ot és a katalógusban üres, fallback
        primary_eff = dict(wt)
        if not primary_eff.get("opening_type") and op.get("opening_type"):
            primary_eff["opening_type"] = op.get("opening_type")

        specs = compute_effective_opening_specs(primary_eff, secondary_wt=sec_wt, air_gap_mode=air_gap_mode)
        qty = _to_float(op.get("quantity")) or 1.0
        single_area = float(specs["area_m2"] or 0.0)
        area = single_area * qty
        if area <= 0.0:
            continue

        u_w = float(specs["u_w"])
        g_val = float(specs["g_val"])
        glass_area_total = float(specs["glass_area_m2"]) * qty

        note_tokens = re.split(r"[\s,;/\-]+", str(op.get("note") or "").strip().lower())
        orient_w = 0.62
        for tok in note_tokens:
            if tok in orientation_weights:
                orient_w = orientation_weights[tok]
                break

        h_item = area * u_w
        sol_item = (glass_area_total * g_val * orient_w) if specs["has_glass"] else 0.0

        rid = op.get("room_id")
        is_room_heated = (rid is None) or (int(rid) not in unheated_room_ids)

        if is_room_heated:
            total_h_win += h_item
            total_sol_ap += sol_item
            total_win_area += area

        if rid is not None:
            rid_int = int(rid)
            entry = by_room.setdefault(
                rid_int,
                {"h_windows_wk": 0.0, "solar_aperture_m2": 0.0, "area_m2": 0.0},
            )
            if is_room_heated:
                entry["h_windows_wk"] += h_item
                entry["solar_aperture_m2"] += sol_item
                entry["area_m2"] += area

        display_name = str(wt.get("name") or "Nyílászáró")
        if sec_wt:
            display_name = f"{display_name} + {sec_wt.get('name') or 'Belső nyílászáró'} (dupla)"

        openings_calibrated.append({
            "opening_id": op.get("id"),
            "room_id": rid,
            "window_type_id": wt_id,
            "secondary_window_type_id": int(sec_id_raw) if sec_wt else None,
            "is_double": bool(sec_wt),
            "air_gap_mode": air_gap_mode if sec_wt else None,
            "opening_type": specs["opening_type"],
            "name": display_name,
            "quantity": qty,
            "area_m2": round(area, 2),
            "glass_area_m2": round(glass_area_total, 2),
            "u_w_wm2k": round(u_w, 2),
            "h_wk": round(h_item if is_room_heated else 0.0, 2),
            "solar_aperture_m2": round(sol_item if is_room_heated else 0.0, 2),
        })

    return {
        "total_h_windows_wk": round(total_h_win, 2),
        "total_solar_aperture_m2": round(total_sol_ap, 2),
        "total_window_area_m2": round(total_win_area, 2),
        "by_room": by_room,
        "openings": openings_calibrated,
    }


def _calibrate_envelope_and_rooms(
    conn: sqlite3.Connection,
    win_data: Dict[str, Any],
    emitters_cal: List[Dict[str, Any]],
) -> Dict[str, Any]:
    b = (_read_rows(conn, "building_settings") or [{}])[0]
    rooms = _read_rows(conn, "rooms")
    room_emitters = _read_rows(conn, "room_emitters")
    em_map = {e["emitter_id"]: e for e in emitters_cal}

    wall_type = str(
        b.get("wall_material") or b.get("wall_type") or b.get("main_wall_type") or ""
    ).strip().lower()
    wall_cm = _to_float(b.get("wall_thickness_cm") or b.get("wall_thickness")) or 38.0

    raw_wall_ins = (
        b.get("facade_insulation_cm")
        if b.get("facade_insulation_cm") is not None
        else (b.get("wall_insulation_cm") if b.get("wall_insulation_cm") is not None else b.get("insulation_thickness_cm"))
    )
    wall_ins_cm = _to_float(raw_wall_ins) or 0.0
    wall_ins_type = str(
        b.get("facade_insulation_type") or b.get("wall_insulation_type") or ""
    ).strip().lower()
    if wall_ins_type in ("none", "nincs"):
        wall_ins_cm = 0.0

    if any(k in wall_type for k in ("ytong", "pórusbeton", "aerated")):
        lam_wall = 0.13
        cap_wall_kj_m2k = 145.0
    elif any(k in wall_type for k in ("tömör", "b30", "solid", "brick_old", "old")):
        lam_wall = 0.62
        cap_wall_kj_m2k = 360.0
    elif any(k in wall_type for k in ("vályog", "adobe")):
        lam_wall = 0.70
        cap_wall_kj_m2k = 340.0
    elif any(k in wall_type for k in ("könnyű", "wood", "timber")) or wall_type == "fa":
        lam_wall = 0.045
        cap_wall_kj_m2k = 65.0
    elif any(k in wall_type for k in ("beton", "concrete", "panel")):
        lam_wall = 1.15
        cap_wall_kj_m2k = 350.0
    else:
        lam_wall = 0.24
        cap_wall_kj_m2k = 275.0

    if any(k in wall_ins_type for k in ("grafit", "graphite", "pir", "pur")):
        lam_wall_ins = 0.032
    elif "xps" in wall_ins_type:
        lam_wall_ins = 0.034
    elif any(k in wall_ins_type for k in ("gyapot", "wool", "mineral")):
        lam_wall_ins = 0.036
    else:
        lam_wall_ins = 0.038

    r_wall = 0.13 + ((wall_cm / 100.0) / lam_wall) + ((wall_ins_cm / 100.0) / lam_wall_ins) + 0.04
    u_wall = _to_float(b.get("wall_u_value")) or round(1.0 / r_wall, 3)

    slab_type = str(b.get("slab_type") or "").strip().lower()
    if any(k in slab_type for k in ("beton", "concrete", "monolit")):
        r_slab_base = 0.18
    elif any(k in slab_type for k in ("gerenda", "ceramic", "béléstest", "tégla")):
        r_slab_base = 0.28
    else:
        r_slab_base = 0.35

    raw_roof_ins = (
        b.get("slab_insulation_cm")
        if b.get("slab_insulation_cm") is not None
        else (b.get("roof_insulation_cm") if b.get("roof_insulation_cm") is not None else b.get("ceiling_insulation_cm"))
    )
    roof_ins_cm = _to_float(raw_roof_ins)
    if roof_ins_cm is None:
        roof_ins_cm = 0.0
    roof_ins_type = str(
        b.get("slab_insulation_type") or b.get("roof_insulation_type") or ""
    ).strip().lower()
    if roof_ins_type in ("none", "nincs"):
        roof_ins_cm = 0.0

    if any(k in roof_ins_type for k in ("pur", "pir", "grafit", "graphite")):
        lam_roof_ins = 0.032
    elif "xps" in roof_ins_type:
        lam_roof_ins = 0.034
    elif any(k in roof_ins_type for k in ("kőzet", "rock", "mineral")):
        lam_roof_ins = 0.037
    elif "eps" in roof_ins_type or "cellul" in roof_ins_type:
        lam_roof_ins = 0.038
    else:
        lam_roof_ins = 0.039

    r_roof = 0.10 + r_slab_base + ((roof_ins_cm / 100.0) / lam_roof_ins) + 0.10
    u_roof = _to_float(b.get("roof_u_value")) or round(1.0 / r_roof, 3)
    b_roof = 0.92

    floor_ins_cm = _to_float(b.get("floor_insulation_cm")) or 0.0
    plinth_ins_cm = _to_float(b.get("plinth_insulation_cm")) or 0.0

    r_floor = 0.17 + 0.45 + ((floor_ins_cm / 100.0) / 0.035) + 0.12
    u_floor = _to_float(b.get("floor_u_value")) or round(1.0 / r_floor, 3)
    b_floor = 0.50

    if plinth_ins_cm <= 0:
        psi_plinth = 0.75
    else:
        psi_plinth = round(max(0.10, 0.75 / (1.0 + 0.35 * plinth_ins_cm)), 3)

    heated_rooms = [r for r in rooms if r.get("is_heated", 1) not in (0, False, "0")]
    total_area = sum(_to_float(r.get("area_m2") or r.get("area")) or 0.0 for r in heated_rooms)
    if total_area <= 0:
        total_area = _to_float(b.get("heated_area_m2") or b.get("area_m2")) or 120.0

    perimeter_m = 4.0 * math.sqrt(total_area)
    h_plinth_total = perimeter_m * psi_plinth
    ach = _to_float(b.get("air_change_rate")) or 0.35

    room_results: List[Dict[str, Any]] = []
    sum_h_env = 0.0
    sum_h_vent = 0.0
    sum_vol = 0.0

    for r in rooms:
        rid = int(r["id"])
        r_name = str(r.get("name") or f"Helyiség #{rid}")
        area = _to_float(r.get("area_m2") or r.get("area")) or 0.0
        height = _to_float(r.get("ceiling_height_m") or r.get("ceiling_height")) or _to_float(b.get("ceiling_height_m")) or 2.8
        vol = area * height
        is_heated = 1 if r.get("is_heated", 1) not in (0, False, "0") else 0

        share = (area / total_area) if (is_heated and total_area > 0) else 0.0
        r_win = win_data["by_room"].get(
            rid,
            {"h_windows_wk": 0.0, "solar_aperture_m2": 0.0, "area_m2": 0.0},
        )
        ext_wall_area = max(0.0, (perimeter_m * share) * height - r_win["area_m2"])

        if is_heated:
            h_opaque = (
                (ext_wall_area * u_wall)
                + (area * u_roof * b_roof)
                + (area * u_floor * b_floor)
                + (h_plinth_total * share)
            )
            h_win_room = r_win["h_windows_wk"]
            h_vent = 0.34 * ach * vol
        else:
            h_opaque = 0.0
            h_win_room = 0.0
            h_vent = 0.0

        h_room_tot = h_opaque + h_win_room + h_vent
        sum_h_env += h_opaque
        sum_h_vent += h_vent
        if is_heated:
            sum_vol += vol

        inst_act_kw = 0.0
        inst_pas_kw = 0.0
        for re_link in room_emitters:
            if int(re_link.get("room_id") or -1) == rid:
                em_id = int(re_link.get("emitter_id") or re_link.get("emitter_type_id") or -1)
                qty = _to_float(re_link.get("quantity") or re_link.get("count")) or 1.0
                em_info = em_map.get(em_id)
                if em_info:
                    inst_act_kw += em_info["active_nominal_kw"] * qty
                    inst_pas_kw += em_info["passive_nominal_kw"] * qty

        room_results.append({
            "room_id": rid,
            "room_name": r_name,
            "area_m2": round(area, 2),
            "volume_m3": round(vol, 2),
            "is_heated": is_heated,
            "h_opaque_wk": round(h_opaque, 2),
            "h_windows_wk": round(h_win_room, 2),
            "h_vent_wk": round(h_vent, 2),
            "h_total_wk": round(h_room_tot, 2),
            "solar_aperture_m2": round(r_win["solar_aperture_m2"] if is_heated else 0.0, 2),
            "installed_active_kw": round(inst_act_kw, 3),
            "installed_passive_kw": round(inst_pas_kw, 3),
        })

    h_total_wk = sum_h_env + win_data["total_h_windows_wk"] + sum_h_vent

    ext_wall_total = max(
        0.0,
        perimeter_m * (sum_vol / total_area if total_area > 0 else 2.8) - win_data.get("total_window_area_m2", 0.0),
    )
    total_cap_kj_k = (ext_wall_total * cap_wall_kj_m2k) + (total_area * 180.0) + (sum_vol * 1.2)
    thermal_mass_kwh_k = total_cap_kj_k / 3600.0
    tau_hours = (thermal_mass_kwh_k * 1000.0 / h_total_wk) if h_total_wk > 1.0 else 0.0

    return {
        "u_wall_wm2k": u_wall,
        "u_roof_wm2k": u_roof,
        "b_roof_factor": b_roof,
        "u_floor_wm2k": u_floor,
        "b_floor_factor": b_floor,
        "psi_plinth_wmk": psi_plinth,
        "h_plinth_wk": round(h_plinth_total, 2),
        "h_envelope_wk": round(sum_h_env, 2),
        "h_windows_wk": win_data["total_h_windows_wk"],
        "h_ventilation_wk": round(sum_h_vent, 2),
        "h_total_wk": round(h_total_wk, 2),
        "thermal_mass_kwh_k": round(thermal_mass_kwh_k, 2),
        "building_time_constant_h": round(tau_hours, 1),
        "total_solar_aperture_m2": win_data["total_solar_aperture_m2"],
        "rooms": room_results,
    }


def run_full_calibration(db_path: str = DB_PATH, include_ha_history: bool = False) -> Dict[str, Any]:
    """Lefuttatja a termikus/hidraulikai parametrizálást és elmenti az SQLite táblákba."""
    conn = get_db(db_path)
    try:
        ensure_calibration_tables(conn)

        hyd = _calibrate_buffer_and_hydraulics(conn, include_ha_history=include_ha_history)
        emitters_cal = _calibrate_emitters(conn)
        win_data = _calibrate_windows(conn)
        env_data = _calibrate_envelope_and_rooms(conn, win_data, emitters_cal)

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        conn.execute(
            """
            UPDATE calibrated_system_params SET
                updated_at = ?,
                buffer_volume_l = ?,
                buffer_standby_loss_wk = ?,
                buffer_loss_source = ?,
                medium_type = ?,
                specific_heat_kj_kgk = ?,
                heat_exchanger_eff = ?,
                has_manifold_flow = ?,
                manifold_circuits_count = ?,
                manifold_total_flow_lpm = ?,
                u_wall_wm2k = ?,
                u_roof_wm2k = ?,
                b_roof_factor = ?,
                u_floor_wm2k = ?,
                b_floor_factor = ?,
                psi_plinth_wmk = ?,
                h_plinth_wk = ?,
                h_envelope_wk = ?,
                h_windows_wk = ?,
                h_ventilation_wk = ?,
                h_total_wk = ?,
                thermal_mass_kwh_k = ?,
                building_time_constant_h = ?,
                total_solar_aperture_m2 = ?
            WHERE id = 1
            """,
            (
                now_str,
                hyd["buffer_volume_l"],
                hyd["buffer_standby_loss_wk"],
                hyd["buffer_loss_source"],
                hyd["medium_type"],
                hyd["specific_heat_kj_kgk"],
                hyd["heat_exchanger_eff"],
                hyd["has_manifold_flow"],
                hyd["manifold_circuits_count"],
                hyd["manifold_total_flow_lpm"],
                env_data["u_wall_wm2k"],
                env_data["u_roof_wm2k"],
                env_data["b_roof_factor"],
                env_data["u_floor_wm2k"],
                env_data["b_floor_factor"],
                env_data["psi_plinth_wmk"],
                env_data["h_plinth_wk"],
                env_data["h_envelope_wk"],
                env_data["h_windows_wk"],
                env_data["h_ventilation_wk"],
                env_data["h_total_wk"],
                env_data["thermal_mass_kwh_k"],
                env_data["building_time_constant_h"],
                env_data["total_solar_aperture_m2"],
            ),
        )

        if hyd["has_manifold_flow"]:
            per_loop_flow = round(hyd["manifold_total_flow_lpm"] / max(1, hyd["manifold_circuits_count"]), 2)
            conn.execute(
                """
                UPDATE hvac_math_params SET
                    buffer_standby_loss_wk = ?,
                    specific_heat_kj_kgk = ?,
                    heat_exchanger_eff_pct = ?,
                    heating_circuit_flow_lpm = ?,
                    active_circuits_count = ?
                WHERE id = 1
                """,
                (
                    hyd["buffer_standby_loss_wk"],
                    hyd["specific_heat_kj_kgk"],
                    round(hyd["heat_exchanger_eff"] * 100.0, 1),
                    per_loop_flow,
                    hyd["manifold_circuits_count"],
                ),
            )
        else:
            conn.execute(
                """
                UPDATE hvac_math_params SET
                    buffer_standby_loss_wk = ?,
                    specific_heat_kj_kgk = ?,
                    heat_exchanger_eff_pct = ?
                WHERE id = 1
                """,
                (
                    hyd["buffer_standby_loss_wk"],
                    hyd["specific_heat_kj_kgk"],
                    round(hyd["heat_exchanger_eff"] * 100.0, 1),
                ),
            )

        conn.execute("DELETE FROM calibrated_emitter_params")
        for em in emitters_cal:
            conn.execute(
                """
                INSERT INTO calibrated_emitter_params (
                    emitter_id, name, category, active_nominal_kw, passive_nominal_kw,
                    passive_ratio, delta_t_nominal_k, exponent_active, exponent_passive
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    em["emitter_id"],
                    em["name"],
                    em["category"],
                    em["active_nominal_kw"],
                    em["passive_nominal_kw"],
                    em["passive_ratio"],
                    em["delta_t_nominal_k"],
                    em["exponent_active"],
                    em["exponent_passive"],
                ),
            )

        conn.execute("DELETE FROM calibrated_room_params")
        for rm in env_data["rooms"]:
            conn.execute(
                """
                INSERT INTO calibrated_room_params (
                    room_id, room_name, area_m2, volume_m3, is_heated,
                    h_opaque_wk, h_windows_wk, h_vent_wk, h_total_wk,
                    solar_aperture_m2, installed_active_kw, installed_passive_kw
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rm["room_id"],
                    rm["room_name"],
                    rm["area_m2"],
                    rm["volume_m3"],
                    rm["is_heated"],
                    rm["h_opaque_wk"],
                    rm["h_windows_wk"],
                    rm["h_vent_wk"],
                    rm["h_total_wk"],
                    rm["solar_aperture_m2"],
                    rm["installed_active_kw"],
                    rm["installed_passive_kw"],
                ),
            )

        conn.commit()
        return {
            "status": "ok",
            "updated_at": now_str,
            "hydraulics": hyd,
            "envelope": {k: v for k, v in env_data.items() if k != "rooms"},
            "emitters": emitters_cal,
            "rooms": env_data["rooms"],
            "openings": win_data["openings"],
        }
    finally:
        conn.close()
