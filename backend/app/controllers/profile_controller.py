import io

from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.models.user_profile import UserProfile
from app.schemas.profile import ProfileSchema
from app.services import llm
from app.core.utils import sanitize_text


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
        for key, value in data.items():
            setattr(profile, key, value)
    else:
        profile = UserProfile(**data)
        db.add(profile)
    db.commit()
    return {"status": "success"}


def parse_resume(resume_text: str) -> dict:
    try:
        return llm.parse_resume(sanitize_text(resume_text))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


async def parse_resume_file(file: UploadFile) -> dict:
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

    try:
        result = llm.parse_resume(text)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI parsing failed: {e}")

    result["resume_text"] = text
    return result
