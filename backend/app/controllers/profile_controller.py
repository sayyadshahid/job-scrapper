import asyncio
import io
import os

from fastapi import HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.models.resume_version import ResumeVersion
from app.models.user_profile import UserProfile
from app.schemas.profile import ProfileSchema
from app.services import llm
from app.core import storage
from app.core.utils import sanitize_text


# Fields captured in a resume/profile snapshot. Keep in sync with ResumeVersion.
_SNAPSHOT_FIELDS = [
    "resume_text",
    "full_name",
    "title",
    "location",
    "email",
    "phone",
    "linkedin",
    "github",
    "portfolio",
    "skills",
    "bio",
    "latex_template",
]


def _profile_changed(profile: UserProfile, data: dict) -> bool:
    """True when the incoming data differs from the stored profile."""
    return any(
        (getattr(profile, field, None) or "") != (data.get(field) or "")
        for field in _SNAPSHOT_FIELDS
    )


def _snapshot_profile(db: Session, profile: UserProfile) -> ResumeVersion | None:
    """Store the current profile as a history version (deduplicating repeats)."""
    values = {field: (getattr(profile, field, None) or "") for field in _SNAPSHOT_FIELDS}
    if not values["resume_text"].strip() and not values["latex_template"].strip():
        return None

    # Reuse an existing version with identical content so a resume that was
    # already recorded on upload is not duplicated when it is later saved.
    for version in db.query(ResumeVersion).all():
        if all(
            (getattr(version, field, None) or "") == values[field]
            for field in _SNAPSHOT_FIELDS
        ):
            return version

    version = ResumeVersion(**values)
    db.add(version)
    db.commit()
    db.refresh(version)
    return version


def _extract_text_from_file(filename: str, content: bytes) -> str:
    """Extract plain text from a PDF, DOCX, or plain-text resume."""
    name = (filename or "").lower()
    if name.endswith(".pdf"):
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(content))
        return "\n".join((page.extract_text() or "") for page in reader.pages)
    if name.endswith(".docx"):
        from docx import Document

        doc = Document(io.BytesIO(content))
        return "\n".join(p.text for p in doc.paragraphs)
    if name.endswith(".doc"):
        raise ValueError("Legacy .doc files are not supported. Please save as .docx or PDF.")
    return content.decode("utf-8", errors="ignore")


def get_profile(db: Session) -> ProfileSchema:
    profile = db.query(UserProfile).first()
    if not profile:
        return ProfileSchema()
    return ProfileSchema(
        resume_text=profile.resume_text or "",
        full_name=profile.full_name or "",
        title=profile.title or "",
        location=profile.location or "",
        email=profile.email or "",
        phone=profile.phone or "",
        linkedin=profile.linkedin or "",
        github=profile.github or "",
        portfolio=profile.portfolio or "",
        skills=profile.skills or "",
        bio=profile.bio or "",
        latex_template=profile.latex_template or "",
    )


def save_profile(request: ProfileSchema, db: Session) -> dict:
    profile = db.query(UserProfile).first()
    data = {key: sanitize_text(value) for key, value in request.model_dump().items()}
    if profile:
        # Snapshot the previous state before overwriting, but only when something
        # actually changed (so repeated Save clicks don't spam history).
        if _profile_changed(profile, data):
            try:
                _snapshot_profile(db, profile)
            except Exception as e:
                print(f"Failed to snapshot resume history: {e}")
                db.rollback()
        for key, value in data.items():
            setattr(profile, key, value)
    else:
        profile = UserProfile(**data)
        db.add(profile)
    db.commit()
    return {"status": "success"}


def list_resume_history(db: Session) -> list[dict]:
    versions = (
        db.query(ResumeVersion)
        .order_by(ResumeVersion.created_at.desc(), ResumeVersion.id.desc())
        .all()
    )
    return [
        {
            "id": version.id,
            "full_name": version.full_name or "",
            "title": version.title or "",
            "created_at": version.created_at,
            "resume_chars": len(version.resume_text or ""),
            "has_latex": bool((version.latex_template or "").strip()),
            "source_filename": version.source_filename or "",
            "has_file": bool(version.stored_name),
        }
        for version in versions
    ]


def get_resume_version(version_id: int, db: Session) -> dict:
    version = db.query(ResumeVersion).filter(ResumeVersion.id == version_id).first()
    if not version:
        raise HTTPException(status_code=404, detail="Resume version not found")
    return {
        "id": version.id,
        "created_at": version.created_at,
        "resume_text": version.resume_text or "",
        "full_name": version.full_name or "",
        "title": version.title or "",
        "location": version.location or "",
        "email": version.email or "",
        "phone": version.phone or "",
        "linkedin": version.linkedin or "",
        "github": version.github or "",
        "portfolio": version.portfolio or "",
        "skills": version.skills or "",
        "bio": version.bio or "",
        "latex_template": version.latex_template or "",
        "source_filename": version.source_filename or "",
        "mime_type": version.mime_type or "",
        "file_size": version.file_size or 0,
        "has_file": bool(version.stored_name),
    }


def get_resume_file(version_id: int, db: Session) -> FileResponse:
    version = db.query(ResumeVersion).filter(ResumeVersion.id == version_id).first()
    if not version:
        raise HTTPException(status_code=404, detail="Resume version not found")
    if not version.stored_name:
        raise HTTPException(
            status_code=404, detail="No original file is stored for this resume version"
        )
    path = storage.resolve_resume_file(version.stored_name)
    if not path or not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="The stored resume file is missing")

    filename = version.source_filename or os.path.basename(path)
    return FileResponse(
        path,
        media_type=version.mime_type or "application/octet-stream",
        filename=filename,
    )


def delete_resume_version(version_id: int, db: Session) -> dict:
    version = db.query(ResumeVersion).filter(ResumeVersion.id == version_id).first()
    if not version:
        raise HTTPException(status_code=404, detail="Resume version not found")
    stored_name = version.stored_name
    db.delete(version)
    db.commit()
    storage.delete_resume_file(stored_name)
    return {"status": "success"}


def parse_resume(resume_text: str) -> dict:
    try:
        return llm.parse_resume(sanitize_text(resume_text))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


async def parse_resume_file(
    file: UploadFile, db: Session, base_template: str = ""
) -> dict:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        text = _extract_text_from_file(file.filename or "", content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read the file: {e}")

    text = sanitize_text(text)
    if not text.strip():
        raise HTTPException(
            status_code=400,
            detail="No readable text found. If this is a scanned PDF, please upload a text-based resume.",
        )

    base_template = sanitize_text(base_template or "")
    source_filename = sanitize_text(os.path.basename(file.filename or ""))[:255]

    # Parse the profile and regenerate the LaTeX resume concurrently. The LaTeX
    # generation is best-effort so a failure here never blocks the upload.
    parsed_result, latex_result = await asyncio.gather(
        asyncio.to_thread(llm.parse_resume, text),
        asyncio.to_thread(llm.generate_latex_resume, text, None, base_template),
        return_exceptions=True,
    )

    if isinstance(parsed_result, Exception):
        raise HTTPException(status_code=502, detail=f"AI parsing failed: {parsed_result}")

    result = dict(parsed_result)
    result["resume_text"] = text

    if isinstance(latex_result, Exception):
        print(f"LaTeX generation from resume failed: {latex_result}")
        result["latex_template"] = ""
    else:
        result["latex_template"] = latex_result or ""

    # Keep the raw uploaded file on local disk so it can be downloaded again.
    stored_name, file_size = None, 0
    try:
        stored_name, file_size = storage.save_resume_file(source_filename, content)
    except Exception as e:
        print(f"Failed to store uploaded resume file: {e}")

    # Record every upload as its own history version with the full extracted info.
    version_id = None
    try:
        version = ResumeVersion(
            resume_text=text,
            full_name=sanitize_text(result.get("full_name", "") or "") or "",
            title=sanitize_text(result.get("title", "") or "") or "",
            location=sanitize_text(result.get("location", "") or "") or "",
            email=sanitize_text(result.get("email", "") or "") or "",
            phone=sanitize_text(result.get("phone", "") or "") or "",
            linkedin=sanitize_text(result.get("linkedin", "") or "") or "",
            github=sanitize_text(result.get("github", "") or "") or "",
            portfolio=sanitize_text(result.get("portfolio", "") or "") or "",
            skills=sanitize_text(result.get("skills", "") or "") or "",
            bio=sanitize_text(result.get("bio", "") or "") or "",
            latex_template=result.get("latex_template", "") or "",
            source_filename=source_filename or None,
            stored_name=stored_name,
            mime_type=sanitize_text(file.content_type or "") or None,
            file_size=file_size or None,
        )
        db.add(version)
        db.commit()
        db.refresh(version)
        version_id = version.id
    except Exception as e:
        print(f"Failed to record uploaded resume version: {e}")
        db.rollback()
        storage.delete_resume_file(stored_name)
        stored_name = None

    result["version_id"] = version_id
    result["source_filename"] = source_filename
    return result
