from typing import Any, Dict
from fastapi import APIRouter
from core_engine.ha_processor import process_live_telemetry

router = APIRouter()


@router.get("/overview")
def get_dashboard_overview() -> Dict[str, Any]:
    data = process_live_telemetry(persist=True)
    th = data["thermal"]
    hyd = data["hydraulic"]

    return {
        "timestamp": data["timestamp"],
        "ha_online": data["ha_online"],
        "monitored_count": data["monitored_count"],
        "thermal": {
            "outdoor_temp": th["outdoor_temp"],
            "indoor_temp": th["indoor_temp"],
            "delta_t_building": th["delta_t_building"],
            "heat_loss_w": th["building_loss_w"],
            "h_total_wk": th["h_total_wk"],
            "h_envelope_wk": th["h_envelope_wk"],
            "h_windows_wk": th["h_windows_wk"],
            "h_ventilation_wk": th["h_ventilation_wk"],
            "heated_area_m2": th["heated_area_m2"],
        },
        "buffer": {
            "volume_l": hyd["buffer_volume_l"],
            "buffer_temp": hyd["buffer_temp"],
            "supply_temp": hyd["supply_temp"],
            "return_temp": hyd["return_temp"],
            "delta_t_water": hyd["delta_t_water"],
            "stored_kwh": hyd["buffer_stored_kwh"],
            "charge_pct": hyd["buffer_charge_pct"],
            "bridge_hours": hyd["bridge_hours_building"],
            "min_usable_temp": hyd["min_return_threshold_c"],
            "circuit_thermal_kw": hyd["circuit_thermal_kw"],
            "pump_running": hyd["pump_running"],
        },
        "electrical": data["electrical"],
        "weather": data["weather"],
        "actuators": data["actuators"],
        "rooms": data["rooms"],
    }