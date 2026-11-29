from typing import Any, Dict, List
from fastapi import APIRouter
from core_engine.ha_processor import process_live_telemetry
from core_engine.param_calibrator import (
    _calibrate_windows,
    ensure_calibration_tables,
    get_db,
)
from web_ui.dashboard.common import safe_float

router = APIRouter()

DESIGN_OUTDOOR_TEMP_C = -15.0
DESIGN_INDOOR_TEMP_C = 21.0


@router.get("/rooms")
def get_dashboard_rooms() -> Dict[str, Any]:
    live = process_live_telemetry(persist=True)
    th = live["thermal"]
    hyd = live["hydraulic"]
    live_rooms = live.get("rooms") or []

    conn = get_db()
    try:
        ensure_calibration_tables(conn)
        sys_cal = dict(conn.execute("SELECT * FROM calibrated_system_params WHERE id = 1").fetchone())
        room_cals = {
            int(r["room_id"]): dict(r)
            for r in conn.execute("SELECT * FROM calibrated_room_params").fetchall()
        }
        win_data = _calibrate_windows(conn)
    finally:
        conn.close()

    openings_by_room: Dict[int, List[Dict[str, Any]]] = {}
    for op in win_data.get("openings") or []:
        rid = op.get("room_id")
        if rid is not None:
            openings_by_room.setdefault(int(rid), []).append(op)

    outdoor_temp = th.get("outdoor_temp")
    indoor_temp = th.get("indoor_temp")

    # Dinamikus (nyitott ablak/ajtó korrekcióval növelt) és alap épületszintű W/K értékek
    h_base_total_wk = safe_float(th.get("h_base_total_wk")) or safe_float(sys_cal.get("h_total_wk")) or 0.0
    h_total_wk = safe_float(th.get("h_total_wk")) or h_base_total_wk
    h_envelope_wk = safe_float(sys_cal.get("h_envelope_wk")) or 0.0
    h_windows_wk = safe_float(sys_cal.get("h_windows_wk")) or 0.0
    h_vent_base_wk = safe_float(th.get("h_ventilation_base_wk")) or safe_float(sys_cal.get("h_ventilation_wk")) or 0.0
    h_vent_extra_wk = safe_float(th.get("h_ventilation_extra_wk")) or 0.0
    h_vent_wk = safe_float(th.get("h_ventilation_wk")) or round(h_vent_base_wk + h_vent_extra_wk, 2)
    h_plinth_wk = safe_float(sys_cal.get("h_plinth_wk")) or 0.0

    open_windows_total = int(th.get("open_windows_count") or 0)
    open_doors_total = int(th.get("open_doors_count") or 0)

    thermal_mass_kwh_k = safe_float(sys_cal.get("thermal_mass_kwh_k")) or 0.0
    tau_hours = safe_float(sys_cal.get("building_time_constant_h")) or 0.0
    total_solar_ap = safe_float(sys_cal.get("total_solar_aperture_m2")) or 0.0

    # Fajlagos és téli méretezési (-15 °C, zárt nyílászárós alapállapotra) mutatók
    heated_area = safe_float(th.get("heated_area_m2")) or 0.0
    total_volume_m3 = sum(
        safe_float(rc.get("volume_m3")) or 0.0
        for rc in room_cals.values()
        if rc.get("is_heated", 1)
    )

    specific_wk_m2 = round(h_total_wk / heated_area, 2) if heated_area > 0 else 0.0
    design_dt_k = DESIGN_INDOOR_TEMP_C - DESIGN_OUTDOOR_TEMP_C
    design_loss_kw = round((h_base_total_wk * design_dt_k) / 1000.0, 2) if h_base_total_wk > 0 else 0.0

    live_loss_kw = th.get("building_loss_kw")
    specific_live_wm2 = (
        round((live_loss_kw * 1000.0) / heated_area, 1)
        if (live_loss_kw is not None and heated_area > 0)
        else None
    )

    # Fűtés nélküli lehűlési ütem (°C/óra) az aktuális (akár szellőztetéssel növelt) hőveszteség alapján
    passive_cooling_k_per_h = None
    if live_loss_kw is not None and live_loss_kw > 0 and thermal_mass_kwh_k > 0.1:
        passive_cooling_k_per_h = round(live_loss_kw / thermal_mass_kwh_k, 2)

    enriched_rooms: List[Dict[str, Any]] = []
    total_installed_water_active_kw = 0.0
    total_installed_water_passive_kw = 0.0
    total_installed_local_gen_kw = 0.0
    total_live_heat_delivered_kw = 0.0

    for rm in live_rooms:
        rid = int(rm["room_id"])
        rc = room_cals.get(rid, {})
        is_heated = bool(rm.get("is_heated", True))
        area_m2 = safe_float(rm.get("area_m2")) or safe_float(rc.get("area_m2")) or 0.0
        vol_m3 = safe_float(rc.get("volume_m3")) or 0.0

        r_h_total = safe_float(rm.get("h_total_wk")) or 0.0
        r_h_base_total = safe_float(rm.get("h_base_total_wk")) or r_h_total
        r_h_opaque = safe_float(rm.get("h_opaque_wk")) or 0.0
        r_h_win = safe_float(rm.get("h_windows_wk")) or 0.0
        r_h_vent_base = safe_float(rm.get("h_vent_base_wk")) or safe_float(rm.get("h_vent_wk")) or 0.0
        r_h_vent_extra = safe_float(rm.get("h_vent_extra_wk")) or 0.0
        r_h_vent = safe_float(rm.get("h_vent_wk")) or round(r_h_vent_base + r_h_vent_extra, 2)
        r_solar_ap = safe_float(rc.get("solar_aperture_m2")) or 0.0

        # Megoszlási arányok (%) a szobán belül az aktuális (dinamikus) W/K alapján
        if r_h_total > 0:
            pct_opaque = round((r_h_opaque / r_h_total) * 100.0, 0)
            pct_win = round((r_h_win / r_h_total) * 100.0, 0)
            pct_vent = max(0.0, round(100.0 - pct_opaque - pct_win, 0))
        else:
            pct_opaque, pct_win, pct_vent = 0.0, 0.0, 0.0

        meas_t = rm.get("measured_temp")
        tgt_t = rm.get("target_temp")
        dt_out = round(meas_t - outdoor_temp, 1) if (meas_t is not None and outdoor_temp is not None) else None
        dt_tgt = round(meas_t - tgt_t, 1) if (meas_t is not None and tgt_t is not None) else None

        # Méretezési (-15 °C alapállapot) és élő (nyitásérzékelőkkel korrigált) hőveszteség
        r_design_loss_w = round(r_h_base_total * design_dt_k, 0) if (is_heated and r_h_base_total > 0) else 0.0
        r_live_loss_w = rm.get("heat_loss_w")

        # Beépített névleges kapacitások (vízoldali + helyi hőtermelők)
        inst_water_act = safe_float(rc.get("installed_active_kw")) or 0.0
        inst_water_pas = safe_float(rc.get("installed_passive_kw")) or 0.0
        gens = rm.get("generators") or []
        inst_local_gen = round(sum(safe_float(g.get("nominal_kw")) or 0.0 for g in gens), 2)
        inst_total_kw = round(inst_water_act + inst_local_gen, 2)

        design_coverage_pct = None
        if r_design_loss_w > 50 and inst_total_kw > 0:
            design_coverage_pct = round(((inst_total_kw * 1000.0) / r_design_loss_w) * 100.0, 0)

        live_delivered_kw = safe_float(rm.get("emitter_total_kw")) or 0.0

        if is_heated:
            total_installed_water_active_kw += inst_water_act
            total_installed_water_passive_kw += inst_water_pas
            total_installed_local_gen_kw += inst_local_gen
            total_live_heat_delivered_kw += live_delivered_kw

        enriched_rooms.append({
            "room_id": rid,
            "name": rm["name"],
            "area_m2": round(area_m2, 1),
            "volume_m3": round(vol_m3, 1),
            "is_heated": is_heated,
            "measured_temp": meas_t,
            "target_temp": tgt_t,
            "delta_t_outdoor": dt_out,
            "delta_t_target": dt_tgt,
            "hvac_action": rm.get("hvac_action"),
            "ac_heating_active": bool(rm.get("ac_heating_active")),
            "ventilation_active": bool(rm.get("ventilation_active")),
            "open_windows_count": int(rm.get("open_windows_count") or 0),
            "open_doors_count": int(rm.get("open_doors_count") or 0),
            "openings_sensors": rm.get("openings_sensors") or [],
            "heat_loss": {
                "h_total_wk": round(r_h_total, 2),
                "h_base_total_wk": round(r_h_base_total, 2),
                "h_opaque_wk": round(r_h_opaque, 2),
                "h_windows_wk": round(r_h_win, 2),
                "h_vent_base_wk": round(r_h_vent_base, 2),
                "h_vent_extra_wk": round(r_h_vent_extra, 2),
                "h_vent_wk": round(r_h_vent, 2),
                "pct_opaque": pct_opaque,
                "pct_windows": pct_win,
                "pct_vent": pct_vent,
                "specific_wk_m2": round(r_h_total / area_m2, 2) if area_m2 > 0 else 0.0,
                "live_loss_w": r_live_loss_w,
                "design_loss_w": r_design_loss_w,
                "solar_aperture_m2": round(r_solar_ap, 2),
            },
            "capacity": {
                "installed_water_active_kw": round(inst_water_act, 2),
                "installed_water_passive_kw": round(inst_water_pas, 2),
                "installed_local_gen_kw": inst_local_gen,
                "installed_total_kw": inst_total_kw,
                "design_coverage_pct": design_coverage_pct,
                "live_water_active_kw": safe_float(rm.get("emitter_active_kw")) or 0.0,
                "live_water_passive_kw": safe_float(rm.get("emitter_passive_kw")) or 0.0,
                "live_electric_kw": safe_float(rm.get("electric_heating_kw")) or 0.0,
                "live_delivered_kw": round(live_delivered_kw, 2),
                "net_balance_w": rm.get("net_balance_w"),
            },
            "openings": openings_by_room.get(rid, []),
            "emitters": rm.get("emitters") or [],
            "generators": gens,
        })

    return {
        "timestamp": live["timestamp"],
        "ha_online": live["ha_online"],
        "monitored_count": live["monitored_count"],
        "building": {
            "outdoor_temp": outdoor_temp,
            "indoor_temp": indoor_temp,
            "delta_t_building": th.get("delta_t_building"),
            "heated_area_m2": round(heated_area, 1),
            "heated_volume_m3": round(total_volume_m3, 1),
            "h_total_wk": round(h_total_wk, 2),
            "h_base_total_wk": round(h_base_total_wk, 2),
            "h_envelope_wk": round(h_envelope_wk, 2),
            "h_windows_wk": round(h_windows_wk, 2),
            "h_ventilation_base_wk": round(h_vent_base_wk, 2),
            "h_ventilation_extra_wk": round(h_vent_extra_wk, 2),
            "h_ventilation_wk": round(h_vent_wk, 2),
            "h_plinth_wk": round(h_plinth_wk, 2),
            "open_windows_count": open_windows_total,
            "open_doors_count": open_doors_total,
            "u_wall_wm2k": safe_float(sys_cal.get("u_wall_wm2k")),
            "u_roof_wm2k": safe_float(sys_cal.get("u_roof_wm2k")),
            "u_floor_wm2k": safe_float(sys_cal.get("u_floor_wm2k")),
            "specific_wk_m2": specific_wk_m2,
            "live_loss_w": th.get("building_loss_w"),
            "live_loss_kw": live_loss_kw,
            "specific_live_wm2": specific_live_wm2,
            "design_outdoor_c": DESIGN_OUTDOOR_TEMP_C,
            "design_loss_kw": design_loss_kw,
            "thermal_mass_kwh_k": round(thermal_mass_kwh_k, 2),
            "building_time_constant_h": round(tau_hours, 1),
            "passive_cooling_k_per_h": passive_cooling_k_per_h,
            "total_solar_aperture_m2": round(total_solar_ap, 2),
            "installed_water_active_kw": round(total_installed_water_active_kw, 2),
            "installed_water_passive_kw": round(total_installed_water_passive_kw, 2),
            "installed_local_gen_kw": round(total_installed_local_gen_kw, 2),
            "installed_total_kw": round(total_installed_water_active_kw + total_installed_local_gen_kw, 2),
            "live_heat_delivered_kw": round(total_live_heat_delivered_kw, 2),
            "pump_running": bool(hyd.get("pump_running")),
        },
        "rooms": enriched_rooms,
    }