"""Filters that keep only genuine INDIVIDUAL job postings.

Both scrapers (normal and pure) can discover search/listing pages, category
pages, blogs, ads and bulk pages via DuckDuckGo / LLM extraction. These helpers
reject those and only accept single-job URLs/titles.
"""

from __future__ import annotations

import re
from urllib.parse import parse_qs, unquote, urlparse


# ---------------------------------------------------------------------------
# Title checks
# ---------------------------------------------------------------------------

_BULK_TITLE_PATTERNS = [
    # "1,000+ Backend Developer jobs in Pune", "74 Backend Developer jobs"
    re.compile(r"\b\d[\d,]*\+?\s+(new\s+)?(jobs?|openings?|vacancies|roles|positions?)\b", re.I),
    re.compile(r"^\s*\d[\d,.]*\+?\s+.*\bjobs?\b", re.I),
    # "Backend Developer Jobs in Pune", "Backend Developer Job in Pune"
    re.compile(r"\bjobs?\s+in\b", re.I),
    # "Backend Developer Jobs", "Backend Developer Jobs - Pune"
    re.compile(r"\bjobs\b", re.I),
    re.compile(r"\b(job openings?|openings?|vacancies|vacancy|open roles?|open positions?|job opportunities|job board|job search|search jobs|find jobs|browse jobs|latest jobs|jobs hiring|walk[- ]?ins?|walkins?)\b", re.I),
    re.compile(r"\b(jobs|careers)\s+at\b", re.I),
    re.compile(r"\bjoin (our|the) team\b", re.I),
    re.compile(r"\bwork (with|for) us\b", re.I),
    re.compile(r"\bcurrent openings?\b", re.I),
]

_BLOG_TITLE_PATTERNS = [
    re.compile(r"\bhow to\b", re.I),
    re.compile(r"\bwhat (is|does) (a|an)\b", re.I),
    re.compile(r"\binterview questions\b", re.I),
    re.compile(r"\bsalary (guide|in|for|of|range)\b", re.I),
    re.compile(r"\bsalaries\b", re.I),
    re.compile(r"\bresume (template|example|examples|tips|guide)\b", re.I),
    re.compile(r"\bcover letter\b", re.I),
    re.compile(r"\bcareer (advice|guide|tips|blog)\b", re.I),
    re.compile(r"\bjob search (tips|guide|strategy)\b", re.I),
    re.compile(r"\bhiring trends?\b", re.I),
    re.compile(r"\b(top|best)\s+\d+\b", re.I),
    re.compile(r"\b(guide to|complete guide|beginner'?s guide|step[- ]by[- ]step|cheat sheet)\b", re.I),
    re.compile(r"\b(course|training) (review|guide|fees|admission)\b", re.I),
    re.compile(r"\b(blog post|blog article|article on|tutorial for)\b", re.I),
    re.compile(r"\bvs\.?\b", re.I),
]


def looks_like_bulk_job_title(title: str) -> bool:
    t = re.sub(r"\s+", " ", str(title or "")).strip()
    if not t:
        return True
    if t.endswith("?"):
        return True
    for pat in _BULK_TITLE_PATTERNS:
        if pat.search(t):
            return True
    for pat in _BLOG_TITLE_PATTERNS:
        if pat.search(t):
            return True
    return False


# ---------------------------------------------------------------------------
# URL checks
# ---------------------------------------------------------------------------

_ADS_HOSTS = (
    "doubleclick.net",
    "googleadservices.com",
    "googlesyndication.com",
    "amazon-adsystem.com",
    "adservice.google.com",
    "bing.com/aclick",
)

# Content/blog/forum hosts that are not single-job pages.
_CONTENT_HOSTS = {
    "medium.com", "dev.to", "hashnode.dev", "substack.com", "reddit.com",
    "quora.com", "youtube.com", "youtu.be", "wikipedia.org", "udemy.com",
    "coursera.org", "simplilearn.com", "greatlearning.in", "geeksforgeeks.org",
    "interviewbit.com", "scaler.com", "upgrad.com",
}
_ADS_PATH_RE = re.compile(r"^/(aclk|aclick|y\.js|pagead/|adclick|click)(/|$)", re.I)

_BLOG_PATH_RE = re.compile(
    r"/(blog|blogs|article|articles|news|career-advice|careers-advice|resources|"
    r"guide|guides|tips|interview-questions|resume|resume-templates|cover-letters?|"
    r"salary|salaries|community|forum|forums|wiki|glossary|pulse|feed|posts|reviews)(/|$)",
    re.I,
)

# Search / listing paths (do not include /job-listings-<slug> which is a Naukri job)
_LISTING_PATH_RE = re.compile(
    r"(^|/)(job[-_]?search|jobsearch|search/jobs?|jobs/search|search-results?|"
    r"job-results|vacancies|open-positions|current-openings|all-jobs)(/|$)",
    re.I,
)

_LISTING_SLUG_RE = re.compile(
    r"(^|/)[^/]*(?:-jobs-in-|-jobs-at-|-jobs-near-|-vacancies-in-|-job-openings-in-|"
    r"-openings-in-|-jobs-in/|-jobs-at/)[^/]*(/|$)",
    re.I,
)

_EXACT_LISTING_PATHS = {
    "", "/", "/jobs", "/job", "/careers", "/career", "/jobs/", "/career/",
    "/vacancies", "/vacancy", "/openings", "/opening", "/search",
    "/job-search", "/jobs/search", "/careers/jobs", "/join-us",
    "/work-with-us", "/current-openings", "/all-jobs", "/search-results",
}

_SEARCH_QUERY_KEYS = {
    "keywords", "keyword", "q", "query", "search", "k", "l", "location",
    "loc", "page", "start", "offset", "sort", "filter", "filters",
}

_DOC_EXT_RE = re.compile(r"\.(pdf|docx?|xlsx?|pptx?|zip|rar|jpe?g|png|gif)(\?|$)", re.I)


def _split_url(url: str):
    raw = str(url or "").strip()
    if raw.startswith("//"):
        raw = "https:" + raw
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    path = unquote(parsed.path or "").lower()
    query = parse_qs(parsed.query or "")
    return raw, host, path, query


def _host_is(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def _is_linkedin_individual(host: str, path: str) -> bool:
    # Individual: /jobs/view/<id> or /jobs/<slug>-<numeric id>
    if "/jobs/view/" in path:
        return True
    m = re.match(r"^/jobs/(?!search|collections|promoted|similar|recommended|jobs-in-)([^/]+?)-(\d{6,})/?$", path)
    if m:
        slug = m.group(1)
        if "jobs-in-" not in slug and not slug.endswith("-jobs"):
            return True
    return False


def is_valid_job_url(url: str) -> bool:
    raw, host, path, query = _split_url(url)
    if not raw or not path:
        return False
    if _DOC_EXT_RE.search(raw):
        return False

    host_clean = host[4:] if host.startswith("www.") else host
    if host_clean in _CONTENT_HOSTS:
        return False

    # Reject ads / redirect trackers.
    if any(ads in (host + path) for ads in _ADS_HOSTS):
        return False
    if _ADS_PATH_RE.match(path):
        return False

    # Reject blog / article pages.
    if _BLOG_PATH_RE.search(path):
        return False

    # Reject search/listing URL patterns.
    if _LISTING_PATH_RE.search(path):
        return False
    if _LISTING_SLUG_RE.search(path):
        return False
    if path.rstrip("/") in _EXACT_LISTING_PATHS or path in _EXACT_LISTING_PATHS:
        return False

    # Reject search query URLs (but keep job IDs / tracking params).
    if any(k in query for k in _SEARCH_QUERY_KEYS):
        return False

    # Host-specific handling.
    if _host_is(host, "linkedin.com"):
        return _is_linkedin_individual(host, path)

    if _host_is(host, "naukri.com"):
        return path.startswith("/job-listings-") or path.startswith("/job-listings/")

    if _host_is(host, "indeed.com"):
        if path.startswith("/viewjob") or path.startswith("/m/viewjob") or path.startswith("/rc/clk") or path.startswith("/pagead/clk"):
            return "jk" in query or bool(re.search(r"[?&]jk=", raw, re.I))
        return False

    if host.startswith("glassdoor.") or ".glassdoor." in host:
        if path.startswith("/job-listing/") or path.startswith("/partner/joblisting"):
            return True
        return False

    if _host_is(host, "wellfound.com"):
        return bool(re.match(r"^/jobs/[^/]+/?$", path))

    if _host_is(host, "boards.greenhouse.io") or _host_is(host, "job-boards.greenhouse.io"):
        return bool(re.search(r"/jobs/\d+", path))

    if _host_is(host, "jobs.lever.co"):
        segs = [s for s in path.split("/") if s]
        return len(segs) >= 2

    if _host_is(host, "apply.workable.com"):
        return "/j/" in path

    if _host_is(host, "jobs.ashbyhq.com"):
        segs = [s for s in path.split("/") if s]
        return len(segs) >= 2

    # Generic: reject obvious listing/category path endings.
    segs = [s for s in path.split("/") if s]
    if not segs:
        return False
    if any(s in {"search", "jobs-search", "job-search", "advanced-search", "search-results"} for s in segs):
        return False
    if path.rstrip("/").endswith("/jobs") or path.rstrip("/").endswith("/careers"):
        return False
    return True


def is_valid_individual_job(title: str, url: str, source: str = "") -> bool:
    """Return True only for a single real job posting."""
    t = str(title or "").strip()
    u = str(url or "").strip()
    if not t or not u:
        return False
    if looks_like_bulk_job_title(t):
        return False
    if not is_valid_job_url(u):
        return False
    return True


def filter_individual_jobs(
    jobs: list[dict],
    url_field: str = "url",
    title_field: str = "title",
    source: str = "",
) -> list[dict]:
    kept: list[dict] = []
    for job in jobs:
        title = job.get(title_field) or job.get("title") or ""
        url = job.get(url_field) or job.get("url") or job.get("application_link") or ""
        if is_valid_individual_job(str(title), str(url), source=source):
            kept.append(job)
    return kept
