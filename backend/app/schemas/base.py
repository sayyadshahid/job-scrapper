"""Backward-compatible re-exports.

Prefer importing from app.schemas.job / app.schemas.profile / app.schemas.scraper.
"""

from app.schemas.job import (
    EmailDraftResponse,
    JobBase as JobSchema,
    JobCreate,
    JobResponse,
    JobStatus,
    JobTrackingUpdate,
    SaveJobsRequest,
)
from app.schemas.profile import (
    ProfileSchema,
    ResumeParseFileResponse,
    ResumeParseRequest,
    ResumeParseResponse,
)
from app.schemas.scraper import PureScraperRequest, PureScraperResponse, ScrapeRequest

__all__ = [
    "JobSchema",
    "JobCreate",
    "JobResponse",
    "JobStatus",
    "JobTrackingUpdate",
    "SaveJobsRequest",
    "EmailDraftResponse",
    "ProfileSchema",
    "ResumeParseRequest",
    "ResumeParseResponse",
    "ResumeParseFileResponse",
    "ScrapeRequest",
    "PureScraperRequest",
    "PureScraperResponse",
]
