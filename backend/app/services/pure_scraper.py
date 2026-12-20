import asyncio
import logging
import re
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup
from fake_useragent import UserAgent
from tenacity import retry, stop_after_attempt, wait_exponential

from app.services.job_filters import is_valid_individual_job

logger = logging.getLogger(__name__)


class PureScraper:
    def __init__(self, keywords: list[str], location: str = "", remote_only: bool = False):
        self.keywords = [k.strip().lower() for k in keywords if k.strip()]
        self.location = location
        self.remote_only = remote_only
        self._ua = UserAgent()
        self._search_semaphore = asyncio.Semaphore(3)

    @property
    def supported_platforms(self) -> list[dict]:
        return [
            {"name": "remoteok", "method": "api", "label": "RemoteOK"},
            {"name": "remotive", "method": "api", "label": "Remotive"},
            {"name": "arbeitnow", "method": "api", "label": "Arbeitnow"},
            {"name": "jobicy", "method": "api", "label": "Jobicy"},
            {"name": "weworkremotely", "method": "rss", "label": "We Work Remotely"},
            {"name": "himalayas", "method": "api", "label": "Himalayas"},
            {"name": "eurojobs", "method": "html", "label": "Eurojobs"},
            {"name": "stepstone", "method": "html", "label": "Stepstone"},
            {"name": "jobstreet", "method": "html", "label": "Jobstreet"},
            {"name": "wellfound", "method": "html", "label": "Wellfound"},
            {"name": "naukri", "method": "search", "label": "Naukri.com (via DuckDuckGo)"},
            {"name": "themuse", "method": "api", "label": "The Muse"},
            {"name": "duckduckgo", "method": "search", "label": "DuckDuckGo Web Search"},
        ]

    async def scrape_all(self, platforms: list[str] = None) -> tuple[list[dict], list[str]]:
        if platforms:
            aliases = {"nbaukri": "naukri", "naukri.com": "naukri", "nbaukri.com": "naukri"}
            requested = {aliases.get(p.lower().strip(), p.lower().strip()) for p in platforms}
            selected = [p for p in self.supported_platforms if p["name"] in requested]
        else:
            selected = self.supported_platforms

        async def _scrape_one(platform: dict) -> tuple[str, list[dict], str | None]:
            try:
                method = platform["method"]
                name = platform["name"]
                if method == "api":
                    jobs = await self._scrape_api(name)
                elif method == "rss":
                    jobs = await self._scrape_rss(name)
                elif method == "html":
                    jobs = await self._scrape_html(name)
                elif method == "search":
                    jobs = await self._scrape_search(source=name)
                else:
                    jobs = []
                return name, jobs, None
            except Exception as e:
                logger.warning(f"[{platform['name']}] Scrape failed: {e}")
                return platform["name"], [], str(e)

        results = await asyncio.gather(*[_scrape_one(p) for p in selected], return_exceptions=False)

        all_jobs: list[dict] = []
        errors: list[str] = []
        for name, jobs, error in results:
            if error:
                errors.append(f"{name}: {error}")
            all_jobs.extend(jobs)

        seen = set()
        deduped = []
        for job in all_jobs:
            # Keep only individual job postings (no listing/search/bulk/blog/ads).
            if not is_valid_individual_job(
                str(job.get("title") or ""), str(job.get("url") or "")
            ):
                continue
            key = (job.get("url", ""), job.get("title", ""), job.get("company", ""))
            if key not in seen:
                seen.add(key)
                deduped.append(job)

        # Best-effort: fetch full descriptions for jobs that don't have one (or only have a short snippet).
        def _needs_full_desc(job: dict) -> bool:
            url = (job.get("url") or "").strip()
            if not url:
                return False
            desc = (job.get("description") or "").strip()
            if not desc:
                return True
            # Naukri/expanded listing cards often give only snippets; fetch the real job page for full JD.
            if self._is_naukri_job_page(url) and len(desc) < 500:
                return True
            # Generic: very short descriptions are usually snippets.
            if len(desc) < 120:
                return True
            return False

        missing = [j for j in deduped if _needs_full_desc(j)]
        if missing:
            sem = asyncio.Semaphore(6)

            async def fill_desc(job: dict):
                async with sem:
                    try:
                        full = await self._fetch_job_description(job.get("url", ""))
                        if full and len(full) > len((job.get("description") or "").strip()):
                            job["description"] = full
                    except Exception:
                        job["description"] = job.get("description") or ""

            await asyncio.gather(*[fill_desc(j) for j in missing[:80]])

        return deduped, errors

    async def _scrape_api(self, platform: str) -> list[dict]:
        url = self._build_url(platform)
        if not url:
            return []

        try:
            data = await self._fetch_api(url)
        except httpx.HTTPStatusError as e:
            if e.response.status_code == 429:
                logger.info(f"[{platform}] Rate limited, retrying with delay...")
                await asyncio.sleep(5)
                data = await self._fetch_api(url)
            else:
                raise

        raw_jobs = self._parse_api_response(platform, data)
        jobs = []
        for j in raw_jobs:
            if not self._keyword_match(j):
                continue
            normalized = self._normalize_job(j, platform)
            self._attach_contacts(normalized, j)
            if not self._location_match(normalized):
                continue
            jobs.append(normalized)
        return jobs

    async def _scrape_rss(self, platform: str) -> list[dict]:
        import feedparser

        url = self._build_url(platform)
        if not url:
            return []

        loop = asyncio.get_event_loop()
        feed = await loop.run_in_executor(None, feedparser.parse, url)

        if feed.bozo and not feed.entries:
            logger.warning(f"[{platform}] RSS parse error: {feed.bozo_exception}")

        raw_jobs = self._parse_rss_entries(platform, feed.entries)
        jobs = []
        for j in raw_jobs:
            if not self._keyword_match(j):
                continue
            normalized = self._normalize_job(j, platform)
            self._attach_contacts(normalized, j)
            if not self._location_match(normalized):
                continue
            jobs.append(normalized)
        return jobs

    async def _scrape_html(self, platform: str) -> list[dict]:
        url = self._build_url(platform)
        if not url:
            return []

        html = None
        try:
            html = await self._fetch_html(url)
        except Exception as e:
            logger.info(f"[{platform}] httpx failed, trying Playwright: {e}")
            html = await self._fetch_html_playwright(url)

        if not html:
            return []

        raw_jobs = self._parse_html(platform, html)
        jobs = []
        for j in raw_jobs:
            if not self._keyword_match(j):
                continue
            normalized = self._normalize_job(j, platform)
            self._attach_contacts(normalized, j)
            if not self._location_match(normalized):
                continue
            jobs.append(normalized)
        return jobs

    @retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=2, max=10))
    async def _fetch_api(self, url: str) -> dict | list:
        async with httpx.AsyncClient(timeout=15) as client:
            headers = {"User-Agent": self._ua.random, "Accept": "application/json"}
            resp = await client.get(url, headers=headers)
            resp.raise_for_status()
            return resp.json()

    @retry(stop=stop_after_attempt(3), wait=wait_exponential(multiplier=1, min=2, max=10))
    async def _fetch_html(self, url: str) -> str:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            headers = {
                "User-Agent": self._ua.random,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "en-US,en;q=0.5",
            }
            resp = await client.get(url, headers=headers)
            resp.raise_for_status()
            return resp.text

    async def _fetch_job_description(self, url: str) -> str:
        if not url or not str(url).startswith("http"):
            return ""

        html = None
        try:
            html = await self._fetch_html(url)
        except Exception:
            html = None

        # For JS-heavy pages (like Naukri job detail), fall back to Playwright when content is thin.
        if self._is_naukri_job_page(url):
            needs_pw = not html
            if html:
                low = html.lower()
                needs_pw = "job-description" not in low and "jobdescription" not in low and len(BeautifulSoup(html, "html.parser").get_text(" ", strip=True)) < 800
            if needs_pw:
                try:
                    pw_html = await self._fetch_html_playwright(url)
                    if pw_html:
                        html = pw_html
                except Exception:
                    pass

        if not html:
            return ""
        try:
            soup = BeautifulSoup(html, "html.parser")
            for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "svg", "aside"]):
                tag.decompose()

            # Prefer known job-description containers before falling back to whole page.
            selectors = [
                "[class*='job-description']",
                "[class*='jobDescription']",
                "[id*='job-description']",
                ".styles_JDC__dang-inner-html",
                ".dang-inner-html",
                ".job-desc",
                "section.job-desc",
                "article",
                "main",
            ]
            best_text = ""
            for sel in selectors:
                el = soup.select_one(sel)
                if not el:
                    continue
                text = el.get_text("\n", strip=True)
                text = re.sub(r"\n{3,}", "\n\n", text).strip()
                if len(text) > len(best_text):
                    best_text = text
                # Good enough JD
                if len(best_text) >= 400:
                    break

            if len(best_text) < 200:
                main = soup.find("main") or soup.find("article") or soup.find("body") or soup
                text = main.get_text("\n", strip=True)
                text = re.sub(r"\n{3,}", "\n\n", text).strip()
                if len(text) > len(best_text):
                    best_text = text

            return best_text[:12000]
        except Exception:
            return ""

    async def _fetch_html_playwright(self, url: str) -> str | None:
        try:
            from playwright.async_api import async_playwright

            async with async_playwright() as p:
                browser = await p.chromium.launch(headless=True)
                page = await browser.new_page(user_agent=self._ua.random)
                await page.goto(url, wait_until="networkidle", timeout=30000)
                content = await page.content()
                await browser.close()
                return content
        except Exception as e:
            logger.error(f"Playwright failed for {url}: {e}")
            return None

    async def _scrape_search(self, source: str = "duckduckgo") -> list[dict]:
        queries = self._generate_search_queries(source=source)
        if not queries:
            return []

        search_errors: list[str] = []
        seen_listing_urls: set[str] = set()
        listing_lock = asyncio.Lock()

        seed_jobs: list[dict] = []
        # For Naukri, also try the direct search URL first (more reliable than DDG discovery).
        if source == "naukri":
            direct_url = self._build_url("naukri")
            if direct_url:
                try:
                    direct_url_key = direct_url.strip().lower().rstrip("/")
                    seen_listing_urls.add(direct_url_key)
                    seed_jobs = await self._expand_naukri_listing_page(direct_url)
                    logger.info(f"[naukri] direct listing URL -> {len(seed_jobs)} jobs")
                except Exception as e:
                    logger.warning(f"[naukri] direct listing scrape failed: {e}")

        async def _search_agent(query: str) -> list[dict]:
            async with self._search_semaphore:
                try:
                    loop = asyncio.get_event_loop()
                    results = await loop.run_in_executor(None, self._ddg_search, query)
                    parsed = []
                    for r in results:
                        url = (r.get("href", "") or r.get("link", "") or "").strip()
                        # If DDG points to a Naukri listing/search page, expand it into real job pages.
                        if source == "naukri" and self._is_naukri_listing_page(url):
                            url_key = url.strip().lower().rstrip("/")
                            async with listing_lock:
                                if url_key in seen_listing_urls or len(seen_listing_urls) >= 6:
                                    continue
                                seen_listing_urls.add(url_key)
                            expanded = await self._expand_naukri_listing_page(url)
                            parsed.extend(expanded)
                            continue

                        job = self._parse_search_result(r, source=source)
                        if not job:
                            continue

                        # Defensive: if a parsed naukri result is still a listing page, expand it.
                        job_url = (job.get("url") or "").strip()
                        if source == "naukri" and self._is_naukri_listing_page(job_url):
                            url_key = job_url.strip().lower().rstrip("/")
                            async with listing_lock:
                                if url_key in seen_listing_urls or len(seen_listing_urls) >= 6:
                                    continue
                                seen_listing_urls.add(url_key)
                            expanded = await self._expand_naukri_listing_page(job_url)
                            parsed.extend(expanded)
                            continue

                        if not self._keyword_match(job):
                            continue
                        normalized = self._normalize_job(job, source)
                        # search snippets may include contact hints
                        self._attach_contacts(normalized, {**job, "snippet": r.get("body", "") or r.get("snippet", "")})
                        if not self._location_match(normalized):
                            continue
                        parsed.append(normalized)
                    logger.info(f"[search-agent:{source}] '{query[:60]}' -> {len(parsed)} jobs")
                    return parsed
                except Exception as e:
                    msg = f"{type(e).__name__}: {e}"
                    logger.warning(f"[search-agent:{source}] Query failed '{query[:60]}': {msg}")
                    search_errors.append(msg)
                    return []

        batches = await asyncio.gather(*[_search_agent(q) for q in queries])

        seen = set()
        jobs = []
        for batch in [seed_jobs, *batches]:
            for job in batch:
                key = (job.get("url", ""), job.get("title", ""), job.get("company", ""))
                if key not in seen:
                    seen.add(key)
                    jobs.append(job)
        if not jobs and search_errors:
            # Surface the real reason (missing ddgs package, DDG blocked/rate-limited, etc.)
            unique = list(dict.fromkeys(search_errors))
            raise RuntimeError(f"{source} search failed: {unique[0]}")
        return jobs

    def _generate_search_queries(self, source: str = "duckduckgo") -> list[str]:
        queries = set()

        if source == "naukri":
            # Direct Naukri individual job pages (not search/listing pages).
            loc = f" {self.location}" if self.location else ""
            for kw in self.keywords:
                queries.add(f"site:naukri.com/job-listings {kw}{loc}")
            if not queries:
                queries.add(f"site:naukri.com/job-listings software developer{loc}")
            return list(queries)

        # Prefer direct single-job pages (ATS / job board job URLs), not listing
        # pages, categories, blogs or ads.
        loc = f" {self.location}" if self.location else ""
        for kw in self.keywords:
            queries.add(f"site:linkedin.com/jobs/view {kw}{loc}")
            queries.add(f"site:boards.greenhouse.io {kw}{loc}")
            queries.add(f"site:jobs.lever.co {kw}{loc}")
            queries.add(f"site:apply.workable.com {kw}{loc}")
            queries.add(f"site:wellfound.com/jobs {kw}{loc}")
            queries.add(f"site:naukri.com/job-listings {kw}{loc}")
            queries.add(f"site:indeed.com/viewjob {kw}{loc}")
        if self.location:
            queries.add(f"site:boards.greenhouse.io {self.location} software developer")
            queries.add(f"site:linkedin.com/jobs/view {self.location} software developer")
        return list(queries)

    def _ddg_search(self, query: str) -> list[dict]:
        from ddgs import DDGS
        try:
            with DDGS() as ddgs:
                return list(ddgs.text(query, max_results=25))
        except Exception as e:
            logger.warning(f"DDG search failed for '{query[:60]}': {e}")
            return []

    def _parse_search_result(self, result: dict, source: str = "duckduckgo") -> dict | None:
        title = result.get("title", "")
        url = result.get("href", "") or result.get("link", "")
        snippet = result.get("body", "") or result.get("snippet", "")

        if not title or not url:
            return None

        # Never keep bulk/listing/search/blog/ad pages as jobs.
        if not is_valid_individual_job(title, url, source=source):
            return None

        # For naukri, only keep actual naukri.com job/result links.
        if source == "naukri":
            if "naukri.com" not in url.lower():
                return None
            # Never treat a bulk/search/category page as a single job result.
            if self._is_naukri_listing_page(url):
                return None

        combined = (title + " " + snippet).lower()
        if self.keywords and not any(kw in combined for kw in self.keywords):
            # For site-constrained naukri search, allow actual job-listing pages even if snippet is sparse.
            if not (source == "naukri" and self._is_naukri_job_page(url)):
                return None

        title_clean = title
        company = ""
        # Clean common site suffixes first.
        title_clean = re.sub(r"\s*[-|]\s*Naukri\.com\s*$", "", title_clean, flags=re.IGNORECASE).strip()
        title_clean = re.sub(r"\s*[-|]\s*Naukri\s*$", "", title_clean, flags=re.IGNORECASE).strip()
        for sep in [" at ", " @ ", " | ", " - ", " with "]:
            if sep in title_clean:
                parts = title_clean.split(sep, 1)
                candidate_title = parts[0].strip()
                candidate_company = parts[1].strip()
                # avoid stripping location-like trailing chunks too aggressively
                if candidate_title and len(candidate_title) >= 3:
                    # If right side looks like a location fragment, don't treat as company.
                    if sep == " - " and self._looks_like_location(candidate_company):
                        title_clean = candidate_title
                    else:
                        title_clean = candidate_title
                        company = candidate_company
                break
        company = self._clean_company_name(company)

        location = ""
        if self.location:
            loc_lower = self.location.lower()
            if loc_lower in snippet.lower() or loc_lower in title.lower() or loc_lower in url.lower():
                location = self.location
        if not location:
            loc_match = re.search(
                r'(remote|work from home|wfh|hybrid|canada|uk|london|europe|usa|germany|netherlands|australia|singapore|india|bangalore|bengaluru|delhi|mumbai|hyderabad|pune|chennai|noida|gurgaon|gurugram)',
                (snippet + " " + title + " " + url), re.IGNORECASE
            )
            if loc_match:
                location = loc_match.group(1).capitalize()

        # Company extraction fallbacks (important for DDG/Naukri snippet results)
        if not company:
            m = re.search(r"\b(?:at|with)\s+([A-Z][A-Za-z0-9&.,' -]{2,60}?)(?:\s+in\s+|\s+is\s+|\.|,|\||$)", snippet)
            if m:
                company = m.group(1).strip()
        if not company:
            m = re.search(r"\b([A-Z][A-Za-z0-9&.,' -]{2,60}?)(?:\s+is hiring|\s+hiring|\s+careers)\b", snippet, re.IGNORECASE)
            if m:
                company = m.group(1).strip()
        if not company and "naukri.com" in (url or "").lower():
            # Naukri titles sometimes include company after role in slug-like pages; avoid fake company.
            company = ""
        company = self._clean_company_name(company)

        job_type = "remote"
        if not self.remote_only:
            text_lower = combined
            if "onsite" in text_lower or "on-site" in text_lower or "in office" in text_lower:
                job_type = "onsite"
            elif "hybrid" in text_lower:
                job_type = "hybrid"
            elif "remote" not in text_lower and source == "naukri":
                job_type = ""

        posted_date = ""
        date_match = re.search(
            r'(\d+\s*(hour|day|week|month)\s*ago|today|yesterday|\d{4}-\d{2}-\d{2})',
            snippet, re.IGNORECASE
        )
        if date_match:
            posted_date = date_match.group(1)

        return {
            "title": title_clean,
            "company": company,
            "location": location,
            "url": url,
            "salary": None,
            "job_type": job_type,
            "tags": [],
            "posted_date": posted_date,
        }

    async def extract_contact_batch(self, jobs: list[dict], max_concurrent: int = 5) -> list[dict]:
        sem = asyncio.Semaphore(max_concurrent)
        contact_headers = {
            "User-Agent": self._ua.random,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.5",
        }

        async def _try_one(job: dict) -> dict | None:
            url = job.get("url", "")
            if not url:
                return None
            async with sem:
                try:
                    async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
                        resp = await client.get(url, headers=contact_headers)
                        resp.raise_for_status()
                        html = resp.text
                except Exception:
                    return None

            soup = BeautifulSoup(html, "html.parser")

            content_selectors = [
                "main", "article", '[class*="description"]', '[class*="job-desc"]',
                '[class*="detail"]', '[id*="description"]', '[id*="job-detail"]',
                '[class*="content"]', ".job-view", ".posting",
            ]
            content_el = None
            for sel in content_selectors:
                content_el = soup.select_one(sel)
                if content_el and len(content_el.get_text(strip=True)) > 100:
                    break
                content_el = None

            text = content_el.get_text() if content_el else soup.get_text()

            email = None
            mailto = soup.select_one('a[href^="mailto:"]')
            if mailto:
                e = mailto["href"].replace("mailto:", "").split("?")[0].strip()
                if e and not any(x in e.lower() for x in ["noreply", "no-reply", "example", "support", "hello@", "contact@"]):
                    email = e

            if not email:
                found = re.findall(r'[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', text)
                valid = [e for e in found if not any(
                    x in e.lower() for x in ["noreply", "no-reply", "example", "support", "hello@", "contact@"]
                )]
                if valid:
                    email = valid[0]

            phone = None
            phone_match = re.search(
                r'(\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}', text
            )
            if phone_match:
                phone = phone_match.group(0).strip()

            if email or phone:
                job["contact_email"] = email
                job["contact_phone"] = phone
                return job
            return None

        results = await asyncio.gather(*[_try_one(j) for j in jobs])
        return [r for r in results if r is not None]

    def _build_url(self, platform: str) -> str | None:
        kw = quote(self.keywords[0]) if self.keywords else ""

        loc = quote(self.location) if self.location else ""
        naukri_url = f"https://www.naukri.com/jobs?k={kw}"
        if loc:
            naukri_url += f"&l={loc}"
        urls = {
            "remoteok": "https://remoteok.com/api",
            "remotive": f"https://remotive.com/api/remote-jobs?search={kw}&limit=100",
            "arbeitnow": "https://www.arbeitnow.com/api/job-board-api",
            "jobicy": f"https://jobicy.com/api/v2/remote-jobs?tag={kw}",
            "weworkremotely": "https://weworkremotely.com/remote-jobs.rss",
            "himalayas": f"https://himalayas.app/jobs/api?q={kw}&limit=50",
            "eurojobs": f"https://www.eurojobs.com/search-results-jobs/?keywords={kw}",
            "stepstone": f"https://www.stepstone.de/jobs/{kw}",
            "jobstreet": f"https://www.jobstreet.com/jobs/{kw}-jobs",
            "wellfound": f"https://wellfound.com/jobs?q={kw}",
            "naukri": naukri_url,
            "themuse": "https://www.themuse.com/api/public/jobs?page=1",
        }
        return urls.get(platform)

    def _parse_api_response(self, platform: str, data: dict | list) -> list[dict]:
        try:
            if platform == "remoteok":
                if isinstance(data, list) and len(data) > 1:
                    return data[1:]
                return []
            elif platform == "remotive":
                return data.get("jobs", [])
            elif platform == "arbeitnow":
                return data.get("data", [])
            elif platform == "jobicy":
                return data.get("jobs", [])
            elif platform == "himalayas":
                return data.get("jobs", [])
            elif platform == "themuse":
                return data.get("results", [])
            return []
        except Exception as e:
            logger.error(f"[{platform}] Error parsing API response: {e}")
            return []

    def _parse_rss_entries(self, platform: str, entries: list) -> list[dict]:
        results = []
        for entry in entries:
            summary = entry.get("summary", entry.get("description", ""))
            soup = BeautifulSoup(summary, "html.parser")
            summary_text = soup.get_text(strip=True)

            results.append({
                "title": entry.get("title", ""),
                "company": entry.get("author") or self._extract_company_from_rss(entry),
                "location": "",
                "salary": None,
                "description": summary_text,
                "url": entry.get("link", ""),
                "tags": [],
                "posted_date": entry.get("published", entry.get("updated")),
            })
        return results

    def _extract_company_from_rss(self, entry: dict) -> str:
        summary = entry.get("summary", "")
        match = re.search(r'at\s+([A-Z][A-Za-z0-9\s&.]+?)(?:\s*[-–]|\s*\|)', summary)
        if match:
            return match.group(1).strip()
        return ""

    def _parse_html(self, platform: str, html: str) -> list[dict]:
        soup = BeautifulSoup(html, "html.parser")
        jobs = []

        try:
            if platform == "eurojobs":
                for card in soup.select(".job-result, .job-listing, article"):
                    title_el = card.select_one("h2 a, h3 a, .job-title a")
                    if not title_el:
                        continue
                    jobs.append({
                        "title": title_el.get_text(strip=True),
                        "company": self._text_or(card, ".company-name, .job-company, .employer"),
                        "location": self._text_or(card, ".location, .job-location"),
                        "salary": self._text_or(card, ".salary, .job-salary"),
                        "description": self._text_or(card, ".description, .job-description, .summary"),
                        "url": title_el.get("href", ""),
                        "tags": [],
                        "posted_date": self._text_or(card, ".date, .posted-date, .job-date"),
                    })

            elif platform == "stepstone":
                for card in soup.select("article[data-genesis-element='BASE'], article, .job-card, .job-listing, [data-testid='job-card']"):
                    title_el = card.select_one("h2 a, h3 a, [data-testid='job-title'] a, a[data-testid='job-link']")
                    if not title_el:
                        title_el = card.select_one("a[data-testid='job-list-item-link']")
                    if not title_el:
                        continue
                    jobs.append({
                        "title": title_el.get_text(strip=True),
                        "company": self._text_or(card, "[data-testid='company-name'], .company-name, .job-company"),
                        "location": self._text_or(card, "[data-testid='location'], .location, .job-location"),
                        "salary": self._text_or(card, "[data-testid='salary'], .salary, .job-salary"),
                        "description": "",
                        "url": title_el.get("href", "") if title_el.get("href", "").startswith("http") else f"https://www.stepstone.de{title_el.get('href', '')}",
                        "tags": [],
                        "posted_date": self._text_or(card, "[data-testid='date'], .date, .posted-date"),
                    })

            elif platform == "jobstreet":
                for card in soup.select("[data-automation='job-card'], .job-card, article, [data-testid='job-card']"):
                    title_el = card.select_one("[data-automation='job-title'] a, h3 a, a[data-automation='job-link'], a")
                    if not title_el:
                        continue
                    jobs.append({
                        "title": title_el.get_text(strip=True),
                        "company": self._text_or(card, "[data-automation='company-name'], .company-name, .job-company"),
                        "location": self._text_or(card, "[data-automation='location'], .location, .job-location"),
                        "salary": self._text_or(card, "[data-automation='salary'], .salary, .job-salary"),
                        "description": "",
                        "url": title_el.get("href", "") if "http" in title_el.get("href", "") else f"https://www.jobstreet.com{title_el.get('href', '')}",
                        "tags": [],
                        "posted_date": self._text_or(card, "[data-automation='date'], .date, .posted-date"),
                    })

            elif platform == "wellfound":
                for card in soup.select("div[class*='styles_jobCard'], .job-card, article, .styles-module__jobCard"):
                    title_el = card.select_one("a[class*='styles_jobTitle'], h2 a, h3 a, a[href*='/jobs/']")
                    if not title_el:
                        continue
                    jobs.append({
                        "title": title_el.get_text(strip=True),
                        "company": self._text_or(card, "[class*='company'], .company-name, .job-company, .styles-module__company"),
                        "location": self._text_or(card, "[class*='location'], .location, .job-location, [class*='styles_location']"),
                        "salary": self._text_or(card, "[class*='salary'], .salary, [class*='styles_salary']"),
                        "description": self._text_or(card, "[class*='description'], .description, .job-description"),
                        "url": title_el.get("href", "") if "http" in title_el.get("href", "") else f"https://wellfound.com{title_el.get('href', '')}",
                        "tags": [],
                        "posted_date": self._text_or(card, "[class*='date'], .date, .posted-date, [class*='styles_date']"),
                    })

            elif platform == "naukri":
                # Naukri (naukri.com / nbaukri.com request) - HTML can be JS-rendered; parse what is available.
                for card in soup.select("article.jobTuple, .srp-jobtuple-wrapper, .cust-job-tuple, div[data-job-id], .jobTuple, .list article"):
                    title_el = card.select_one("a.title, a[title].title, h2 a, h3 a, a[href*='job-listings']")
                    if not title_el:
                        continue
                    href = title_el.get("href", "")
                    if href and not href.startswith("http"):
                        href = f"https://www.naukri.com{href}"
                    # tags/skills
                    tags = [t.get_text(strip=True) for t in card.select(".tags-gt li, .tag-li, .dot-gt li, ul.tags li") if t.get_text(strip=True)]
                    jobs.append({
                        "title": title_el.get_text(" ", strip=True) or title_el.get("title", ""),
                        "company": self._text_or(card, "a.comp-name, .comp-name, .companyInfo a, .company-name"),
                        "location": self._text_or(card, "span.locWdth, .locWdth, .location .loc, .loc span, .job-location"),
                        "salary": self._text_or(card, "span.sal-wrap span, .sal-wrap, .salary, .job-salary"),
                        "description": self._text_or(card, ".job-desc, .job-description, .row5, .ellipsis.job-desc"),
                        "url": href,
                        "tags": tags[:12],
                        "posted_date": self._text_or(card, "span.job-post-day, .job-post-day, .date, .job-date"),
                    })
        except Exception as e:
            logger.error(f"[{platform}] HTML parse error: {e}")

        return jobs

    def _text_or(self, parent, selector: str) -> str:
        el = parent.select_one(selector)
        return el.get_text(strip=True) if el else ""

    def _looks_like_location(self, text: str) -> bool:
        t = (text or "").strip().lower()
        if not t or len(t) > 60:
            return False
        if re.search(r"\b(remote|hybrid|onsite|on-site|work from home|wfh|anywhere|worldwide|india|usa|united states|uk|canada|europe|australia|singapore|germany|netherlands|dubai|bangalore|bengaluru|mumbai|delhi|pune|hyderabad|chennai|noida|gurgaon|gurugram)\b", t):
            return True
        # "City, State" / "City - Country" style fragments
        if re.search(r"^[A-Za-z .]+,\s*[A-Za-z .]+$", t) and len(t.split()) <= 5:
            return True
        return False

    def _clean_company_name(self, name: str) -> str:
        c = re.sub(r"\s+", " ", (name or "")).strip(" -|,")
        if not c:
            return ""
        low = c.lower()
        # Remove common junk suffixes from scraped titles/snippets.
        c = re.sub(r"\s*\([^)]*\)\s*$", "", c).strip()
        c = re.sub(r"\s*[-|]\s*(careers|jobs|hiring|apply now).*$", "", c, flags=re.IGNORECASE).strip()
        junk_exact = {
            "hiring", "careers", "job", "jobs", "remote", "hybrid", "onsite", "on-site",
            "work from home", "wfh", "anywhere", "full time", "part time", "contract",
        }
        if low in junk_exact or self._looks_like_location(c):
            return ""
        # Too-short or mostly non-alpha names are usually parsing artifacts.
        letters = re.sub(r"[^A-Za-z]", "", c)
        if len(letters) < 2:
            return ""
        if len(c) > 80:
            c = c[:80].rsplit(" ", 1)[0].strip()
        return c

    def _company_from_url(self, url: str) -> str:
        try:
            host = re.sub(r"^www\.", "", (re.findall(r"https?://([^/]+)", url or "", re.I)[:1] or [""])[0].lower())
        except Exception:
            host = ""
        if not host:
            return ""
        host_map = {
            "boards.greenhouse.io": None,
            "jobs.lever.co": None,
            "apply.workable.com": None,
            "wellfound.com": "Wellfound",
            "remoteok.com": "RemoteOK",
            "remotive.com": "Remotive",
            "weworkremotely.com": "We Work Remotely",
            "naukri.com": "Naukri",
            "linkedin.com": "LinkedIn",
        }
        if host in host_map:
            mapped = host_map[host]
            if mapped:
                return mapped
            # For ATS hosts, try to pull company slug from path.
            m = re.search(r"https?://[^/]+/([^/?#]+)", url or "", re.I)
            if m:
                slug = m.group(1).replace("-", " ").replace("_", " ").strip()
                slug = re.sub(r"\b(jobs|careers|company)\b", "", slug, flags=re.I).strip()
                if slug and len(slug) >= 2:
                    return " ".join(w.capitalize() for w in slug.split()[:4])
            return ""
        # Generic domain -> brand-ish name
        parts = [p for p in host.split(".") if p and p not in {"com","org","net","io","co","in","ai","app","dev","jobs","careers"}]
        if not parts:
            return ""
        brand = parts[-2] if len(parts) >= 2 else parts[0]
        brand = brand.replace("-", " ").replace("_", " ").strip()
        if not brand or len(brand) < 2:
            return ""
        return " ".join(w.capitalize() for w in brand.split()[:3])

    def _is_naukri_job_page(self, url: str) -> bool:
        u = (url or "").lower()
        return "naukri.com/job-listings-" in u or "naukri.com/job-listings/" in u

    def _is_naukri_listing_page(self, url: str) -> bool:
        u = (url or "").lower().split("?")[0].rstrip("/")
        if not u or "naukri.com" not in u:
            return False
        if self._is_naukri_job_page(u):
            return False
        # Common bulk/search pages: /jobs-in-..., /<keyword>-jobs..., /jobs, /jobs?k=...
        if "/jobs" in u:
            return True
        # Category pages like /langchain-fresher-jobs-in-pune
        if re.search(r"-jobs(-|$)", u):
            return True
        # Naukri search URL forms
        if "naukri.com/jobs" in (url or "").lower():
            return True
        return False

    async def _expand_naukri_listing_page(self, url: str, limit: int = 25) -> list[dict]:
        """Fetch a Naukri listing/search page and extract individual job postings."""
        html = None
        try:
            html = await self._fetch_html(url)
        except Exception as e:
            logger.info(f"[naukri] listing fetch failed via httpx ({url[:80]}): {e}")
        # Naukri pages are often JS-rendered; try Playwright if httpx gave nothing useful.
        if not html or "jobTuple" not in html and "job-listings" not in html:
            try:
                pw_html = await self._fetch_html_playwright(url)
                if pw_html and ("jobTuple" in pw_html or "job-listings" in pw_html or len(pw_html) > len(html or "")):
                    html = pw_html
            except Exception as e:
                logger.info(f"[naukri] playwright listing fetch failed ({url[:80]}): {e}")
        if not html:
            return []

        raw_jobs = self._parse_html("naukri", html)

        # Fallback: extract job-listings links directly from anchors if card parsing missed.
        if not raw_jobs:
            soup = BeautifulSoup(html, "html.parser")
            seen = set()
            for a in soup.select("a[href*='job-listings']"):
                href = (a.get("href") or "").strip()
                if not href:
                    continue
                if href.startswith("/"):
                    href = f"https://www.naukri.com{href}"
                if not self._is_naukri_job_page(href):
                    continue
                # normalize away tracking params for dedupe but keep original link
                key = href.split("?")[0]
                if key in seen:
                    continue
                seen.add(key)
                title = a.get_text(" ", strip=True) or a.get("title", "")
                if not title or len(title) < 3:
                    continue
                # skip nav/footer links
                if title.lower() in {"jobs", "job listings", "view all"}:
                    continue
                raw_jobs.append({
                    "title": title,
                    "company": "",
                    "location": "",
                    "salary": None,
                    "description": "",
                    "url": href,
                    "tags": [],
                    "posted_date": "",
                })
                if len(raw_jobs) >= limit:
                    break

        jobs = []
        seen_urls = set()
        for j in raw_jobs:
            u = (j.get("url") or "").strip()
            if not u:
                continue
            u_key = u.split("?")[0]
            if u_key in seen_urls:
                continue
            seen_urls.add(u_key)
            if not self._is_naukri_job_page(u) and "naukri.com" in u.lower():
                # Keep only actual single-job pages from expanded listings.
                continue
            title = str(j.get("title") or "").strip()
            if not title:
                continue
            # The listing page was already discovered from a keyword-targeted query.
            # Keep actual job pages from it even if our keyword matcher misses synonyms.
            if not self._keyword_match(j):
                if not self._is_naukri_job_page(u):
                    continue
                logger.debug(f"[naukri] keeping non-keyword-matching job from targeted listing: {title[:60]}")
            normalized = self._normalize_job(j, "naukri")
            self._attach_contacts(normalized, j)
            if not is_valid_individual_job(
                str(normalized.get("title") or ""), str(normalized.get("url") or "")
            ):
                continue
            if not self._location_match(normalized):
                continue
            jobs.append(normalized)
            if len(jobs) >= limit:
                break
        logger.info(f"[naukri] expanded listing {url[:80]} -> {len(jobs)} jobs")
        return jobs

    def _extract_contacts(self, *texts: str) -> dict:
        combined = "\n".join(str(t) for t in texts if t)
        if not combined:
            return {"contact_email": None, "contact_phone": None}

        email = None
        emails = re.findall(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}", combined)
        for e in emails:
            local = e.lower()
            if any(x in local for x in ["example.com", "noreply", "no-reply", "donotreply", "sentry", "cloudflare", "privacy@", "support@"]):
                continue
            email = e
            break

        phone = None
        phones = re.findall(r"(?:\+\d{1,3}[\s\-.]?)?(?:\(?\d{2,4}\)?[\s\-.]?)\d{3,4}[\s\-.]?\d{3,4}", combined)
        for p in phones:
            digits = re.sub(r"\D", "", p)
            if 8 <= len(digits) <= 15:
                phone = p.strip()
                break

        return {"contact_email": email, "contact_phone": phone}

    def _attach_contacts(self, normalized: dict, raw: dict) -> None:
        # Attach full description when available from the source payload.
        if not normalized.get("description"):
            desc = (
                raw.get("description")
                or raw.get("jobDescription")
                or raw.get("contents")
                or raw.get("content")
                or raw.get("summary")
                or raw.get("snippet")
                or raw.get("body")
                or ""
            )
            if isinstance(desc, str) and desc.strip():
                try:
                    desc_text = BeautifulSoup(desc, "html.parser").get_text(" ", strip=True)
                except Exception:
                    desc_text = desc
                normalized["description"] = desc_text[:12000]
            else:
                normalized["description"] = ""

        text_sources = [
            normalized.get("description"),
            raw.get("description"),
            raw.get("jobDescription"),
            raw.get("content"),
            raw.get("contents"),
            raw.get("summary"),
            raw.get("snippet"),
            raw.get("body"),
            raw.get("company_url"),
            raw.get("url"),
            normalized.get("url"),
        ]
        contacts = self._extract_contacts(*[t for t in text_sources if t])
        if not normalized.get("contact_email"):
            normalized["contact_email"] = contacts["contact_email"]
        if not normalized.get("contact_phone"):
            normalized["contact_phone"] = contacts["contact_phone"]

    def _normalize_job(self, raw: dict, platform: str) -> dict:
        def _final(job: dict) -> dict:
            c = self._clean_company_name(job.get("company") or "")
            if not c:
                c = self._company_from_url(job.get("url") or "")
            job["company"] = c
            job["title"] = re.sub(r"\s+", " ", str(job.get("title") or "")).strip(" -|")
            return job

        method_map = {"remoteok": "api", "remotive": "api", "arbeitnow": "api",
                       "jobicy": "api", "weworkremotely": "rss", "himalayas": "api",
                       "eurojobs": "html", "stepstone": "html", "jobstreet": "html",
                       "wellfound": "html", "themuse": "api", "duckduckgo": "search", "naukri": "search"}

        if platform == "remoteok":
            return _final({
                "title": raw.get("position", raw.get("title", "")),
                "company": raw.get("company", ""),
                "location": raw.get("location") or "Remote",
                "url": raw.get("url", ""),
                "salary": str(raw.get("salary_max", "") or "") if raw.get("salary_max") else None,
                "job_type": "remote" if "remote" in (raw.get("location", "") or "").lower() else "onsite",
                "tags": raw.get("tags", []),
                "posted_date": str(raw.get("date", "")),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        elif platform == "remotive":
            loc = raw.get("candidate_required_location", "")
            return _final({
                "title": raw.get("title", ""),
                "company": raw.get("company_name", ""),
                "location": loc or "Remote",
                "url": raw.get("url", ""),
                "salary": raw.get("salary"),
                "job_type": "remote",
                "tags": raw.get("tags", []),
                "posted_date": raw.get("publication_date", ""),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        elif platform == "arbeitnow":
            loc = raw.get("location", "")
            return _final({
                "title": raw.get("title", ""),
                "company": raw.get("company_name", ""),
                "location": loc,
                "url": raw.get("url", ""),
                "salary": None,
                "job_type": self._infer_job_type(raw),
                "tags": raw.get("tags", []),
                "posted_date": raw.get("created_at", ""),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        elif platform == "jobicy":
            return _final({
                "title": raw.get("jobTitle", raw.get("title", "")),
                "company": raw.get("companyName", raw.get("company", "")),
                "location": raw.get("jobGeo", raw.get("location", "")),
                "url": raw.get("url", raw.get("link", "")),
                "salary": raw.get("salary", raw.get("annualSalaryMin", "")),
                "job_type": self._infer_job_type(raw),
                "tags": raw.get("jobIndustries", raw.get("tags", [])),
                "posted_date": raw.get("pubDate", raw.get("posted_date", "")),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        elif platform == "himalayas":
            return _final({
                "title": raw.get("title", ""),
                "company": raw.get("companyName", ""),
                "location": raw.get("location", ""),
                "url": raw.get("applicationLink", raw.get("url", "")),
                "salary": raw.get("salary", ""),
                "job_type": "remote",
                "tags": raw.get("tags", []),
                "posted_date": raw.get("publishedAt", ""),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        elif platform == "themuse":
            locs = raw.get("locations", [])
            location = locs[0].get("name", "") if locs else ""
            company = raw.get("company", {})
            refs = raw.get("refs", {})
            return _final({
                "title": raw.get("name", ""),
                "company": company.get("name", "") if isinstance(company, dict) else company,
                "location": location,
                "url": refs.get("landing_page", ""),
                "salary": raw.get("salary", ""),
                "job_type": self._infer_job_type(raw),
                "tags": [c.get("name", "") for c in raw.get("categories", []) if isinstance(c, dict)] if raw.get("categories") else [],
                "posted_date": raw.get("publication_date", ""),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        elif platform == "duckduckgo":
            return _final({
                "title": raw.get("title", ""),
                "company": raw.get("company", ""),
                "location": raw.get("location", ""),
                "url": raw.get("url", ""),
                "salary": None,
                "job_type": raw.get("job_type", "remote"),
                "tags": [],
                "posted_date": raw.get("posted_date", ""),
                "platform": platform,
                "source_type": "search",
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })
        else:
            return _final({
                "title": raw.get("title", ""),
                "company": raw.get("company", ""),
                "location": raw.get("location", ""),
                "url": raw.get("url", ""),
                "salary": raw.get("salary"),
                "job_type": self._infer_job_type(raw),
                "tags": raw.get("tags", []),
                "posted_date": raw.get("posted_date", ""),
                "platform": platform,
                "source_type": method_map.get(platform, "api"),
                "scraped_at": datetime.now(timezone.utc).isoformat(),
            })

    def _infer_job_type(self, raw: dict) -> str:
        text = str(raw.get("location", "")) + " " + str(raw.get("title", "")) + str(raw.get("job_type", ""))
        text = text.lower()
        if "remote" in text:
            return "remote"
        if "hybrid" in text:
            return "hybrid"
        if self.remote_only:
            return "remote"
        return "onsite"

    def _location_match(self, job: dict) -> bool:
        if not self.location:
            return True
        loc_q = self.location.strip().lower()
        if not loc_q:
            return True

        job_loc = str(job.get("location", "") or "").lower()
        title = str(job.get("title", "") or job.get("position", "") or job.get("name", "") or "").lower()
        desc = str(job.get("description", "") or job.get("jobDescription", "") or job.get("contents", "") or job.get("summary", "") or "").lower()
        hay = f"{job_loc} {title} {desc}"

        if loc_q in hay:
            return True

        # If user searches for "remote", accept remote-friendly postings.
        if "remote" in loc_q:
            return any(t in hay for t in ["remote", "anywhere", "worldwide", "global", "work from home", "wfh", "distributed"])

        # Unknown location: keep it (don't over-filter sparse sources).
        if not job_loc.strip():
            return True

        # Broad remote jobs can be relevant to a specific location query.
        if any(t in job_loc for t in ["anywhere", "worldwide", "global", "distributed"]):
            return True

        return False

    def _keyword_match(self, raw: dict) -> bool:
        if not self.keywords:
            return True

        title_raw = raw.get("title") or raw.get("position") or raw.get("name") or ""
        if isinstance(title_raw, dict):
            title_raw = title_raw.get("name", "")
        title = str(title_raw).lower()
        tags_list = raw.get("tags", raw.get("jobIndustries", []))
        if isinstance(tags_list, list):
            tags_text = " ".join(t.lower() for t in tags_list if isinstance(t, str))
        else:
            tags_text = str(tags_list).lower()
        company = raw.get("company") or raw.get("company_name") or raw.get("companyName") or ""
        if isinstance(company, dict):
            company = company.get("name", "")
        company = str(company).lower()

        search_text = f"{title} {tags_text} {company}"

        for kw in self.keywords:
            if kw in search_text:
                return True
        return False
