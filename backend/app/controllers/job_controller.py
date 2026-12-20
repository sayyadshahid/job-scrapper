from datetime import datetime, timezone

import requests
from bs4 import BeautifulSoup
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.job import Job
from app.models.user_profile import UserProfile
from app.schemas.job import JobTrackingUpdate, SaveJobsRequest
from app.schemas.scraper import ScrapeRequest
from app.services import llm, scraper
from app.services.latex import compile_latex_to_pdf, safe_filename
from app.services.linkedin_profiles import search_linkedin_profiles
from app.core.utils import sanitize_text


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


def scrape_jobs(request: ScrapeRequest):
    try:
        return scraper.scrape_jobs(request)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


def list_jobs(db: Session, status: str | None = None) -> list[Job]:
    query = db.query(Job)
    if status:
        query = query.filter(Job.status == status)
    return query.order_by(Job.created_at.desc()).all()


def delete_job(job_id: int, db: Session) -> dict:
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    db.delete(job)
    db.commit()
    return {"deleted": True, "id": job_id}


def delete_session(session_name: str, db: Session) -> dict:
    name = (session_name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Session name is required")
    q = db.query(Job).filter(Job.session_name == name)
    count = q.count()
    if count == 0:
        raise HTTPException(status_code=404, detail="Session not found")
    q.delete(synchronize_session=False)
    db.commit()
    return {"deleted": True, "session_name": name, "count": count}


def rename_session(old_name: str, new_name: str, db: Session) -> dict:
    old = (old_name or "").strip()
    new = sanitize_text(new_name or "").strip()
    if not old:
        raise HTTPException(status_code=400, detail="Session name is required")
    if not new:
        raise HTTPException(status_code=400, detail="New session name is required")
    if old == new:
        return {"renamed": True, "old_name": old, "new_name": new, "count": 0}
    exists = db.query(Job).filter(Job.session_name == old).first()
    if not exists:
        raise HTTPException(status_code=404, detail="Session not found")
    q = db.query(Job).filter(Job.session_name == old)
    count = q.count()
    q.update({Job.session_name: new}, synchronize_session=False)
    db.commit()
    return {"renamed": True, "old_name": old, "new_name": new, "count": count}


def save_jobs(request: SaveJobsRequest, db: Session) -> list[Job]:
    saved_jobs: list[Job] = []
    profile = db.query(UserProfile).first()
    resume_text = profile.resume_text if profile and profile.resume_text else ""

    for job_data in request.jobs:
        job_data.session_name = request.session_name
        if not job_data.status:
            job_data.status = "saved"

        if not request.skip_enrichment:
            if job_data.application_link and job_data.application_link.startswith("http"):
                try:
                    contact_data = scraper.scrape_contact_info(job_data.application_link, job_data.company)
                    job_data.contact_email = contact_data.get("email")
                    job_data.contact_phone = contact_data.get("phone")
                    job_data.contact_website = contact_data.get("website")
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

        if resume_text and job_data.description and job_data.match_score is None:
            try:
                match_results = llm.analyze_resume_match(job_data.description, resume_text)
                job_data.match_score = match_results.get("score")
                job_data.missing_keywords = match_results.get("missing_keywords")
            except Exception as e:
                print(f"Failed to analyze match for {job_data.title}: {e}")

        db_job = Job(**job_data.model_dump())
        db.add(db_job)
        db.commit()
        db.refresh(db_job)
        saved_jobs.append(db_job)

    return saved_jobs


def update_job_tracking(job_id: int, request: JobTrackingUpdate, db: Session) -> Job:
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    updates = request.model_dump(exclude_unset=True)
    if not updates:
        return job

    now = datetime.now(timezone.utc)
    for key, value in updates.items():
        if key == "notes":
            value = sanitize_text(value)
        setattr(job, key, value)

    if "status" in updates:
        job.status_updated_at = now
        if updates["status"] == "applied" and not job.applied_at:
            job.applied_at = now
    if not job.last_contacted_at and updates.get("status") == "applied":
        job.last_contacted_at = now

    db.commit()
    db.refresh(job)
    return job


def draft_email(job_id: int, db: Session) -> dict:
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    profile = db.query(UserProfile).first()
    resume_text = profile.resume_text if profile and profile.resume_text else ""
    if not resume_text:
        raise HTTPException(status_code=400, detail="Please add your resume in the Profile tab first.")

    draft = llm.generate_cold_email(job.description or "", resume_text, job.contact_info or "")
    return {"email_draft": draft}


def search_company_linkedin_profiles(job_id: int, db: Session) -> dict:
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    company = sanitize_text(job.company or "").strip()
    if not company:
        raise HTTPException(status_code=400, detail="This saved job has no company name to search.")

    # Use role as context only (helps relevance), but company is the anchor.
    role = sanitize_text(job.title or "").strip()
    location = sanitize_text(job.location or "").strip()
    try:
        profiles = search_linkedin_profiles(company=company, role=role, location=location, limit=5)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"LinkedIn profile search failed: {e}")

    return {
        "job_id": job.id,
        "company": company,
        "role": role,
        "location": location,
        "profiles": profiles,
    }


def tailor_resume(job_id: int, db: Session) -> tuple[bytes, str, dict[str, str]]:
    """Return (content, media_type, headers) for the tailored resume download."""
    job = db.query(Job).filter(Job.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    profile = db.query(UserProfile).first()
    latex_template = sanitize_text(profile.latex_template or "") if profile else ""
    if not latex_template.strip():
        raise HTTPException(status_code=400, detail="Add your LaTeX resume template in the Profile tab and save it first.")

    jd = sanitize_text(job.description or "")
    if len(jd) < 600 and job.application_link and job.application_link.startswith("http"):
        fetched = sanitize_text(_fetch_full_job_description(job.application_link))
        if len(fetched) > len(jd):
            jd = fetched
    jd = jd[:8000]
    if len(jd.strip()) < 40:
        raise HTTPException(status_code=400, detail="No usable job description found for this job.")

    resume_text = sanitize_text(profile.resume_text or "") if profile else ""

    missing_keywords = sanitize_text(job.missing_keywords or "")
    if not missing_keywords and resume_text:
        try:
            current_match = llm.analyze_resume_match(jd, resume_text)
            missing_keywords = sanitize_text(str(current_match.get("missing_keywords", "") or ""))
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

    pdf_bytes, compile_error = compile_latex_to_pdf(tailored)

    title_part = safe_filename(job.title or "")
    company_part = safe_filename(job.company or "", 25)
    name_part = safe_filename(profile.full_name or "", 30) if profile and profile.full_name else ""
    name_parts = [part for part in (name_part, title_part, company_part) if part and part != "resume"]
    filename_base = "_".join(name_parts) or "tailored_resume"

    headers = {
        "Content-Disposition": f'attachment; filename="{filename_base}.pdf"' if pdf_bytes else f'attachment; filename="{filename_base}.tex"',
        "X-ATS-Score": ats_score,
        "X-ATS-Missing": (ats_missing[:500]).replace("\n", " "),
        "Access-Control-Expose-Headers": "Content-Disposition, X-ATS-Score, X-ATS-Missing, X-Compile-Error",
    }
    if compile_error:
        headers["X-Compile-Error"] = (compile_error[:500]).replace("\n", " ")

    if pdf_bytes:
        return pdf_bytes, "application/pdf", headers
    return tailored.encode("utf-8"), "application/x-tex", headers
