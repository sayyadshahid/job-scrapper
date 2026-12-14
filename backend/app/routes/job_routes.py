from typing import List

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.controllers import job_controller
from app.core.database import get_db
from app.schemas.job import EmailDraftResponse, JobResponse, JobTrackingUpdate, SaveJobsRequest
from app.schemas.scraper import ScrapeRequest
from app.schemas.job import JobBase

router = APIRouter()


@router.get("/")
def read_root():
    return {"message": "Welcome to Job Scraper API"}


@router.post("/api/jobs/scrape", response_model=List[JobBase])
def scrape_jobs_endpoint(request: ScrapeRequest):
    return job_controller.scrape_jobs(request)


@router.post("/api/jobs/save", response_model=List[JobResponse])
def save_jobs(request: SaveJobsRequest, db: Session = Depends(get_db)):
    return job_controller.save_jobs(request, db)


@router.get("/api/jobs", response_model=List[JobResponse])
def get_saved_jobs(status: str | None = None, db: Session = Depends(get_db)):
    return job_controller.list_jobs(db, status=status)


@router.patch("/api/jobs/{job_id}", response_model=JobResponse)
def update_job_tracking(job_id: int, request: JobTrackingUpdate, db: Session = Depends(get_db)):
    return job_controller.update_job_tracking(job_id, request, db)


@router.post("/api/jobs/{job_id}/draft-email", response_model=EmailDraftResponse)
def draft_email(job_id: int, db: Session = Depends(get_db)):
    return job_controller.draft_email(job_id, db)


@router.post("/api/jobs/{job_id}/tailor-resume")
def tailor_resume(job_id: int, db: Session = Depends(get_db)):
    content, media_type, headers = job_controller.tailor_resume(job_id, db)
    return Response(content=content, media_type=media_type, headers=headers)
