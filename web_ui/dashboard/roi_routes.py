import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional
from fastapi import APIRouter
from pydantic import BaseModel

from core_engine.param_calibrator import get_db
from web_ui.dashboard.common import safe_float

router = APIRouter()

DEFAULT_ROI_SETTINGS: Dict[str, Any] = {
    "mix_mode": "auto",                    # "auto" (telemetria) vagy "manual"
    "wood_share_pct": 75.0,
    "direct_elec_share_pct": 5.0,          # direkt (SCOP=1) elektromos fűtőeszközök aránya [%]
    "pv_billing_mode": "gross",            # "gross" (bruttó) vagy "net" (szaldó)
    "pv_winter_heating_share_pct": 18.0,   # éves PV termelés hány %-a hasznosul télen fűtésre
    "wood_price_ft_per_q": 5500.0,         # Ft / mázsa (100 kg légszáraz keményfa)
    "wood_lhv_kwh_per_kg": 4.0,            # fűtőérték [kWh/kg]
    "boiler_eff_pct": 75.0,                # kazán + puffer + elosztás szezonális hatásfoka [%]
    "elec_price_ft_per_kwh": 70.1,         # villamos energia ára [Ft/kWh]
    "ac_seasonal_cop": 3.2,                # klíma / hőszivattyú téli szezonális SCOP
    "pv_feedin_ft_per_kwh": 5.0,           # bruttó visszatáplálási ár [Ft/kWh]
    "wood_primary_factor": 0.60,           # biomassza primer energia tényező
    "elec_primary_factor": 2.50,           # villamos energia primer energia tényező
}

DEFAULT_INVESTMENT_CATALOG: List[Dict[str, str]] = [
    {"rec_key": "facade", "category": "Épületburok • Homlokzat", "label": "Külső falazat hőszigetelése"},
    {"rec_key": "roof", "category": "Épületburok • Zárófödém", "label": "Zárófödém szigetelésének kiegészítése"},
    {"rec_key": "floor_plinth", "category": "Épületburok • Padló & Lábazat", "label": "Padló- és lábazati hőszigetelés"},
    {"rec_key": "windows", "category": "Nyílászárók • Helyiség diagnosztika", "label": "Gyengébb nyílászárók javítása / cseréje"},
    {"rec_key": "windows_share", "category": "Nyílászárók • Összfelület", "label": "Nyílászárók átfogó korszerűsítése"},
    {"rec_key": "ventilation", "category": "Szellőztetés & Légzárás", "label": "Hővisszanyerős szellőztetés / légzárás"},
    {"rec_key": "buffer_insulation", "category": "Gépészet • Puffertartály", "label": "Puffertartály és csőcsonkok utószigetelése"},
    {"rec_key": "pump_tuning", "category": "Gépészet • Puffer Vezérlés", "label": "Pufferszivattyú vezérlés / termosztát hangolás"},
    {"rec_key": "manifold_balance", "category": "Gépészet • Hidraulika", "label": "Osztó-gyűjtő hidraulikai beszabályozás"},
    {"rec_key": "pv_ac_synergy", "category": "PV + Klíma Szinergia", "label": "PV-alapú klíma előfűtési automatizálás"},
]


class RoiSettingsPayload(BaseModel):
    mix_mode: str = "auto"
    wood_share_pct: float = 75.0
    direct_elec_share_pct: float = 5.0
    pv_billing_mode: str = "gross"
    pv_winter_heating_share_pct: float = 18.0
    wood_price_ft_per_q: float = 5500.0
    wood_lhv_kwh_per_kg: float = 4.0
    boiler_eff_pct: float = 75.0
    elec_price_ft_per_kwh: float = 70.1
    ac_seasonal_cop: float = 3.2
    pv_feedin_ft_per_kwh: float = 5.0
    wood_primary_factor: float = 0.60
    elec_primary_factor: float = 2.50


class RoiInvestmentItem(BaseModel):
    rec_key: str
    label: str = ""
    material_cost_ft: float = 0.0
    labor_cost_ft: float = 0.0
    subsidy_ft: float = 0.0
    note: str = ""


class RoiInvestmentBulkPayload(BaseModel):
    items: List[RoiInvestmentItem]


def ensure_roi_tables(conn: sqlite3.Connection) -> None:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS roi_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            mix_mode TEXT DEFAULT 'auto',
            wood_share_pct REAL DEFAULT 75.0,
            direct_elec_share_pct REAL DEFAULT 5.0,
            pv_billing_mode TEXT DEFAULT 'gross',
            pv_winter_heating_share_pct REAL DEFAULT 18.0,
            wood_price_ft_per_q REAL DEFAULT 5500.0,
            wood_lhv_kwh_per_kg REAL DEFAULT 4.0,
            boiler_eff_pct REAL DEFAULT 75.0,
            elec_price_ft_per_kwh REAL DEFAULT 70.1,
            ac_seasonal_cop REAL DEFAULT 3.2,
            pv_feedin_ft_per_kwh REAL DEFAULT 5.0,
            wood_primary_factor REAL DEFAULT 0.60,
            elec_primary_factor REAL DEFAULT 2.50,
            updated_at TEXT DEFAULT ''
        )
    """)
    conn.execute("INSERT OR IGNORE INTO roi_settings (id) VALUES (1)")

    cols = [r[1] for r in conn.execute("PRAGMA table_info(roi_settings)").fetchall()]
    if "mix_mode" not in cols:
        conn.execute("ALTER TABLE roi_settings ADD COLUMN mix_mode TEXT DEFAULT 'auto'")
    if "direct_elec_share_pct" not in cols:
        conn.execute("ALTER TABLE roi_settings ADD COLUMN direct_elec_share_pct REAL DEFAULT 5.0")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS roi_investments (
            rec_key TEXT PRIMARY KEY,
            label TEXT DEFAULT '',
            material_cost_ft REAL DEFAULT 0.0,
            labor_cost_ft REAL DEFAULT 0.0,
            subsidy_ft REAL DEFAULT 0.0,
            note TEXT DEFAULT '',
            updated_at TEXT DEFAULT ''
        )
    """)
    conn.commit()


def load_roi_settings(conn: sqlite3.Connection) -> Dict[str, Any]:
    ensure_roi_tables(conn)
    row = conn.execute("SELECT * FROM roi_settings WHERE id = 1").fetchone()
    out = dict(DEFAULT_ROI_SETTINGS)
    if row:
        rd = dict(row)
        for k, default_v in DEFAULT_ROI_SETTINGS.items():
            if k == "pv_billing_mode":
                mode = str(rd.get(k) or default_v).strip().lower()
                out[k] = mode if mode in ("gross", "net") else "gross"
            elif k == "mix_mode":
                mm = str(rd.get(k) or default_v).strip().lower()
                out[k] = mm if mm in ("auto", "manual") else "auto"
            else:
                val = safe_float(rd.get(k))
                out[k] = val if val is not None else default_v
        out["updated_at"] = rd.get("updated_at") or ""
    else:
        out["updated_at"] = ""
    return out


def load_roi_investments(conn: sqlite3.Connection) -> Dict[str, Dict[str, Any]]:
    ensure_roi_tables(conn)
    rows = conn.execute("SELECT * FROM roi_investments").fetchall()
    result: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        rd = dict(r)
        key = str(rd.get("rec_key") or "").strip()
        if not key:
            continue
        result[key] = {
            "rec_key": key,
            "label": str(rd.get("label") or ""),
            "material_cost_ft": max(0.0, safe_float(rd.get("material_cost_ft")) or 0.0),
            "labor_cost_ft": max(0.0, safe_float(rd.get("labor_cost_ft")) or 0.0),
            "subsidy_ft": max(0.0, safe_float(rd.get("subsidy_ft")) or 0.0),
            "note": str(rd.get("note") or ""),
            "updated_at": str(rd.get("updated_at") or ""),
        }
    return result


def compute_telemetry_heating_mix(
    conn: sqlite3.Connection,
    ac_seasonal_cop: float = 3.2,
    min_hours: float = 24.0,
    min_heat_kwh: float = 20.0,
) -> Dict[str, Any]:
    """
    Kiszámítja a valós 3-ágú fűtési arányt a telemetriából:
    Fa/puffer (vízkör) + Klíma (SCOP) + Direkt elektromos fűtőeszközök (SCOP=1).
    Régi (migráció előtti, NULL) soroknál visszalép a ventilátor-szűrt hvac_power_w becslésre.
    """
    cop = min(6.0, max(1.5, safe_float(ac_seasonal_cop) or 3.2))
    wood_heat_kwh = 0.0
    ac_elec_kwh = 0.0
    direct_elec_kwh = 0.0
    fan_filtered_kwh = 0.0
    hours_sampled = 0.0
    samples_count = 0
    split_samples_count = 0
    source = "none"

    try:
        cols = {r[1] for r in conn.execute("PRAGMA table_info(telemetry_snapshots)").fetchall()}
        has_split_cols = "ac_power_w" in cols and "direct_elec_power_w" in cols
        if has_split_cols:
            snaps = conn.execute("""
                SELECT ts_epoch, circuit_thermal_kw, hvac_power_w, ac_power_w, direct_elec_power_w
                FROM telemetry_snapshots
                WHERE ts_epoch IS NOT NULL
                ORDER BY ts_epoch ASC
            """).fetchall()
        else:
            snaps = conn.execute("""
                SELECT ts_epoch, circuit_thermal_kw, hvac_power_w
                FROM telemetry_snapshots
                WHERE ts_epoch IS NOT NULL
                ORDER BY ts_epoch ASC
            """).fetchall()

        samples_count = len(snaps)
        if samples_count >= 2:
            source = "telemetry_snapshots"
            min_ep = float(snaps[0]["ts_epoch"])
            max_ep = float(snaps[-1]["ts_epoch"])
            span_h = max(0.0, (max_ep - min_ep) / 3600.0)
            hours_sampled = round(max(span_h, samples_count / 60.0), 1)

            for i in range(1, samples_count):
                s0 = dict(snaps[i - 1])
                s1 = dict(snaps[i])
                dt_h = (float(s1["ts_epoch"]) - float(s0["ts_epoch"])) / 3600.0
                if dt_h <= 0.0 or dt_h > 0.5:
                    continue

                c0 = max(0.0, safe_float(s0.get("circuit_thermal_kw")) or 0.0)
                c1 = max(0.0, safe_float(s1.get("circuit_thermal_kw")) or 0.0)
                water_kw = 0.5 * (c0 + c1)
                wood_heat_kwh += water_kw * dt_h

                if has_split_cols and (s0.get("ac_power_w") is not None or s1.get("ac_power_w") is not None):
                    split_samples_count += 1
                    ac_w = 0.5 * (max(0.0, safe_float(s0.get("ac_power_w")) or 0.0) + max(0.0, safe_float(s1.get("ac_power_w")) or 0.0))
                    dir_w = 0.5 * (max(0.0, safe_float(s0.get("direct_elec_power_w")) or 0.0) + max(0.0, safe_float(s1.get("direct_elec_power_w")) or 0.0))
                    ac_elec_kwh += (ac_w / 1000.0) * dt_h
                    direct_elec_kwh += (dir_w / 1000.0) * dt_h
                else:
                    h0 = max(0.0, safe_float(s0.get("hvac_power_w")) or 0.0)
                    h1 = max(0.0, safe_float(s1.get("hvac_power_w")) or 0.0)
                    hv_w = 0.5 * (h0 + h1)
                    if hv_w < 25.0:
                        continue
                    if water_kw > 0.2 and hv_w < 120.0:
                        fan_filtered_kwh += (hv_w / 1000.0) * dt_h
                        continue
                    ac_elec_kwh += (hv_w / 1000.0) * dt_h
    except sqlite3.Error:
        pass

    ac_heat_kwh = ac_elec_kwh * cop
    direct_heat_kwh = direct_elec_kwh * 1.0
    total_heat_kwh = wood_heat_kwh + ac_heat_kwh + direct_heat_kwh

    measured_wood_pct: Optional[float] = None
    measured_ac_pct: Optional[float] = None
    measured_direct_pct: Optional[float] = None
    if total_heat_kwh > 0.5:
        measured_wood_pct = round((wood_heat_kwh / total_heat_kwh) * 100.0, 1)
        measured_ac_pct = round((ac_heat_kwh / total_heat_kwh) * 100.0, 1)
        measured_direct_pct = round(max(0.0, 100.0 - measured_wood_pct - measured_ac_pct), 1)

    is_valid = (hours_sampled >= min_hours) and (total_heat_kwh >= min_heat_kwh) and (measured_wood_pct is not None)

    return {
        "source": source,
        "samples_count": samples_count,
        "split_samples_count": split_samples_count,
        "hours_sampled": hours_sampled,
        "min_hours": min_hours,
        "min_heat_kwh": min_heat_kwh,
        "wood_heat_kwh": round(wood_heat_kwh, 2),
        "ac_elec_kwh": round(ac_elec_kwh, 2),
        "ac_heat_kwh": round(ac_heat_kwh, 2),
        "direct_elec_kwh": round(direct_elec_kwh, 2),
        "direct_heat_kwh": round(direct_heat_kwh, 2),
        "fan_filtered_kwh": round(fan_filtered_kwh, 2),
        "total_heat_kwh": round(total_heat_kwh, 2),
        "measured_wood_share_pct": measured_wood_pct,
        "measured_ac_share_pct": measured_ac_pct,
        "measured_direct_share_pct": measured_direct_pct,
        "is_valid": is_valid,
    }


def compute_heating_economics(
    roi_cfg: Dict[str, Any],
    has_wood: bool,
    has_ac: bool,
    has_direct_elec: bool,
    pv_kwp: float,
    net_annual_heat_kwh: float,
    telemetry_mix: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Valós 3-ágú fűtési mixre (Fa + Klíma + Direkt SCOP=1), téli PV-re és energiaárakra alapozott bontás."""
    mix_mode = str(roi_cfg.get("mix_mode") or "auto").strip().lower()
    if mix_mode not in ("auto", "manual"):
        mix_mode = "auto"

    wood_share_cfg = min(100.0, max(0.0, safe_float(roi_cfg.get("wood_share_pct")) or 75.0))
    direct_share_cfg = min(100.0, max(0.0, safe_float(roi_cfg.get("direct_elec_share_pct")) or 5.0))
    pv_mode = str(roi_cfg.get("pv_billing_mode") or "gross").strip().lower()
    if pv_mode not in ("gross", "net"):
        pv_mode = "gross"

    pv_winter_pct = min(60.0, max(0.0, safe_float(roi_cfg.get("pv_winter_heating_share_pct")) or 18.0))
    wood_price_q = max(0.0, safe_float(roi_cfg.get("wood_price_ft_per_q")) or 5500.0)
    wood_lhv = max(1.5, safe_float(roi_cfg.get("wood_lhv_kwh_per_kg")) or 4.0)
    boiler_eff = min(98.0, max(35.0, safe_float(roi_cfg.get("boiler_eff_pct")) or 75.0)) / 100.0
    elec_price = max(0.0, safe_float(roi_cfg.get("elec_price_ft_per_kwh")) or 70.1)
    ac_cop = min(6.0, max(1.5, safe_float(roi_cfg.get("ac_seasonal_cop")) or 3.2))
    pv_feedin = max(0.0, safe_float(roi_cfg.get("pv_feedin_ft_per_kwh")) or 5.0)
    wood_pf = max(0.1, safe_float(roi_cfg.get("wood_primary_factor")) or 0.60)
    elec_pf = max(0.5, safe_float(roi_cfg.get("elec_primary_factor")) or 2.50)

    # Ha a telemetria mért vízköri fűtést, akkor biztosan van központi/fa fűtés akkor is, ha a név eltér
    if telemetry_mix and (telemetry_mix.get("wood_heat_kwh") or 0) > 1.0:
        has_wood = True
    if telemetry_mix and (telemetry_mix.get("direct_elec_kwh") or 0) > 0.1:
        has_direct_elec = True

    mix_source = "manual"
    wood_share = 0.0
    ac_share = 0.0
    direct_share = 0.0

    if (
        mix_mode == "auto"
        and telemetry_mix
        and telemetry_mix.get("is_valid")
        and telemetry_mix.get("measured_wood_share_pct") is not None
    ):
        wood_share = float(telemetry_mix["measured_wood_share_pct"]) / 100.0
        ac_share = float(telemetry_mix.get("measured_ac_share_pct") or 0.0) / 100.0
        direct_share = float(telemetry_mix.get("measured_direct_share_pct") or 0.0) / 100.0
        tot_s = wood_share + ac_share + direct_share
        if tot_s > 0:
            wood_share, ac_share, direct_share = wood_share / tot_s, ac_share / tot_s, direct_share / tot_s
        mix_source = "telemetry_auto"
    else:
        mix_source = "manual_fallback" if mix_mode == "auto" else "manual"
        w_raw = wood_share_cfg if has_wood else 0.0
        d_raw = direct_share_cfg if has_direct_elec else 0.0
        if w_raw + d_raw > 100.0:
            d_raw = max(0.0, 100.0 - w_raw)
        a_raw = max(0.0, 100.0 - w_raw - d_raw) if has_ac else 0.0
        tot_raw = w_raw + a_raw + d_raw
        if tot_raw > 0:
            wood_share = w_raw / tot_raw
            ac_share = a_raw / tot_raw
            direct_share = d_raw / tot_raw

    parts_lbl = []
    if wood_share > 0.005:
        parts_lbl.append(f"{int(round(wood_share * 100))}% fa/puffer")
    if ac_share > 0.005:
        parts_lbl.append(f"{int(round(ac_share * 100))}% klíma")
    if direct_share > 0.005:
        parts_lbl.append(f"{int(round(direct_share * 100))}% direkt vill.")
    mix_prefix = "Auto: " if mix_source == "telemetry_auto" else ""
    mix_label = (mix_prefix + " + ".join(parts_lbl)) if parts_lbl else "Központi hőtermelő rendszer"

    useful_kwh_per_q = 100.0 * wood_lhv * boiler_eff
    wood_ft_per_kwh = round(wood_price_q / useful_kwh_per_q, 2) if useful_kwh_per_q > 0 else 0.0
    ac_grid_ft_per_kwh = round(elec_price / ac_cop, 2)
    direct_grid_ft_per_kwh = round(elec_price, 2)

    est_annual_pv_kwh = max(0.0, pv_kwp * 1180.0)
    wood_heat_kwh = net_annual_heat_kwh * wood_share
    ac_heat_kwh = net_annual_heat_kwh * ac_share
    direct_heat_kwh = net_annual_heat_kwh * direct_share
    other_heat_kwh = max(0.0, net_annual_heat_kwh - wood_heat_kwh - ac_heat_kwh - direct_heat_kwh)

    wood_input_kwh = (wood_heat_kwh / boiler_eff) if wood_heat_kwh > 0 else 0.0
    wood_quintals_y = wood_input_kwh / (100.0 * wood_lhv) if wood_input_kwh > 0 else 0.0

    ac_elec_kwh = (ac_heat_kwh / ac_cop) if ac_heat_kwh > 0 else 0.0
    direct_elec_kwh = direct_heat_kwh  # SCOP = 1.0
    total_heating_elec_kwh = ac_elec_kwh + direct_elec_kwh

    if pv_mode == "net":
        pv_avail_for_heating = est_annual_pv_kwh * 0.60
    else:
        pv_avail_for_heating = est_annual_pv_kwh * (pv_winter_pct / 100.0)

    # A téli PV először a nappali klímát, majd a maradék (max 50% egyidejűséggel) a direkt elektromos fűtést fedi
    pv_used_ac_kwh = 0.0
    pv_used_direct_kwh = 0.0
    if pv_kwp > 0.1 and total_heating_elec_kwh > 0:
        if pv_mode == "net":
            pv_used_ac_kwh = min(ac_elec_kwh, pv_avail_for_heating)
            pv_rem = max(0.0, pv_avail_for_heating - pv_used_ac_kwh)
            pv_used_direct_kwh = min(direct_elec_kwh, pv_rem)
        else:
            pv_used_ac_kwh = min(ac_elec_kwh * 0.75, pv_avail_for_heating)
            pv_rem = max(0.0, pv_avail_for_heating - pv_used_ac_kwh)
            pv_used_direct_kwh = min(direct_elec_kwh * 0.45, pv_rem)

    pv_used_elec_kwh = pv_used_ac_kwh + pv_used_direct_kwh
    grid_ac_elec_kwh = max(0.0, ac_elec_kwh - pv_used_ac_kwh)
    grid_direct_elec_kwh = max(0.0, direct_elec_kwh - pv_used_direct_kwh)

    wood_primary_kwh = wood_input_kwh * wood_pf
    ac_primary_kwh = grid_ac_elec_kwh * elec_pf
    direct_primary_kwh = grid_direct_elec_kwh * elec_pf
    other_primary_kwh = other_heat_kwh * 1.05
    heating_primary_kwh = wood_primary_kwh + ac_primary_kwh + direct_primary_kwh + other_primary_kwh

    pv_opp_price = pv_feedin if pv_mode == "gross" else 0.0
    wood_cost_ft = wood_heat_kwh * wood_ft_per_kwh
    ac_cost_ft = (grid_ac_elec_kwh * elec_price) + (pv_used_ac_kwh * pv_opp_price)
    direct_cost_ft = (grid_direct_elec_kwh * elec_price) + (pv_used_direct_kwh * pv_opp_price)
    other_cost_ft = other_heat_kwh * 22.0
    annual_heating_cost_ft = wood_cost_ft + ac_cost_ft + direct_cost_ft + other_cost_ft

    ac_effective_ft_per_kwh = round(ac_cost_ft / ac_heat_kwh, 2) if ac_heat_kwh > 1.0 else ac_grid_ft_per_kwh
    direct_effective_ft_per_kwh = round(direct_cost_ft / direct_heat_kwh, 2) if direct_heat_kwh > 1.0 else direct_grid_ft_per_kwh

    if net_annual_heat_kwh > 1.0:
        blended_ft_per_kwh = round(annual_heating_cost_ft / net_annual_heat_kwh, 2)
    else:
        blended_ft_per_kwh = round(
            wood_share * wood_ft_per_kwh + ac_share * ac_grid_ft_per_kwh + direct_share * direct_grid_ft_per_kwh,
            2,
        ) or 22.0

    # Egységes rendszerenkénti bontás az Elemzés felületre és a PDF riportba
    system_breakdown: List[Dict[str, Any]] = []
    if has_wood or wood_heat_kwh > 0.5:
        system_breakdown.append({
            "key": "wood",
            "name": f"Vegyestüzelésű kazán + puffer (η = {int(round(boiler_eff * 100))}%)",
            "share_pct": round(wood_share * 100.0, 1),
            "heat_kwh": round(wood_heat_kwh, 0),
            "input_kwh": round(wood_input_kwh, 0),
            "input_detail": f"~{round(wood_quintals_y, 1)} q tűzifa ({int(round(wood_input_kwh))} kWh tüzelő)",
            "pv_offset_kwh": 0.0,
            "primary_kwh": round(wood_primary_kwh, 0),
            "unit_price_ft_kwh": wood_ft_per_kwh,
            "annual_cost_ft": int(round(wood_cost_ft)),
        })
    if has_ac or ac_heat_kwh > 0.5:
        system_breakdown.append({
            "key": "ac",
            "name": f"Klíma / hőszivattyú (SCOP = {ac_cop:.1f})",
            "share_pct": round(ac_share * 100.0, 1),
            "heat_kwh": round(ac_heat_kwh, 0),
            "input_kwh": round(ac_elec_kwh, 0),
            "input_detail": f"{int(round(ac_elec_kwh))} kWh vill. (PV: {int(round(pv_used_ac_kwh))}, hálózat: {int(round(grid_ac_elec_kwh))})",
            "pv_offset_kwh": round(pv_used_ac_kwh, 0),
            "primary_kwh": round(ac_primary_kwh, 0),
            "unit_price_ft_kwh": ac_effective_ft_per_kwh,
            "annual_cost_ft": int(round(ac_cost_ft)),
        })
    if has_direct_elec or direct_heat_kwh > 0.5:
        system_breakdown.append({
            "key": "direct_elec",
            "name": "Direkt (statikus) elektromos fűtés (SCOP = 1,0)",
            "share_pct": round(direct_share * 100.0, 1),
            "heat_kwh": round(direct_heat_kwh, 0),
            "input_kwh": round(direct_elec_kwh, 0),
            "input_detail": f"{int(round(direct_elec_kwh))} kWh vill. (PV: {int(round(pv_used_direct_kwh))}, hálózat: {int(round(grid_direct_elec_kwh))})",
            "pv_offset_kwh": round(pv_used_direct_kwh, 0),
            "primary_kwh": round(direct_primary_kwh, 0),
            "unit_price_ft_kwh": direct_effective_ft_per_kwh,
            "annual_cost_ft": int(round(direct_cost_ft)),
        })

    pv_mode_label = "Bruttó (téli PV)" if pv_mode == "gross" else "Szaldó (éves)"

    return {
        "mix_mode": mix_mode,
        "mix_source": mix_source,
        "telemetry_mix": telemetry_mix or {},
        "heating_mix_label": f"{mix_label} • {pv_mode_label}",
        "pv_billing_mode": pv_mode,
        "pv_mode_label": pv_mode_label,
        "wood_share_pct": round(wood_share * 100.0, 1),
        "ac_share_pct": round(ac_share * 100.0, 1),
        "direct_elec_share_pct": round(direct_share * 100.0, 1),
        "wood_ft_per_kwh": wood_ft_per_kwh,
        "ac_grid_ft_per_kwh": ac_grid_ft_per_kwh,
        "ac_effective_ft_per_kwh": ac_effective_ft_per_kwh,
        "direct_grid_ft_per_kwh": direct_grid_ft_per_kwh,
        "direct_effective_ft_per_kwh": direct_effective_ft_per_kwh,
        "blended_ft_per_kwh": blended_ft_per_kwh,
        "est_annual_pv_kwh": round(est_annual_pv_kwh, 0),
        "pv_avail_heating_elec_kwh": round(pv_avail_for_heating, 0),
        "pv_used_heating_elec_kwh": round(pv_used_elec_kwh, 0),
        "wood_heat_kwh": round(wood_heat_kwh, 0),
        "wood_quintals_y": round(wood_quintals_y, 1),
        "ac_heat_kwh": round(ac_heat_kwh, 0),
        "ac_elec_kwh": round(ac_elec_kwh, 0),
        "grid_ac_elec_kwh": round(grid_ac_elec_kwh, 0),
        "direct_heat_kwh": round(direct_heat_kwh, 0),
        "direct_elec_kwh": round(direct_elec_kwh, 0),
        "grid_direct_elec_kwh": round(grid_direct_elec_kwh, 0),
        "wood_primary_kwh": round(wood_primary_kwh, 0),
        "ac_primary_kwh": round(ac_primary_kwh, 0),
        "direct_primary_kwh": round(direct_primary_kwh, 0),
        "heating_primary_kwh": round(heating_primary_kwh, 0),
        "annual_wood_cost_ft": int(round(wood_cost_ft)),
        "annual_ac_cost_ft": int(round(ac_cost_ft)),
        "annual_direct_cost_ft": int(round(direct_cost_ft)),
        "annual_heating_cost_ft": int(round(annual_heating_cost_ft)),
        "system_breakdown": system_breakdown,
    }


def attach_roi_to_rec(
    rec: Dict[str, Any],
    investments_map: Dict[str, Dict[str, Any]],
    unit_price_ft_per_kwh: float,
) -> Dict[str, Any]:
    rec_key = str(rec.get("rec_key") or "").strip()
    saved_kwh_y = max(0.0, safe_float(rec.get("saved_kwh_y")) or 0.0)
    explicit_ft = safe_float(rec.get("annual_saving_ft"))
    annual_saving_ft = int(round(explicit_ft if explicit_ft is not None else (saved_kwh_y * unit_price_ft_per_kwh)))

    inv = investments_map.get(rec_key) or {
        "material_cost_ft": 0.0,
        "labor_cost_ft": 0.0,
        "subsidy_ft": 0.0,
        "note": "",
    }
    mat_ft = max(0.0, safe_float(inv.get("material_cost_ft")) or 0.0)
    lab_ft = max(0.0, safe_float(inv.get("labor_cost_ft")) or 0.0)
    sub_ft = max(0.0, safe_float(inv.get("subsidy_ft")) or 0.0)
    gross_ft = mat_ft + lab_ft
    net_ft = max(0.0, gross_ft - sub_ft)

    payback_years: Optional[float] = None
    ten_year_net_ft: Optional[int] = None
    if net_ft > 0 and annual_saving_ft > 0:
        payback_years = round(net_ft / annual_saving_ft, 1)
        ten_year_net_ft = int(round((annual_saving_ft * 10.0) - net_ft))
    elif net_ft == 0 and gross_ft > 0 and annual_saving_ft > 0:
        payback_years = 0.0
        ten_year_net_ft = int(round(annual_saving_ft * 10.0))

    rec["saved_kwh_y"] = int(round(saved_kwh_y))
    rec["annual_saving_ft"] = annual_saving_ft
    rec["roi"] = {
        "material_cost_ft": int(round(mat_ft)),
        "labor_cost_ft": int(round(lab_ft)),
        "subsidy_ft": int(round(sub_ft)),
        "gross_cost_ft": int(round(gross_ft)),
        "net_cost_ft": int(round(net_ft)),
        "payback_years": payback_years,
        "ten_year_net_ft": ten_year_net_ft,
        "note": str(inv.get("note") or ""),
    }
    return rec


@router.get("/roi/config")
def get_roi_config() -> Dict[str, Any]:
    conn = get_db()
    try:
        settings = load_roi_settings(conn)
        investments = load_roi_investments(conn)
        telemetry_mix = compute_telemetry_heating_mix(
            conn,
            ac_seasonal_cop=safe_float(settings.get("ac_seasonal_cop")) or 3.2,
        )
        return {
            "status": "ok",
            "settings": settings,
            "investments": investments,
            "telemetry_mix": telemetry_mix,
            "catalog": DEFAULT_INVESTMENT_CATALOG,
        }
    finally:
        conn.close()


@router.post("/roi/settings")
def save_roi_settings(payload: RoiSettingsPayload) -> Dict[str, Any]:
    conn = get_db()
    try:
        ensure_roi_tables(conn)
        mode = payload.pv_billing_mode.strip().lower()
        if mode not in ("gross", "net"):
            mode = "gross"
        mix_mode = payload.mix_mode.strip().lower()
        if mix_mode not in ("auto", "manual"):
            mix_mode = "auto"
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        conn.execute(
            """
            UPDATE roi_settings SET
                mix_mode = ?,
                wood_share_pct = ?,
                direct_elec_share_pct = ?,
                pv_billing_mode = ?,
                pv_winter_heating_share_pct = ?,
                wood_price_ft_per_q = ?,
                wood_lhv_kwh_per_kg = ?,
                boiler_eff_pct = ?,
                elec_price_ft_per_kwh = ?,
                ac_seasonal_cop = ?,
                pv_feedin_ft_per_kwh = ?,
                wood_primary_factor = ?,
                elec_primary_factor = ?,
                updated_at = ?
            WHERE id = 1
            """,
            (
                mix_mode,
                min(100.0, max(0.0, float(payload.wood_share_pct))),
                min(100.0, max(0.0, float(payload.direct_elec_share_pct))),
                mode,
                min(60.0, max(0.0, float(payload.pv_winter_heating_share_pct))),
                max(0.0, float(payload.wood_price_ft_per_q)),
                max(1.5, float(payload.wood_lhv_kwh_per_kg)),
                min(98.0, max(35.0, float(payload.boiler_eff_pct))),
                max(0.0, float(payload.elec_price_ft_per_kwh)),
                min(6.0, max(1.5, float(payload.ac_seasonal_cop))),
                max(0.0, float(payload.pv_feedin_ft_per_kwh)),
                max(0.1, float(payload.wood_primary_factor)),
                max(0.5, float(payload.elec_primary_factor)),
                now_str,
            ),
        )
        conn.commit()
        return {"status": "ok", "settings": load_roi_settings(conn)}
    finally:
        conn.close()


@router.post("/roi/investment")
def save_single_investment(payload: RoiInvestmentItem) -> Dict[str, Any]:
    key = payload.rec_key.strip()
    if not key:
        return {"status": "error", "detail": "Hiányzó rec_key"}
    conn = get_db()
    try:
        ensure_roi_tables(conn)
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        conn.execute(
            """
            INSERT INTO roi_investments (rec_key, label, material_cost_ft, labor_cost_ft, subsidy_ft, note, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(rec_key) DO UPDATE SET
                label = CASE WHEN excluded.label != '' THEN excluded.label ELSE roi_investments.label END,
                material_cost_ft = excluded.material_cost_ft,
                labor_cost_ft = excluded.labor_cost_ft,
                subsidy_ft = excluded.subsidy_ft,
                note = excluded.note,
                updated_at = excluded.updated_at
            """,
            (
                key,
                payload.label.strip(),
                max(0.0, float(payload.material_cost_ft)),
                max(0.0, float(payload.labor_cost_ft)),
                max(0.0, float(payload.subsidy_ft)),
                payload.note.strip(),
                now_str,
            ),
        )
        conn.commit()
        return {"status": "ok", "investments": load_roi_investments(conn)}
    finally:
        conn.close()


@router.post("/roi/investments/bulk")
def save_bulk_investments(payload: RoiInvestmentBulkPayload) -> Dict[str, Any]:
    conn = get_db()
    try:
        ensure_roi_tables(conn)
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        for item in payload.items:
            key = item.rec_key.strip()
            if not key:
                continue
            conn.execute(
                """
                INSERT INTO roi_investments (rec_key, label, material_cost_ft, labor_cost_ft, subsidy_ft, note, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(rec_key) DO UPDATE SET
                    label = CASE WHEN excluded.label != '' THEN excluded.label ELSE roi_investments.label END,
                    material_cost_ft = excluded.material_cost_ft,
                    labor_cost_ft = excluded.labor_cost_ft,
                    subsidy_ft = excluded.subsidy_ft,
                    note = excluded.note,
                    updated_at = excluded.updated_at
                """,
                (
                    key,
                    item.label.strip(),
                    max(0.0, float(item.material_cost_ft)),
                    max(0.0, float(item.labor_cost_ft)),
                    max(0.0, float(item.subsidy_ft)),
                    item.note.strip(),
                    now_str,
                ),
            )
        conn.commit()
        return {"status": "ok", "investments": load_roi_investments(conn)}
    finally:
        conn.close()