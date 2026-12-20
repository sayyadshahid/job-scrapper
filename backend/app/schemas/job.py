from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel

JobStatus = Literal[
    "saved",
    "applied",
    "interview",
    "offer",
    "hired",
    "rejected",
    "no_response",
    "withdrawn",
]


class JobBase(BaseModel):
    title: str
    company: Optional[str] = None
    location: Optional[str] = None
    salary: Optional[str] = None
    description: Optional[str] = None
    application_link: Optional[str] = None
    source: Optional[str] = None
    contact_info: Optional[str] = None
    contact_email: Optional[str] = None
    contact_phone: Optional[str] = None
    contact_website: Optional[str] = None
    session_name: Optional[str] = None
    match_score: Optional[int] = None
    missing_keywords: Optional[str] = None
    posted_time: Optional[str] = None
    status: Optional[JobStatus] = "saved"
    applied_at: Optional[datetime] = None
    last_contacted_at: Optional[datetime] = None
    next_follow_up_at: Optional[datetime] = None
    notes: Optional[str] = None
    status_updated_at: Optional[datetime] = None


class JobCreate(JobBase):
    pass


class JobResponse(JobBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True


class JobTrackingUpdate(BaseModel):
    status: Optional[JobStatus] = None
    applied_at: Optional[datetime] = None
    last_contacted_at: Optional[datetime] = None
    next_follow_up_at: Optional[datetime] = None
    notes: Optional[str] = None


class SaveJobsRequest(BaseModel):
    jobs: List[JobCreate]
    session_name: str
    skip_enrichment: bool = False


class EmailDraftResponse(BaseModel):
    email_draft: str


class RenameSessionRequest(BaseModel):
    old_name: str
    new_name: str


class DeleteSessionRequest(BaseModel):
    session_name: str
