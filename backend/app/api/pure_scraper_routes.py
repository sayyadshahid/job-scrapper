import time
import logging

from fastapi import APIRouter
from pydantic import BaseModel

from app.services.pure_scraper import PureScraper
from app.services.scraper import parse_posted_time_to_days

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/pure-scraper", tags=["pure-scraper"])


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


@router.post("/scrape", response_model=PureScraperResponse)
async def scrape_pure(request: PureScraperRequest):
    start = time.time()
    scraper = PureScraper(
        keywords=request.keywords,
        location=request.location,
        remote_only=request.remote_only,
    )
    platform_list = request.platforms if request.platforms else None
    jobs, errors = await scraper.scrape_all(platforms=platform_list)

    if request.date_posted and request.date_posted != "Any":
        max_days = {
            "Past 12 hours": 0.5,
            "Past 24 hours": 1,
            "Past week": 7,
            "Past month": 30,
        }.get(request.date_posted)
        if max_days is None:
            dp = request.date_posted.lower()
            if "12 hour" in dp:
                max_days = 0.5
            elif "24 hour" in dp:
                max_days = 1.0
            elif "week" in dp:
                max_days = 7.0
            elif "month" in dp:
                max_days = 30.0
        if max_days is not None:
            filtered = []
            for j in jobs:
                days = parse_posted_time_to_days(j.get("posted_date", ""))
                if days >= 999.0 or days <= max_days:
                    filtered.append(j)  # keep unknown-date jobs (common for DDG results)
            jobs = filtered

    jobs.sort(key=lambda j: j.get("posted_date", ""), reverse=True)
    jobs = jobs[: request.max_results]

    platforms_used = list(set(j.get("platform", "") for j in jobs if j.get("platform")))
    if not platforms_used:
        # Show what was attempted when no jobs were found.
        if request.platforms:
            platforms_used = request.platforms
        else:
            platforms_used = [p["name"] for p in scraper.supported_platforms]

    return PureScraperResponse(
        jobs=jobs,
        total=len(jobs),
        platforms_scraped=platforms_used,
        duration_seconds=round(time.time() - start, 2),
        errors=errors,
    )


@router.get("/platforms")
async def get_platforms():
    scraper = PureScraper(keywords=[""])
    return {"platforms": scraper.supported_platforms}
