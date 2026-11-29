from fastapi import APIRouter
from web_ui.dashboard import heating_routes, overview_routes, rooms_routes, solar_routes

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])
router.include_router(overview_routes.router)
router.include_router(heating_routes.router)
router.include_router(rooms_routes.router)
router.include_router(solar_routes.router)