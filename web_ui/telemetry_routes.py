from fastapi import APIRouter, Query
from core_engine.ha_processor import get_telemetry_history, process_live_telemetry

router = APIRouter(prefix="/api/telemetry", tags=["Telemetry Processing"])


@router.get("/live")
def api_telemetry_live():
    return process_live_telemetry(persist=True)


@router.get("/history")
def api_telemetry_history(hours: int = Query(24, ge=1, le=168)):
    return get_telemetry_history(hours=hours)