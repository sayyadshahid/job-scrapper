"""Backward-compatible shim. Use app.routes.job_routes / app.routes.profile_routes instead."""

from fastapi import APIRouter

from app.routes.job_routes import router as job_router
from app.routes.profile_routes import router as profile_router

router = APIRouter()
router.include_router(job_router)
router.include_router(profile_router)
