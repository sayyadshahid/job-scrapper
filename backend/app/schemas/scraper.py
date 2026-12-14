from typing import Optional

from pydantic import BaseModel


class ScrapeRequest(BaseModel):
    location: str
    role: str
    skills: str
    target_site: str
    work_model: Optional[str] = "Any"
    date_posted: Optional[str] = "Any"
    experience_level: Optional[str] = "Any"
    job_type: Optional[str] = "Any"
    exclude_keywords: Optional[str] = ""
    min_salary: Optional[str] = ""
    visa_relocation: Optional[bool] = False
    company_size: Optional[str] = "Any"
    clearance: Optional[str] = "None"
    easy_apply: Optional[bool] = False
    strict_date_filter: Optional[bool] = False


class PureScraperRequest(BaseModel):
    keywords: list[str]
    location: str = ""
    remote_only: bool = False
    platforms: list[str] = []
    max_results: int = 50
    date_posted: str = "Any"


class PureScraperResponse(BaseModel):
    jobs: list[dict]
    total: int
    platforms_scraped: list[str]
    duration_seconds: float
    errors: list[str]
