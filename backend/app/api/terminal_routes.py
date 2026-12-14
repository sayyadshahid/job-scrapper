"""Backward-compatible shim. Use app.routes.terminal_routes instead."""
from app.routes.terminal_routes import router  # noqa: F401
