from fastapi import APIRouter

from app.controllers import pure_scraper_controller
from app.schemas.scraper import PureScraperRequest, PureScraperResponse

router = APIRouter(prefix="/api/pure-scraper", tags=["pure-scraper"])


@router.post("/scrape", response_model=PureScraperResponse)
async def scrape_pure(request: PureScraperRequest):
    return await pure_scraper_controller.run_pure_scrape(request)


@router.get("/platforms")
async def get_platforms():
    return pure_scraper_controller.list_pure_scraper_platforms()
