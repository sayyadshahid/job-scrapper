"""Backward-compatible re-exports.

Prefer importing from app.models.job / app.models.user_profile or app.models.
"""

from app.core.database import Base
from app.models.job import Job
from app.models.user_profile import UserProfile

__all__ = ["Base", "Job", "UserProfile"]
