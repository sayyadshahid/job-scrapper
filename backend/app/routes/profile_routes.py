from typing import List

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy.orm import Session

from app.controllers import profile_controller
from app.core.database import get_db
from app.schemas.profile import (
    ProfileSchema,
    ResumeParseFileResponse,
    ResumeParseRequest,
    ResumeParseResponse,
    ResumeVersionDetail,
    ResumeVersionSummary,
)

router = APIRouter()


@router.get("/api/profile", response_model=ProfileSchema)
def get_profile(db: Session = Depends(get_db)):
    return profile_controller.get_profile(db)


@router.post("/api/profile")
def save_profile(request: ProfileSchema, db: Session = Depends(get_db)):
    return profile_controller.save_profile(request, db)


@router.post("/api/profile/parse", response_model=ResumeParseResponse)
def parse_resume(request: ResumeParseRequest):
    return profile_controller.parse_resume(request.resume_text)


@router.post("/api/profile/parse-file", response_model=ResumeParseFileResponse)
async def parse_resume_file(
    file: UploadFile = File(...),
    base_template: str = Form(""),
    db: Session = Depends(get_db),
):
    return await profile_controller.parse_resume_file(
        file, db, base_template=base_template
    )


@router.get("/api/profile/history", response_model=List[ResumeVersionSummary])
def get_resume_history(db: Session = Depends(get_db)):
    return profile_controller.list_resume_history(db)


@router.get("/api/profile/history/{version_id}", response_model=ResumeVersionDetail)
def get_resume_version(version_id: int, db: Session = Depends(get_db)):
    return profile_controller.get_resume_version(version_id, db)


@router.get("/api/profile/history/{version_id}/file")
def get_resume_file(version_id: int, db: Session = Depends(get_db)):
    return profile_controller.get_resume_file(version_id, db)


@router.delete("/api/profile/history/{version_id}")
def delete_resume_version(version_id: int, db: Session = Depends(get_db)):
    return profile_controller.delete_resume_version(version_id, db)
