import os
import re
import urllib.parse
from urllib.parse import quote
from datetime import datetime, timezone
import concurrent.futures
from concurrent.futures import ThreadPoolExecutor, TimeoutError
import logging
import html
import time

import requests
from bs4 import BeautifulSoup
import feedparser
from ddgs import DDGS

from app.schemas import base as schemas
from app.services.job_filters import is_valid_individual_job
from scrapegraphai.graphs import SmartScraperGraph, SearchGraph
from scrapegraphai.docloaders import ChromiumLoader
from scrapegraphai.utils.cleanup_html import minify_html

logger = logging.getLogger(__name__)

def pre_filter_html(html_content: str, target_site: str) -> str:
    soup = BeautifulSoup(html_content, "html.parser")
    
    # 1. Decompose scripts, styles, head, headers, footers, navs
    for tag in soup(["script", "style", "noscript", "iframe", "head", "header", "footer", "nav"]):
        tag.decompose()
        
    # 2. Try to find listing container based on target site
    container = None
    target_site = target_site.lower()
    
    if "linkedin" in target_site:
        container = (soup.find("ul", class_=re.compile("jobs-search__results-list")) or 
                     soup.find("section", class_="two-column-layout") or
                     soup.find("div", class_="jobs-search-results-list"))
    elif "naukri" in target_site:
        container = (soup.find("div", class_=re.compile("srp-container")) or 
                     soup.find("div", class_=re.compile("list")) or
                     soup.find("div", id="listContainer"))
    elif "indeed" in target_site:
        container = (soup.find("div", id="mosaic-provider-jobcards") or 
                     soup.find("ul", class_=re.compile("css-")) or
                     soup.find("td", class_=re.compile("resultContent")))
    elif "glassdoor" in target_site:
        container = (soup.find("ul", class_=re.compile("JobsList_jobsList")) or
                     soup.find("div", id="MainCol") or
                     soup.find("ul", attrs={"data-test": "job-listings"}))
    elif "internshala" in target_site:
        container = (soup.find("div", id="internship_list_container") or
                     soup.find("div", class_="internship_list_container"))
    elif "shine" in target_site:
        container = (soup.find("div", class_="job-search-results") or
                     soup.find("div", class_=re.compile("search_results")))
    elif "timesjobs" in target_site:
        container = (soup.find("ul", class_="new-joblist") or
                     soup.find("div", class_="job-bx"))
    elif "foundit" in target_site:
        container = (soup.find("div", class_="srpResultCard") or
                     soup.find("div", class_="cardContainer"))
    elif "workindia" in target_site:
        container = soup.find("div", class_=re.compile("job-list"))
    elif "unstop" in target_site:
        container = soup.find("div", class_=re.compile("opportunity-list"))
    elif "wellfound" in target_site:
        container = soup.find("div", class_=re.compile("jobs-list"))
    elif "seek" in target_site:
        container = soup.find("div", attrs={"data-automation": "searchResults"})
    elif "stepstone" in target_site:
        container = soup.find("article", attrs={"data-genesis-element": "BASE"})
    elif "totaljobs" in target_site:
        container = (soup.find("article", class_=re.compile("job-card")) or
                     soup.find("div", class_=re.compile("job-cardstyle")))
    elif "jobstreet" in target_site:
        container = soup.find("div", attrs={"data-search-sol-meta": True})
    elif "eurojobs" in target_site:
        container = (soup.find("div", class_=re.compile("job-result")) or
                     soup.find("ul", class_=re.compile("job-list")))

    if container:
        target_element = container
    else:
        logger.warning(f"[{target_site}] No listing container found during HTML pre-filtering. Falling back to body/main/root element.")
        target_element = soup.find("main") or soup.find("body") or soup
        
    # 3. Strip all attributes except href on <a> tags (optimized to operate on Element directly)
    for tag in target_element.find_all(True):
        attrs_to_keep = {}
        if tag.name == "a" and "href" in tag.attrs:
            attrs_to_keep["href"] = tag.attrs["href"]
        tag.attrs = attrs_to_keep
        
    return minify_html(str(target_element))

def truncate_words(text: str, limit: int = 15) -> str:
    if not text:
        return ""
    try:
        clean_text = BeautifulSoup(text, "html.parser").get_text()
    except Exception:
        clean_text = text
    words = clean_text.split()
    if len(words) > limit:
        return " ".join(words[:limit]) + "..."
    return " ".join(words)


def fetch_job_description_text(url: str, limit: int = 12000) -> str:
    """Best-effort fetch of a job page's main text for full-description display."""
    if not url or not str(url).startswith("http"):
        return ""
    try:
        headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
        resp = requests.get(url, headers=headers, timeout=10)
        resp.raise_for_status()
        soup = BeautifulSoup(resp.text, "html.parser")
        for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "svg", "aside"]):
            tag.decompose()
        main = soup.find("main") or soup.find("article") or soup.find("body") or soup
        text = main.get_text("\n", strip=True)
        text = re.sub(r"\n{3,}", "\n\n", text)
        return text[:limit]
    except Exception:
        return ""


def enrich_job_descriptions(jobs: list, max_jobs: int = 40) -> list:
    """Fill in full descriptions by fetching job pages when scraped descriptions are short."""
    def _fill(job):
        url = job.get("application_link") or job.get("url") or ""
        existing = str(job.get("description") or "")
        if len(existing) >= 500 or not url:
            return
        full = fetch_job_description_text(url)
        if len(full) > len(existing):
            job["description"] = full

    targets = [j for j in jobs[:max_jobs] if len(str(j.get("description") or "")) < 500 and (j.get("application_link") or j.get("url"))]
    if not targets:
        return jobs
    with ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(_fill, targets))
    return jobs

def parse_posted_time_to_days(posted_time_str: str) -> float:
    if not posted_time_str:
        return 999.0  # Assumed old if missing and filtering is active
        
    s = str(posted_time_str).lower().strip()
    
    # Try ISO formats
    try:
        cleaned_iso = s.replace("z", "+00:00")
        dt = datetime.fromisoformat(cleaned_iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        delta = now - dt
        return max(0.0, delta.total_seconds() / 86400.0)
    except Exception:
        pass

    for fmt in ("%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%a, %d %b %Y %H:%M:%S %Z", "%a, %d %b %Y %H:%M:%S %z"):
        try:
            dt = datetime.strptime(s, fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            now = datetime.now(timezone.utc)
            delta = now - dt
            return max(0.0, delta.total_seconds() / 86400.0)
        except Exception:
            continue
            
    # Try timestamp
    try:
        if s.isdigit() and len(s) >= 10:
            ts = float(s)
            dt = datetime.fromtimestamp(ts, timezone.utc)
            now = datetime.now(timezone.utc)
            delta = now - dt
            return max(0.0, delta.total_seconds() / 86400.0)
    except Exception:
        pass
        
    # Check for relative keywords
    if any(k in s for k in ["today", "minute", "second", "now", "just now"]):
        return 0.0
    if "hour" in s:
        numbers = [int(n) for n in re.findall(r'\d+', s)]
        if numbers:
            return max(0.0, numbers[0] / 24.0)
        return 0.0
    if "yesterday" in s:
        return 1.0
        
    # Extract digits
    numbers = [int(n) for n in re.findall(r'\d+', s)]
    if not numbers:
        if "week" in s:
            return 7.0
        if "month" in s:
            return 30.0
        return 999.0
        
    num = numbers[0]
    if re.search(r'\b\d+\s*m\b', s):
        return 0.0
    if "day" in s or re.search(r'\b\d+\s*d\b', s):
        return float(num)
    if "week" in s or re.search(r'\b\d+\s*w\b', s):
        return float(num * 7)
    if "month" in s or re.search(r'\b\d+\s*mo\b', s) or re.search(r'\b\d+\s*month\b', s):
        return float(num * 30)
    if "year" in s or re.search(r'\b\d+\s*y\b', s):
        return float(num * 365)
        
    return 999.0

def filter_jobs_by_date(jobs: list, date_posted: str, strict_date_filter: bool = False) -> list:
    if not date_posted or date_posted == "Any":
        return jobs
        
    filtered = []
    max_days = 999.0
    dp = date_posted.lower()
    if "12 hour" in dp:
        max_days = 0.5
    elif "24 hour" in dp:
        max_days = 1.0
    elif "week" in dp:
        max_days = 7.0
    elif "month" in dp:
        max_days = 30.0
        
    for job in jobs:
        posted_time = job.get("posted_time")
        if not posted_time:
            if strict_date_filter:
                continue
            else:
                filtered.append(job)
                continue
            
        days = parse_posted_time_to_days(str(posted_time))
        if days <= max_days:
            filtered.append(job)
            
    return filtered

def fetch_api_jobs(platform: str, req: schemas.ScrapeRequest) -> list:
    role_q = quote(req.role, safe='')
    jobs = []
    
    try:
        if platform == "remotive":
            # Increase limit to 100 to gather enough jobs for filtering
            url = f"https://remotive.com/api/remote-jobs?search={role_q}&limit=100"
            headers = {"User-Agent": "Mozilla/5.0"}
            response = requests.get(url, headers=headers, timeout=10)
            response.raise_for_status()
            if len(response.content) > 5_000_000:
                raise ValueError("Response too large")
            data = response.json()
            raw_jobs = data.get("jobs", [])
            for r in raw_jobs:
                pub_date = r.get("publication_date")
                posted_time_str = str(pub_date) if pub_date is not None else None
                jobs.append({
                    "title": r.get("title"),
                    "company": r.get("company_name"),
                    "location": r.get("candidate_required_location") or "Remote",
                    "salary": r.get("salary"),
                    "description": r.get("description", ""),
                    "application_link": r.get("url"),
                    "posted_time": posted_time_str,
                    "source": platform,
                })
                
        elif platform == "arbeitnow":
            # Paginate up to 3 pages until at least 10 filtered jobs are retrieved
            for page in range(1, 4):
                url = f"https://www.arbeitnow.com/api/job-board-api?search={role_q}&page={page}"
                headers = {"User-Agent": "Mozilla/5.0"}
                response = requests.get(url, headers=headers, timeout=10)
                response.raise_for_status()
                if len(response.content) > 5_000_000:
                    raise ValueError("Response too large")
                data = response.json()
                raw_jobs = data.get("data", [])
                if not raw_jobs:
                    break
                for r in raw_jobs:
                    created_at = r.get("created_at")
                    posted_time_str = str(created_at) if created_at is not None else None
                    jobs.append({
                        "title": r.get("title"),
                        "company": r.get("company_name"),
                        "location": r.get("location"),
                        "salary": None,
                        "description": r.get("description", ""),
                        "application_link": r.get("url"),
                        "posted_time": posted_time_str,
                        "source": platform,
                    })
                # Check if we have 10 matching jobs
                temp_filtered = filter_jobs_by_date(jobs, req.date_posted, req.strict_date_filter)
                if len(temp_filtered) >= 10:
                    break
                
        elif platform == "jobicy":
            # Dynamic job category based on req.role
            role_cat = quote(req.role.lower().replace(' ', '-'), safe='')
            url = f"https://jobicy.com/?feed=job_feed&job_categories={role_cat}&search_region=india"
            feed = feedparser.parse(url)
            for entry in feed.entries:
                title = entry.get("title", "")
                summary = entry.get("summary", "")
                role_lower = req.role.lower()
                if role_lower in title.lower() or role_lower in summary.lower():
                    published = entry.get("published")
                    posted_time_str = str(published) if published is not None else None
                    jobs.append({
                        "title": title,
                        "company": entry.get("author"),
                        "location": "India (Remote/Hybrid)",
                        "salary": None,
                        "description": summary,
                        "application_link": entry.get("link"),
                        "posted_time": posted_time_str,
                        "source": platform,
                    })

        elif platform == "jobbank":
            loc_q = quote(req.location, safe='')
            url = f"https://jobbank.gc.ca/api/job-list?searchstring={role_q}&locationstring={loc_q}&sort=M&action=search"
            headers = {"User-Agent": "Mozilla/5.0"}
            response = requests.get(url, headers=headers, timeout=10)
            response.raise_for_status()
            soup = BeautifulSoup(response.text, "html.parser")
            for article in soup.find_all("article"):
                title_tag = article.find("span", class_="noctitle")
                title = title_tag.get_text(strip=True) if title_tag else None
                company_tag = article.find("li", class_="business")
                company = company_tag.get_text(strip=True) if company_tag else None
                loc_tag = article.find("li", class_="location")
                location = loc_tag.get_text(strip=True).replace("Location", "").strip() if loc_tag else None
                link_tag = article.find("a", href=True)
                link = f"https://jobbank.gc.ca{link_tag['href']}" if link_tag else None
                date_tag = article.find("li", class_="date")
                posted_time = date_tag.get_text(strip=True) if date_tag else None
                
                if title:
                    jobs.append({
                        "title": title,
                        "company": company,
                        "location": location,
                        "salary": None,
                        "description": "",
                        "application_link": link,
                        "posted_time": posted_time,
                        "source": platform,
                    })

        elif platform == "themuse":
            url = f"https://www.themuse.com/api/public/jobs?search={role_q}&page=1&per_page=50"
            headers = {"User-Agent": "Mozilla/5.0"}
            response = requests.get(url, headers=headers, timeout=10)
            response.raise_for_status()
            data = response.json()
            raw_jobs = data.get("results", [])
            for r in raw_jobs:
                locations = r.get("locations", [])
                location = locations[0].get("name") if locations else "Unknown"
                # Filter by req.location if provided
                req_loc_lower = req.location.lower()
                if req_loc_lower != "any" and req_loc_lower not in location.lower():
                    continue
                
                company = r.get("company", {}).get("name")
                refs = r.get("refs", {})
                link = refs.get("landing_page")
                posted_time_str = str(r.get("publication_date")) if r.get("publication_date") else None
                
                jobs.append({
                    "title": r.get("name"),
                    "company": company,
                    "location": location,
                    "salary": None,
                    "description": "",
                    "application_link": link,
                    "posted_time": posted_time_str,
                    "source": platform,
                })

        elif platform == "jobindex":
            url = f"https://www.jobindex.dk/jobsoegning.rss?q={role_q}&superjob=1"
            feed = feedparser.parse(url)
            for entry in feed.entries:
                title = entry.get("title", "")
                summary = entry.get("summary", "")
                published = entry.get("published")
                posted_time_str = str(published) if published is not None else None
                jobs.append({
                    "title": title,
                    "company": entry.get("author"),
                    "location": "Denmark (or specified)",
                    "salary": None,
                    "description": summary,
                    "application_link": entry.get("link"),
                    "posted_time": posted_time_str,
                    "source": platform,
                })

        elif platform == "remoteok":
            url = f"https://remoteok.com/api?tag={role_q}"
            headers = {"User-Agent": "Mozilla/5.0"}
            response = requests.get(url, headers=headers, timeout=10)
            response.raise_for_status()
            data = response.json()
            # Skip first element (legal notice)
            if data and len(data) > 0:
                raw_jobs = data[1:]
                for r in raw_jobs:
                    date_val = r.get("date")
                    posted_time_str = str(date_val) if date_val else None
                    jobs.append({
                        "title": r.get("position"),
                        "company": r.get("company"),
                        "location": r.get("location") or "Remote",
                        "salary": str(r.get("salary_max", "")) if r.get("salary_max") else None,
                        "description": r.get("description", ""),
                        "application_link": r.get("url"),
                        "posted_time": posted_time_str,
                        "source": platform,
                    })

        elif platform == "himalayas":
            url = f"https://himalayas.app/jobs/api?q={role_q}&limit=50"
            headers = {"User-Agent": "Mozilla/5.0"}
            response = requests.get(url, headers=headers, timeout=10)
            response.raise_for_status()
            data = response.json()
            raw_jobs = data.get("jobs", [])
            for r in raw_jobs:
                pub_val = r.get("publishedAt")
                posted_time_str = str(pub_val) if pub_val else None
                company = r.get("companyName")
                jobs.append({
                    "title": r.get("title"),
                    "company": company,
                    "location": r.get("location") or "Remote",
                    "salary": str(r.get("salary", "")) if r.get("salary") else None,
                    "description": r.get("description", ""),
                    "application_link": r.get("applicationLink"),
                    "posted_time": posted_time_str,
                    "source": platform,
                })
    except Exception as e:
        logger.error(f"Error fetching API jobs for {platform}: {e}", exc_info=True)
        raise
        
    return jobs

def scrape_jobs(req: schemas.ScrapeRequest):
    target_site = req.target_site.lower()
    
    if target_site == "all":
        all_jobs = []
        platforms = [
            "linkedin", "naukri", "indeed", "glassdoor",
            "internshala", "shine", "timesjobs", "foundit", "workindia",
            "unstop", "wellfound", "remotive", "arbeitnow", "jobicy",
            "jobbank", "themuse", "jobindex", "remoteok", "himalayas",
            "seek", "stepstone", "totaljobs", "jobstreet", "eurojobs"
        ]
        
        def scrape_single_platform(platform):
            platform_req = req.model_copy(update={"target_site": platform})
            try:
                return scrape_jobs(platform_req)
            except Exception as e:
                logger.error(f"Error scraping platform {platform} in parallel: {e}", exc_info=True)
                return []
                
        with ThreadPoolExecutor(max_workers=len(platforms)) as executor:
            try:
                results = executor.map(scrape_single_platform, platforms, timeout=120)
                while True:
                    try:
                        res = next(results)
                        all_jobs.extend(res)
                    except StopIteration:
                        break
                    except concurrent.futures.TimeoutError as te:
                        logger.warning(f"Parallel scraping hit the 120s timeout limit: {te}")
                        break
            except Exception as e:
                logger.error(f"Error during parallel scraping execution: {e}", exc_info=True)
        return all_jobs

    if target_site in ["remotive", "arbeitnow", "jobicy", "jobbank", "themuse", "jobindex", "remoteok", "himalayas"]:
        try:
            jobs = fetch_api_jobs(target_site, req)
            # Apply date filters
            jobs = filter_jobs_by_date(jobs, req.date_posted, req.strict_date_filter)
            # Keep full descriptions (UI can truncate for display)
            for job in jobs:
                if job.get('description'):
                    job['description'] = str(job['description'])[:12000]
            enrich_job_descriptions(jobs)
            return jobs
        except Exception as e:
            logger.error(f"Failed to fetch API jobs for {target_site}: {e}", exc_info=True)
            raise

    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key:
        raise ValueError("DEEPSEEK_API_KEY environment variable is not set. Please provide the DeepSeek API key.")

    # URL building parameters, URL-encoded safely to prevent parameter injection
    role_slug = quote(req.role.lower().replace(' ', '-'), safe='')
    loc_slug = quote(req.location.lower().replace(' ', '-'), safe='')
    role_q = quote(req.role, safe='')
    loc_q = quote(req.location, safe='')
    skills_q = quote(req.skills, safe='')

    accumulated_jobs = []
    is_search_fallback = target_site in ["indeed", "glassdoor", "naukri"]
    force_chromium = target_site in ["unstop", "wellfound", "jobstreet"]
    max_pages = 1 if is_search_fallback else 3

    for page_num in range(1, max_pages + 1):
        # Build URL dynamically based on page number
        if target_site == "linkedin":
            start = (page_num - 1) * 25
            url = f"https://www.linkedin.com/jobs/search?keywords={role_q}%20{skills_q}&location={loc_q}&start={start}"
        elif target_site == "naukri":
            if page_num == 1:
                url = f"https://www.naukri.com/{role_slug}-jobs-in-{loc_slug}?k={role_q}&l={loc_q}"
            else:
                url = f"https://www.naukri.com/{role_slug}-jobs-in-{loc_slug}-{page_num}?k={role_q}&l={loc_q}"
        elif target_site == "indeed":
            start = (page_num - 1) * 10
            url = f"https://in.indeed.com/jobs?q={role_q}+{skills_q}&l={loc_q}&start={start}"
        elif target_site == "glassdoor":
            url = f"https://www.glassdoor.com/Job/jobs.htm?sc.keyword={role_q}&locT=C&locId={loc_q}"
            if page_num > 1:
                url += f"&p={page_num}"
        elif target_site == "internshala":
            if page_num == 1:
                url = f"https://internshala.com/jobs/{role_slug}-jobs-in-{loc_slug}/"
            else:
                url = f"https://internshala.com/jobs/{role_slug}-jobs-in-{loc_slug}/page-{page_num}/"
        elif target_site == "shine":
            if page_num == 1:
                url = f"https://www.shine.com/job-search/{role_slug}-jobs-in-{loc_slug}/"
            else:
                url = f"https://www.shine.com/job-search/{role_slug}-jobs-in-{loc_slug}/?page={page_num}"
        elif target_site == "timesjobs":
            url = f"https://www.timesjobs.com/candidate/job-search.html?searchType=personalizedSearch&from=submit&txtKeywords={role_q}&txtLocation={loc_q}&sequence_no={page_num}&startPage=1"
        elif target_site == "foundit":
            start = (page_num - 1) * 15
            url = f"https://www.foundit.in/srp/results?query={role_q}&locations={loc_q}&start={start}"
        elif target_site == "workindia":
            city_part = f"jobs-in-{loc_slug}" if loc_slug and loc_slug.lower() != "any" else "jobs"
            url = f"https://www.workindia.in/{city_part}/?search={role_q}"
            if page_num > 1:
                url += f"&page={page_num}"
        elif target_site == "unstop":
            url = f"https://unstop.com/jobs?search={role_q}&location={loc_q}"
            if page_num > 1:
                url += f"&page={page_num}"
        elif target_site == "wellfound":
            url = f"https://wellfound.com/jobs?q={role_q}&l={loc_q}%2C+India"
            if page_num > 1:
                url += f"&page={page_num}"
        elif target_site == "seek":
            url = f"https://www.seek.com.au/{role_slug}-jobs/in-{loc_slug}?page={page_num}"
        elif target_site == "stepstone":
            url = f"https://www.stepstone.de/jobs/{role_slug}/in-{loc_slug}?page={page_num}"
        elif target_site == "totaljobs":
            url = f"https://www.totaljobs.com/jobs/{role_slug}/in-{loc_slug}?page={page_num}"
        elif target_site == "jobstreet":
            url = f"https://www.jobstreet.com.my/{role_slug}-jobs/in-{loc_slug}?page={page_num}"
        elif target_site == "eurojobs":
            url = f"https://www.eurojobs.com/search-results/?keywords={role_q}&location={loc_q}&page={page_num}"
        else:
            url = f"https://www.linkedin.com/jobs/search?keywords={role_q}%20{skills_q}&location={loc_q}"

        raw_html = ""

        # 1. Fetch raw HTML using hybrid method
        if is_search_fallback:
            logger.info(f"[{target_site}] Platform uses strong anti-bot shields. Initiating DuckDuckGo search fallback...")
            try:
                # Target individual job pages; never bulk/search/blog pages.
                role_q_ddg = req.role.strip()
                loc_q_ddg = (req.location or "").strip()
                if target_site == "naukri":
                    query = f"site:naukri.com/job-listings {role_q_ddg} {loc_q_ddg}".strip()
                elif target_site == "indeed":
                    query = f"site:indeed.com/viewjob {role_q_ddg} {loc_q_ddg}".strip()
                elif target_site == "glassdoor":
                    query = f"site:glassdoor.com/job-listing {role_q_ddg} {loc_q_ddg}".strip()
                else:
                    query = f"site:{target_site}.com {role_q_ddg} {loc_q_ddg} job".strip()

                with DDGS() as ddgs:
                    search_results = list(ddgs.text(query, max_results=80))

                pseudo_html_parts = []
                for r in search_results:
                    title_raw = r.get("title", "") or ""
                    link_raw = r.get("href", "") or r.get("link", "") or ""
                    # Skip listing/search/aggregate/blog/ad results before the LLM sees them.
                    if not is_valid_individual_job(title_raw, link_raw, source=target_site):
                        continue
                    title = html.escape(title_raw)
                    link = html.escape(link_raw)
                    body = html.escape(r.get("body", "") or "")
                    pseudo_html_parts.append(
                        f'<div class="job-card">'
                        f'  <a href="{link}">{title}</a>'
                        f'  <p class="description">{body}</p>'
                        f'</div>'
                    )
                if pseudo_html_parts:
                    raw_html = f"<html><body>{''.join(pseudo_html_parts)}</body></html>"
                    logger.info(f"[{target_site}] DuckDuckGo search fallback succeeded. Generated {len(pseudo_html_parts)} individual job card snippets.")
                else:
                    logger.warning(f"[{target_site}] DuckDuckGo returned 0 individual job results.")
            except Exception as e:
                logger.error(f"[{target_site}] DuckDuckGo search fallback failed: {e}", exc_info=True)

        # Fallback to direct requests if search fallback was not used or returned no results
        if not raw_html and not force_chromium:
            headers = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.9",
                "Connection": "keep-alive"
            }
            max_retries = 3
            backoff_factor = 2
            for attempt in range(1, max_retries + 1):
                try:
                    logger.info(f"[{target_site}] Fetching directly via requests (Page {page_num}, Attempt {attempt}/{max_retries})...")
                    response = requests.get(url, headers=headers, timeout=10)
                    response.raise_for_status()
                    if len(response.content) > 5_000_000:
                        raise ValueError("Response too large")
                    raw_html = response.text
                    logger.info(f"[{target_site}] Successfully fetched page content via requests. Size: {len(raw_html)} chars.")
                    break
                except Exception as e:
                    logger.error(f"[{target_site}] Direct requests attempt {attempt} failed: {e}")
                    if attempt < max_retries:
                        sleep_time = backoff_factor ** attempt
                        logger.info(f"[{target_site}] Retrying in {sleep_time} seconds...")
                        time.sleep(sleep_time)
                    else:
                        logger.error(f"[{target_site}] All {max_retries} attempts failed for direct requests.", exc_info=True)

        # Ultimate fallback to ChromiumLoader if requests and search fallbacks both failed/were skipped
        if not raw_html:
            logger.info(f"[{target_site}] Falling back to ChromiumLoader (Page {page_num})...")
            try:
                loader = ChromiumLoader(
                    [url],
                    headless=True
                )
                docs = loader.load()
                if docs and docs[0].page_content:
                    raw_html = docs[0].page_content
                    logger.info(f"[{target_site}] Successfully fetched page content via ChromiumLoader. Size: {len(raw_html)} chars.")
            except Exception as e:
                logger.error(f"[{target_site}] ChromiumLoader failed with error: {e}", exc_info=True)
                if accumulated_jobs:
                    break
                raise

        if not raw_html:
            break

        # 2. Filter HTML to minimize token usage
        filtered_html = pre_filter_html(raw_html, target_site)
        logger.info(f"[{target_site}] Raw HTML: {len(raw_html)} chars -> Filtered HTML: {len(filtered_html)} chars (Saved {((len(raw_html) - len(filtered_html)) / len(raw_html)) * 100:.2f}%)")

        graph_config = {
            "llm": {
                "model": "deepseek/deepseek-chat",
                "api_key": api_key,
                "temperature": 0,
                "max_tokens": 4096,
            },
            "verbose": True,
            "headless": True,
        }

        if is_search_fallback:
            base_prompt = (
                "The input is a list of search result snippets, not a real job board page.\n"
                "The snippets were pre-filtered to individual job postings. Still reject anything that is a job search/listing/category page, blog/article, advertisement or bulk jobs page.\n"
                "Each <div class='job-card'> is one result. Extract only these fields:\n"
                "'title' (string), 'company' (string, best guess from snippet), \n"
                f"'location' (string, best guess or use '{req.location}' as default),\n"
                "'description' (string, useful summary from the snippet, up to 60 words),\n"
                "'application_link' (string, the href value from the <a> tag),\n"
                "'salary' (null — not available in search snippets),\n"
                "'posted_time' (null — not available in search snippets).\n"
                "Return all results under key 'jobs'."
            )
        else:
            base_prompt = (
                "Extract a list of INDIVIDUAL job postings from the page. "
                "Never return job-search/listing/category pages, blog posts, career-advice articles, salary guides, advertisements or bulk job pages (e.g. '1,000+ Backend Developer jobs in Pune' or 'Backend Developer Jobs in Pune (5,000+ Open Roles)'). "
                "Every job's application_link must be the direct URL of that single job posting. "
                "For each job, extract these precise fields: "
                "'title' (string), 'company' (string), 'location' (string), "
                "'salary' (string, if not found use null), "
                "'description' (string, useful job description/summary from the listing, up to 80 words), "
                "'application_link' (string, the URL to the job), "
                "'posted_time' (string — copy the exact text shown on the page, "
                "e.g. '2 hours ago', '3 days ago', '1 week ago'. "
                "Do NOT convert to dates. Do NOT calculate. Use null if not shown on the page.) "
            )

            filters = []
            if req.role:
                filters.append(f"The job title/role must be relevant to the requested role: '{req.role}'. Reject completely unrelated fields (e.g., if user wants '{req.role}', reject jobs for 'Sales', 'SQL Developer', 'Risk Associate', 'Human Resources', etc.). Only keep jobs matching or directly related to '{req.role}'.")
            if req.location and req.location.lower() != "any":
                filters.append(f"The job location must match or be relevant to the requested location: '{req.location}' (or accept 'Remote' / 'Work from Home'). Reject jobs located in other physical cities if they are not remote/work-from-home.")
            if req.work_model and req.work_model != "Any":
                filters.append(f"If the work model is mentioned, it must align with {req.work_model}. Do not reject if it is not mentioned, only reject if it explicitly contradicts (e.g., On-site when user requests Remote).")
            if req.experience_level and req.experience_level != "Any":
                filters.append(f"If experience level is mentioned, it must align with {req.experience_level}. Do not reject if it is not mentioned.")
            if req.job_type and req.job_type != "Any":
                filters.append(f"If job type (e.g., Full-time, Part-time, Contract, Internship) is mentioned, it must align with {req.job_type}. Do not reject if it is not mentioned.")
            if req.min_salary:
                filters.append(f"If salary is shown as an exact number or range AND it is below {req.min_salary}, reject the job. If salary says 'competitive', 'negotiable', 'as per industry', or is not mentioned at all — keep the job.")
            if req.visa_relocation:
                filters.append("If mentioned, it must offer Visa Sponsorship or Relocation Assistance.")
            if req.company_size and req.company_size != "Any":
                filters.append(f"If company size is mentioned, it should align with {req.company_size}.")
            if req.clearance and req.clearance != "None":
                filters.append(f"If mentioned, it must require or mention {req.clearance} security clearance.")
            if req.easy_apply:
                filters.append("If mentioned, it should support 'Easy Apply' or a 1-click apply process.")
            if req.exclude_keywords:
                filters.append(f"MUST NOT contain any of these keywords or be from these companies: {req.exclude_keywords}")

            if filters:
                base_prompt += "\n\nCRITICAL FILTERING RULES:\n"
                for f in filters:
                    base_prompt += f"- {f}\n"
                base_prompt += "- Do not reject a job posting simply because a filter criterion is missing or not mentioned in the text. Only reject if there is an explicit contradiction.\n"

            base_prompt += "\nReturn the result under a key 'jobs' containing a list of these objects."

        smart_scraper_graph = SmartScraperGraph(
            prompt=base_prompt,
            source=filtered_html,
            config=graph_config
        )

        try:
            result = smart_scraper_graph.run()
            jobs = result.get("jobs", [])
        except Exception as e:
            logger.error(f"[{target_site}] SmartScraperGraph run failed: {e}", exc_info=True)
            if accumulated_jobs:
                break
            raise

        # Post-processing and deduplication
        page_jobs = []
        for job in jobs:
            # Keep only genuine single-job postings (drop listing/bulk/blog/ad results).
            title = str(job.get('title') or '')
            link = str(job.get('application_link') or job.get('url') or '')
            if not is_valid_individual_job(title, link, source=target_site):
                logger.debug(f"[{target_site}] dropped non-individual result: {title[:80]} | {link[:120]}")
                continue
            job['source'] = target_site

            # De-duplicate
            is_dup = False
            for existing in accumulated_jobs:
                if (job.get('application_link') and existing.get('application_link') == job.get('application_link')) or \
                   (existing.get('title') == job.get('title') and existing.get('company') == job.get('company')):
                    is_dup = True
                    break
            if not is_dup:
                page_jobs.append(job)

        # Apply date filters to the new page jobs
        filtered_page_jobs = filter_jobs_by_date(page_jobs, req.date_posted, req.strict_date_filter)
        accumulated_jobs.extend(filtered_page_jobs)
        logger.info(f"[{target_site}] Page {page_num} retrieved {len(filtered_page_jobs)} new filtered jobs. Total: {len(accumulated_jobs)}.")

        # Break early if we have at least 10 jobs
        if len(accumulated_jobs) >= 10:
            logger.info(f"[{target_site}] Reached {len(accumulated_jobs)} matching jobs (>= 10). Stopping pagination.")
            break

    # Keep full descriptions (UI can truncate for display) and clean company names.
    for job in accumulated_jobs:
        if job.get('description'):
            job['description'] = str(job.get('description') or "")[:12000]
        comp = str(job.get('company') or '').strip()
        if comp:
            comp = re.sub(r'\s+', ' ', comp).strip(' -|,')
            comp = re.sub(r'\s*\([^)]*\)\s*$', '', comp).strip()
            if comp.lower() in {'hiring', 'careers', 'jobs', 'job'}:
                comp = ''
            job['company'] = comp

    enrich_job_descriptions(accumulated_jobs)
    return accumulated_jobs

def scrape_contact_info(url: str, company: str = "") -> dict:
    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key:
        return {"email": None, "phone": None, "website": None}
    
    graph_config = {
        "llm": {
            "model": "deepseek/deepseek-chat",
            "api_key": api_key,
            "temperature": 0,
            "max_tokens": 4096,
        },
        "verbose": True,
        "headless": True,
    }

    prompt = (
        "Extract the contact email, recruiter phone/contact number, and company website link from this page. "
        "Return the result with these keys: "
        "'email' (string or null if not found), "
        "'phone' (string or null if not found), "
        "'website' (string or null if not found)."
    )

    # Pre-fetch via requests to avoid starting up a heavy browser loader (which is slow/resource intensive)
    source_content = url
    try:
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        }
        res = requests.get(url, headers=headers, timeout=5)
        res.raise_for_status()
        if len(res.content) < 5_000_000:
            source_content = res.text
    except Exception as e:
        logger.warning(f"Fast HTTP fetch failed for contact info URL {url}. Falling back to default loader: {e}")
        logger.info(f"Passing raw URL string '{url}' directly to SmartScraperGraph to let its default internal loader retrieve it.")

    smart_scraper_graph = SmartScraperGraph(
        prompt=prompt,
        source=source_content,
        config=graph_config
    )

    try:
        result = smart_scraper_graph.run()
        email = result.get("email")
        phone = result.get("phone")
        website = result.get("website")
        
        # Check if we got any contact info
        has_info = any(v and str(v).strip() != "" and "not found" not in str(v).lower() and "n/a" not in str(v).lower() for v in [email, phone, website])
        
        if not has_info and company:
            logger.info(f"Contact info not found on {url}. Falling back to SearchGraph for {company} careers page...")
            search_prompt = (
                f"Search the web for the '{company}' careers page or contact page. "
                "Extract the HR/contact email, recruiter phone/contact number, and company website link. "
                "Return the result with these keys: "
                "'email' (string or null if not found), "
                "'phone' (string or null if not found), "
                "'website' (string or null if not found)."
            )
            search_graph = SearchGraph(
                prompt=search_prompt,
                config=graph_config
            )
            fallback_result = search_graph.run()
            email = fallback_result.get("email") or email
            phone = fallback_result.get("phone") or phone
            website = fallback_result.get("website") or website
            
        # Clean not found values
        not_found_keywords = ["not found", "no contact", "not available", "none", "unable to find", "n/a"]
        def clean_val(v):
            if not v:
                return None
            v_str = str(v).strip()
            if any(kw in v_str.lower() for kw in not_found_keywords):
                return None
            return v_str

        return {
            "email": clean_val(email),
            "phone": clean_val(phone),
            "website": clean_val(website)
        }
    except Exception as e:
        logger.error(f"Error scraping contact info: {e}", exc_info=True)
        return {"email": None, "phone": None, "website": None}
