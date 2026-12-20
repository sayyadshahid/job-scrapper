import re
from urllib.parse import quote_plus

from ddgs import DDGS


ROLE_TERMS = [
    "HR",
    "human resources",
    "recruiter",
    "talent acquisition",
    "hiring manager",
    "engineering manager",
    "team lead",
    "tech lead",
    "CTO",
    "head of engineering",
]


def _clean_company(company: str) -> str:
    c = re.sub(r"\s+", " ", (company or "")).strip(" -|,")
    c = re.sub(r"\s*\([^)]*\)\s*$", "", c).strip()
    # drop common suffix noise
    c = re.sub(r"\b(pvt\.?\s*ltd\.?|private limited|inc\.?|llc|ltd\.?|limited)\b", "", c, flags=re.I).strip(" -|,")
    return c.strip()


def _guess_role(text: str) -> str:
    t = (text or "").lower()
    checks = [
        ("recruiter", "Recruiter"),
        ("talent acquisition", "Talent Acquisition"),
        ("human resources", "HR"),
        (" hr ", "HR"),
        ("hiring manager", "Hiring Manager"),
        ("engineering manager", "Engineering Manager"),
        ("head of engineering", "Head of Engineering"),
        ("tech lead", "Tech Lead"),
        ("team lead", "Team Lead"),
        ("cto", "CTO"),
        ("chief technology officer", "CTO"),
        ("people operations", "HR / People Ops"),
    ]
    padded = f" {t} "
    for needle, label in checks:
        if needle in padded or needle in t:
            return label
    return "Relevant contact"


def _name_from_title(title: str) -> str:
    t = (title or "").strip()
    # Common formats: "Name - Role - Company | LinkedIn", "Name | LinkedIn"
    t = re.sub(r"\s*[|\-–]\s*LinkedIn\s*$", "", t, flags=re.I).strip()
    parts = re.split(r"\s+[|\-–]\s+", t)
    if parts:
        candidate = parts[0].strip()
        # Avoid generic titles
        if candidate and "linkedin" not in candidate.lower() and len(candidate.split()) <= 6:
            return candidate
    return t[:80]


def search_linkedin_profiles(company: str, role: str = "", location: str = "", limit: int = 5) -> list[dict]:
    company_clean = _clean_company(company)
    if not company_clean:
        return []

    role_hint = (role or "").strip()
    loc = (location or "").strip()
    queries = []
    # Prioritize role-specific, decision-maker searches
    for person_role in [
        "recruiter",
        "talent acquisition",
        "HR manager",
        "hiring manager",
        "engineering manager",
        "team lead",
        "CTO",
    ]:
        q = f'site:linkedin.com/in "{company_clean}" "{person_role}"'
        if loc:
            q += f' "{loc}"'
        if role_hint:
            q += f' "{role_hint.split()[0]}"'
        queries.append(q)

    # fallback broader query
    base = f'site:linkedin.com/in "{company_clean}" (recruiter OR HR OR "hiring manager" OR "engineering manager" OR "team lead" OR CTO)'
    if loc:
        base += f' "{loc}"'
    queries.append(base)

    seen_urls = set()
    results: list[dict] = []

    with DDGS() as ddgs:
        for query in queries:
            if len(results) >= limit:
                break
            try:
                hits = list(ddgs.text(query, max_results=10))
            except Exception:
                continue
            for hit in hits:
                url = (hit.get("href") or hit.get("link") or "").strip()
                if not url:
                    continue
                low = url.lower()
                if "linkedin.com/in/" not in low:
                    continue
                # normalize URL
                url = url.split("?")[0].rstrip("/")
                if url in seen_urls:
                    continue
                title = (hit.get("title") or "").strip()
                snippet = (hit.get("body") or hit.get("snippet") or "").strip()
                text = f"{title} {snippet}".lower()
                # make sure it's related to target company when possible
                if company_clean.lower() not in text and len(results) >= 2:
                    # allow some but prefer company-matching
                    continue
                seen_urls.add(url)
                name = _name_from_title(title)
                results.append({
                    "name": name or "LinkedIn Profile",
                    "title": title,
                    "role_hint": _guess_role(f"{title} {snippet}"),
                    "company": company_clean,
                    "location": loc,
                    "profile_url": url,
                    "snippet": snippet[:300],
                    "search_url": f"https://www.linkedin.com/search/results/people/?keywords={quote_plus(company_clean + ' ' + _guess_role(title + ' ' + snippet))}",
                })
                if len(results) >= limit:
                    break

    # If DDG gave nothing, provide a useful direct LinkedIn search link result fallback (no fake profiles).
    if not results:
        for person_role in ["Recruiter", "HR", "Hiring Manager", "Engineering Manager", "CTO"]:
            results.append({
                "name": f"Search {person_role}s at {company_clean}",
                "title": f"{person_role} at {company_clean}",
                "role_hint": person_role,
                "company": company_clean,
                "location": loc,
                "profile_url": f"https://www.linkedin.com/search/results/people/?keywords={quote_plus(company_clean + ' ' + person_role + (' ' + loc if loc else ''))}",
                "snippet": "Direct LinkedIn people search link (open and connect).",
                "search_url": f"https://www.linkedin.com/search/results/people/?keywords={quote_plus(company_clean + ' ' + person_role + (' ' + loc if loc else ''))}",
                "is_search_link": True,
            })
            if len(results) >= limit:
                break
    return results[:limit]
