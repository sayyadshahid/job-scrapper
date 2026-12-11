import io
import os
import re
import shutil
import subprocess
import tempfile

import requests
from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import Response
from sqlalchemy.orm import Session
from typing import List

from app.models import base as models
from app.schemas import base as schemas
from app.services import scraper
from app.services import llm
from app.core.database import engine, get_db

router = APIRouter()


def _sanitize_text(value):
    """Strip NUL and other control characters that Postgres text/JSON rejects."""
    if isinstance(value, str):
        return "".join(
            ch for ch in value
            if ch in ("\n", "\r", "\t") or ord(ch) >= 32
        )
    return value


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


def _fetch_full_job_description(url: str) -> str:
    """Fetch and clean the full job description text from a job detail page."""
    try:
        headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
        resp = requests.get(url, headers=headers, timeout=15)
        resp.raise_for_status()
        soup = BeautifulSoup(resp.text, "html.parser")
        for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "svg"]):
            tag.decompose()
        main = soup.find("main") or soup.find("article") or soup.body or soup
        return main.get_text(" ", strip=True)
    except Exception as e:
        print(f"Failed to fetch full JD from {url}: {e}")
        return ""


def _compile_latex_to_pdf(latex: str) -> tuple[bytes | None, str]:
    """Compile a LaTeX document to PDF in an isolated temp dir (no shell escape)."""
    workdir = tempfile.mkdtemp(prefix="resume_")
    try:
        with open(os.path.join(workdir, "tailored_resume.tex"), "w", encoding="utf-8") as f:
            f.write(latex)

        error = ""
        # Run twice so internal references/links resolve.
        for _ in range(2):
            proc = subprocess.run(
                [
                    "pdflatex",
                    "-no-shell-escape",
                    "-interaction=nonstopmode",
                    "-halt-on-error",
                    "tailored_resume.tex",
                ],
                cwd=workdir,
                capture_output=True,
                text=True,
                timeout=120,
            )
            if proc.returncode != 0:
                error = (proc.stdout or "") + "\n" + (proc.stderr or "")
                break

        pdf_path = os.path.join(workdir, "tailored_resume.pdf")
        if os.path.exists(pdf_path):
            with open(pdf_path, "rb") as f:
                return f.read(), ""
        return None, error.strip() or "pdflatex did not produce a PDF."
    except subprocess.TimeoutExpired:
        return None, "LaTeX compilation timed out."
    except FileNotFoundError:
        return None, "pdflatex is not installed on the server."
    except Exception as e:
        return None, str(e)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def _safe_filename(text: str, limit: int = 40) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", text or "").strip("_")
    return cleaned[:limit] or "resume"

@router.get("/")
def read_root():
    return {"message": "Welcome to Job Scraper API"}

@router.post("/api/jobs/scrape", response_model=List[schemas.JobSchema])
def scrape_jobs_endpoint(request: schemas.ScrapeRequest):
    try:
        jobs = scraper.scrape_jobs(request)
        return jobs
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/api/profile", response_model=schemas.ProfileSchema)
def get_profile(db: Session = Depends(get_db)):
    profile = db.query(models.UserProfile).first()
    if not profile:
        return schemas.ProfileSchema()
    return schemas.ProfileSchema(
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

@router.post("/api/profile")
def save_profile(request: schemas.ProfileSchema, db: Session = Depends(get_db)):
    profile = db.query(models.UserProfile).first()
    data = {key: _sanitize_text(value) for key, value in request.model_dump().items()}
    if profile:
        for key, value in data.items():
            setattr(profile, key, value)
    else:
        profile = models.UserProfile(**data)
        db.add(profile)
    db.commit()
    return {"status": "success"}

@router.post("/api/profile/parse", response_model=schemas.ResumeParseResponse)
def parse_resume(request: schemas.ResumeParseRequest):
    try:
        result = llm.parse_resume(_sanitize_text(request.resume_text))
        return schemas.ResumeParseResponse(**result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/api/profile/parse-file", response_model=schemas.ResumeParseFileResponse)
async def parse_resume_file(file: UploadFile = File(...)):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        text = _extract_text_from_file(file.filename or "", content)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not read the file: {e}")

    text = _sanitize_text(text)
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
    return schemas.ResumeParseFileResponse(**result)

@router.post("/api/jobs/save", response_model=List[schemas.JobResponse])
def save_jobs(request: schemas.SaveJobsRequest, db: Session = Depends(get_db)):
    saved_jobs = []

    # Check if we have a resume for scoring
    profile = db.query(models.UserProfile).first()
    resume_text = profile.resume_text if profile and profile.resume_text else ""

    for job_data in request.jobs:
        job_data.session_name = request.session_name

        if not request.skip_enrichment:
            # Scrape Contact Info
            if job_data.application_link and job_data.application_link.startswith("http"):
                try:
                    contact_data = scraper.scrape_contact_info(job_data.application_link, job_data.company)
                    job_data.contact_email = contact_data.get("email")
                    job_data.contact_phone = contact_data.get("phone")
                    job_data.contact_website = contact_data.get("website")
                    # Construct fallback text for contact_info column for backwards compatibility
                    info_parts = []
                    if job_data.contact_email:
                        info_parts.append(f"Email: {job_data.contact_email}")
                    if job_data.contact_phone:
                        info_parts.append(f"Phone: {job_data.contact_phone}")
                    if job_data.contact_website:
                        info_parts.append(f"Website: {job_data.contact_website}")
                    job_data.contact_info = "\n".join(info_parts) if info_parts else "No contact information available."
                except Exception as e:
                    print(f"Failed to scrape contact info for {job_data.application_link}: {e}")

        # Analyze Match (runs even when contact scraping is skipped)
        if resume_text and job_data.description and job_data.match_score is None:
            try:
                match_results = llm.analyze_resume_match(job_data.description, resume_text)
                job_data.match_score = match_results.get("score")
                job_data.missing_keywords = match_results.get("missing_keywords")
            except Exception as e:
                print(f"Failed to analyze match for {job_data.title}: {e}")

        db_job = models.Job(**job_data.model_dump())
        db.add(db_job)
        db.commit()
        db.refresh(db_job)
        saved_jobs.append(db_job)
    return saved_jobs

@router.post("/api/jobs/{job_id}/draft-email", response_model=schemas.EmailDraftResponse)
def draft_email(job_id: int, db: Session = Depends(get_db)):
    job = db.query(models.Job).filter(models.Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
        
    profile = db.query(models.UserProfile).first()
    resume_text = profile.resume_text if profile and profile.resume_text else ""
    
    if not resume_text:
        raise HTTPException(status_code=400, detail="Please add your resume in the Profile tab first.")
        
    draft = llm.generate_cold_email(job.description or "", resume_text, job.contact_info or "")
    return {"email_draft": draft}

@router.get("/api/jobs", response_model=List[schemas.JobResponse])
def get_saved_jobs(db: Session = Depends(get_db)):
    return db.query(models.Job).order_by(models.Job.created_at.desc()).all()


@router.post("/api/jobs/{job_id}/tailor-resume")
def tailor_resume(job_id: int, db: Session = Depends(get_db)):
    """Tailor the stored LaTeX resume to this job's JD and return a PDF download.

    Runs only when called (i.e. when the user clicks the download/tailor button).
    Falls back to returning the tailored .tex when compilation fails.
    """
    job = db.query(models.Job).filter(models.Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    profile = db.query(models.UserProfile).first()
    latex_template = _sanitize_text(profile.latex_template or "") if profile else ""
    if not latex_template.strip():
        raise HTTPException(
            status_code=400,
            detail="Add your LaTeX resume template in the Profile tab and save it first.",
        )

    # Prefer the stored description; if it is only a short snippet, fetch the
    # full job description from the application page.
    jd = _sanitize_text(job.description or "")
    if len(jd) < 600 and job.application_link and job.application_link.startswith("http"):
        fetched = _sanitize_text(_fetch_full_job_description(job.application_link))
        if len(fetched) > len(jd):
            jd = fetched
    jd = jd[:8000]
    if len(jd.strip()) < 40:
        raise HTTPException(status_code=400, detail="No usable job description found for this job.")

    resume_text = _sanitize_text(profile.resume_text or "") if profile else ""

    missing_keywords = _sanitize_text(job.missing_keywords or "")
    if not missing_keywords and resume_text:
        try:
            current_match = llm.analyze_resume_match(jd, resume_text)
            missing_keywords = _sanitize_text(str(current_match.get("missing_keywords", "") or ""))
            if job.match_score is None and current_match.get("score") is not None:
                job.match_score = current_match.get("score")
                job.missing_keywords = missing_keywords
                db.commit()
        except Exception as e:
            print(f"Pre-tailor match analysis failed: {e}")

    try:
        tailored = llm.tailor_latex_resume(
            latex_template=latex_template,
            job_title=job.title or "",
            company=job.company or "",
            job_description=jd,
            resume_text=resume_text,
            missing_keywords=missing_keywords,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"AI tailoring failed: {e}")

    # Re-score the tailored resume against the JD (best effort).
    ats_score, ats_missing = "", ""
    try:
        match = llm.analyze_resume_match(jd, tailored)
        ats_score = str(match.get("score", ""))
        ats_missing = str(match.get("missing_keywords", ""))

        # Second pass if the result is still weak: re-tailor using the remaining gaps.
        try:
            score_num = int(float(ats_score)) if ats_score != "" else 0
        except Exception:
            score_num = 0
        if score_num < 70 and ats_missing:
            try:
                tailored2 = llm.tailor_latex_resume(
                    latex_template=tailored,
                    job_title=job.title or "",
                    company=job.company or "",
                    job_description=jd,
                    resume_text=resume_text,
                    missing_keywords=ats_missing,
                )
                match2 = llm.analyze_resume_match(jd, tailored2)
                score2 = int(round(float(match2.get("score", 0) or 0)))
                if score2 >= score_num:
                    tailored = tailored2
                    ats_score = str(score2)
                    ats_missing = str(match2.get("missing_keywords", "") or "")
            except Exception as e:
                print(f"Second-pass tailoring failed, keeping first pass: {e}")
    except Exception as e:
        print(f"ATS re-score failed: {e}")

    title_part = _safe_filename(job.title or "")
    company_part = _safe_filename(job.company or "", 25)
    base_name = f"Shahid_Sayyad_{title_part}" + (f"_{company_part}" if company_part else "")

    pdf_bytes, compile_error = _compile_latex_to_pdf(tailored)

    headers = {
        "X-ATS-Score": ats_score,
        "X-ATS-Missing": ats_missing[:500],
        "Access-Control-Expose-Headers": "Content-Disposition, X-ATS-Score, X-ATS-Missing, X-Compile-Error",
    }

    if pdf_bytes:
        headers["Content-Disposition"] = f'attachment; filename="{base_name}.pdf"'
        return Response(content=pdf_bytes, media_type="application/pdf", headers=headers)

    # Compilation failed: return the tailored LaTeX so nothing is lost.
    headers["Content-Disposition"] = f'attachment; filename="{base_name}.tex"'
    headers["X-Compile-Error"] = (compile_error or "LaTeX compilation failed.")[:800]
    return Response(content=tailored.encode("utf-8"), media_type="application/x-tex", headers=headers)
