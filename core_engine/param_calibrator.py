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


def get_db(db_path: str = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def ensure_calibration_tables(conn: sqlite3.Connection) -> None:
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
    w_types = {w["id"]: w for w in _read_rows(conn, "window_types") if "id" in w}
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
        wt_id = op.get("window_type_id")
        wt = w_types.get(wt_id)
        if not wt:
            continue

        qty = _to_float(op.get("quantity")) or 1.0

        single_area = _to_float(wt.get("area_m2")) or 0.0
        if single_area <= 0.0:
            w_cm = _to_float(wt.get("width_cm")) or 0.0
            h_cm = _to_float(wt.get("height_cm")) or 0.0
            single_area = (w_cm / 100.0) * (h_cm / 100.0)

        area = single_area * qty
        if area <= 0.0:
            continue

        layers = int(_to_float(wt.get("glazing_layers")) or 2)
        gas_lowe = str(wt.get("gas_lowe") or "").strip().lower()
        has_lowe = "lowe" in gas_lowe
        has_argon = "argon" in gas_lowe or "krypton" in gas_lowe

        if layers >= 3:
            u_g = 0.65 if has_lowe else 1.60
            g_val = 0.52 if has_lowe else 0.68
        elif layers == 2:
            if has_lowe:
                u_g = 1.10
                g_val = 0.62
            elif has_argon:
                u_g = 1.40
                g_val = 0.72
            else:
                u_g = 2.70
                g_val = 0.76
        else:
            u_g = 5.70
            g_val = 0.85

        frame = str(wt.get("frame_material") or "pvc").strip().lower()
        # A window_types tábla típusát részesítjük előnyben, mert a room_openings alapértelmezettje gyakran 'window'
        op_type = str(wt.get("opening_type") or op.get("opening_type") or "window").strip().lower()
        frame_fraction = 0.45 if op_type == "door" else 0.28

        if frame == "pvc":
            u_f = 1.30
        elif frame == "wood_old":
            u_f = 2.20
        elif "wood" in frame or "fa" in frame:
            u_f = 1.45
        elif "alu" in frame:
            u_f = 2.10
        else:
            u_f = 1.50

        spacer_correction = 0.08 if has_lowe else 0.12
        u_w = ((1.0 - frame_fraction) * u_g) + (frame_fraction * u_f) + spacer_correction

        note_tokens = re.split(r"[\s,;/\-]+", str(op.get("note") or "").strip().lower())
        orient_w = 0.62
        for tok in note_tokens:
            if tok in orientation_weights:
                orient_w = orientation_weights[tok]
                break

        h_item = area * u_w
        sol_item = area * (1.0 - frame_fraction) * g_val * orient_w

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

        openings_calibrated.append({
            "opening_id": op.get("id"),
            "room_id": rid,
            "window_type_id": wt_id,
            "name": wt.get("name"),
            "quantity": qty,
            "area_m2": round(area, 2),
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

    # Folytonos lábazati vonalmenti hőhíd tényező [W/(m·K)]: minden cm szigetelés láthatóan javítja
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
        # A nyílászárók felületét levonjuk a nettó külső falfelületből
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