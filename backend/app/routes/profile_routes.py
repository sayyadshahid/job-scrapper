from fastapi import APIRouter, Depends, File, UploadFile
from sqlalchemy.orm import Session

from app.controllers import profile_controller
from app.core.database import get_db
from app.schemas.profile import (
    ProfileSchema,
    ResumeParseFileResponse,
    ResumeParseRequest,
    ResumeParseResponse,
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
async def parse_resume_file(file: UploadFile = File(...)):
    return await profile_controller.parse_resume_file(file)
