import asyncio
import base64
import io
import os

from fastapi import HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.models.resume_version import ResumeVersion
from app.models.user_profile import UserProfile
from app.schemas.profile import ProfileSchema, TailorResumeRequest
from app.services import llm
from app.services import latex as latex_service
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


async def extract_document_text(file: UploadFile) -> dict:
    """Extract plain text from an uploaded document (used for job descriptions)."""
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
        raise HTTPException(status_code=400, detail="No readable text found in that file.")

    return {
        "text": text,
        "filename": sanitize_text(os.path.basename(file.filename or ""))[:255],
    }


def compile_resume_latex(latex: str) -> Response:
    """Compile LaTeX to PDF and return it inline for the live preview."""
    latex = sanitize_text(latex or "")
    if not latex.strip():
        raise HTTPException(status_code=400, detail="LaTeX source is empty.")

    pdf_bytes, error = latex_service.compile_latex_to_pdf(latex)
    if not pdf_bytes:
        raise HTTPException(
            status_code=422,
            detail={"message": "LaTeX failed to compile.", "log": (error or "")[:6000]},
        )

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": 'inline; filename="resume_preview.pdf"',
            "Cache-Control": "no-store",
        },
    )


def preview_resume_latex(latex: str) -> dict:
    """Render LaTeX to read-only PNG page images for the live preview."""
    latex = sanitize_text(latex or "")
    if not latex.strip():
        raise HTTPException(status_code=400, detail="LaTeX source is empty.")

    pdf_bytes, error = latex_service.compile_latex_to_pdf(latex)
    if not pdf_bytes:
        raise HTTPException(
            status_code=422,
            detail={"message": "LaTeX failed to compile.", "log": (error or "")[:6000]},
        )

    try:
        pages = latex_service.render_pdf_pages(pdf_bytes)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not render the preview: {e}")

    return {
        "pages": [base64.b64encode(page).decode("ascii") for page in pages],
        "compile_error": "",
    }


def _score_value(value) -> int | None:
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def tailor_resume_to_jd(request: TailorResumeRequest, db: Session) -> dict:
    """Tailor the current resume to a pasted/uploaded job description (no save)."""
    profile = db.query(UserProfile).first()

    latex_template = sanitize_text(request.latex_template or "")
    if not latex_template.strip() and profile:
        latex_template = sanitize_text(profile.latex_template or "")
    if not latex_template.strip():
        raise HTTPException(
            status_code=400,
            detail="Add a LaTeX resume first, then tailor it to a job description.",
        )

    job_title = sanitize_text(request.job_title or "")[:200]
    company = sanitize_text(request.company or "")[:200]
    jd = sanitize_text(request.job_description or "")[:8000]
    if len(jd.strip()) < 40:
        raise HTTPException(
            status_code=400,
            detail="Paste or upload a job description (at least a few lines).",
        )

    resume_text = sanitize_text(profile.resume_text or "") if profile else ""

    missing_keywords = ""
    if resume_text:
        try:
            current_match = llm.analyze_resume_match(jd, resume_text)
            missing_keywords = str(current_match.get("missing_keywords", "") or "")
        except Exception as e:
            print(f"Pre-tailor match analysis failed: {e}")

    try:
        tailored = llm.tailor_latex_resume(
            latex_template=latex_template,
            job_title=job_title,
            company=company,
            job_description=jd,
            resume_text=resume_text,
            missing_keywords=missing_keywords,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI tailoring failed: {e}")

    if not tailored.strip():
        raise HTTPException(status_code=502, detail="AI tailoring returned an empty resume.")

    # Score the tailored resume and, when weak, run a second pass on the gaps.
    ats_score: int | None = None
    ats_missing = ""
    try:
        match = llm.analyze_resume_match(jd, tailored)
        ats_score = _score_value(match.get("score"))
        ats_missing = str(match.get("missing_keywords", "") or "")

        if ats_score is not None and ats_score < 70 and ats_missing:
            try:
                tailored2 = llm.tailor_latex_resume(
                    latex_template=tailored,
                    job_title=job_title,
                    company=company,
                    job_description=jd,
                    resume_text=resume_text,
                    missing_keywords=ats_missing,
                )
                match2 = llm.analyze_resume_match(jd, tailored2)
                score2 = _score_value(match2.get("score"))
                if score2 is not None and score2 >= ats_score:
                    tailored = tailored2
                    ats_score = score2
                    ats_missing = str(match2.get("missing_keywords", "") or "")
            except Exception as e:
                print(f"Second-pass tailoring failed, keeping first pass: {e}")
    except Exception as e:
        print(f"ATS re-score failed: {e}")

    return {
        "latex_template": tailored,
        "ats_score": ats_score,
        "ats_missing": ats_missing,
        "compile_error": "",
    }
