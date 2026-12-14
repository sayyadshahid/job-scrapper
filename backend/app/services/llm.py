import os
import re
import json
from langchain_openai import ChatOpenAI
from langchain_core.prompts import PromptTemplate
from langchain_core.output_parsers import JsonOutputParser, StrOutputParser

def get_llm(temperature: float = 0.2):
    api_key = os.getenv("DEEPSEEK_API_KEY")
    return ChatOpenAI(
        model="deepseek-chat",
        openai_api_key=api_key,
        openai_api_base="https://api.deepseek.com/v1",
        temperature=temperature,
    )

def _latex_to_plain_text(text: str) -> str:
    """Best-effort LaTeX -> plain text for more reliable ATS scoring."""
    if not text:
        return ""
    if "\\documentclass" not in text and "\\begin{" not in text:
        return text
    cleaned = re.sub(r"(?m)^%.*$", " ", text)
    cleaned = re.sub(r"\\(textbf|textit|emph|underline|href|section\*?|subsection\*?|item)\*?(?:\[[^\]]*\])?\{([^{}]*)\}", r" \2 ", cleaned)
    cleaned = re.sub(r"\\[a-zA-Z]+\*?(?:\[[^\]]*\])?(?:\{([^{}]*)\})?", r" \1 ", cleaned)
    cleaned = cleaned.replace("\\\\", "\n").replace("&", " ")
    cleaned = re.sub(r"[{}$^_~#]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:12000]


def analyze_resume_match(job_desc: str, resume_text: str) -> dict:
    llm = get_llm()
    resume_for_scoring = _latex_to_plain_text(resume_text)
    prompt = PromptTemplate(
        template="""You are a strict ATS (Applicant Tracking System) evaluator. Score how well the resume matches the job description.

Scoring rubric (total 100):
- Core skills/tools match (40): how many required JD skills/tools appear clearly in the resume.
- Relevant experience & responsibilities match (30): how well the resume evidence matches the role's duties.
- Role/title/domain alignment (15): seniority, domain, and role fit.
- Keywords & ATS readiness (15): presence of important JD keywords/phrasing.

Be consistent and evidence-based. Do not reward vague claims.

Job Description:
{job_desc}

Resume:
{resume}

Return ONLY a valid JSON object with keys:
- score: integer 0-100
- missing_keywords: comma-separated string of the 8 most important missing JD keywords/skills/phrases (highest impact first)""",
        input_variables=["job_desc", "resume"]
    )
    chain = prompt | llm | JsonOutputParser()
    try:
        result = chain.invoke({"job_desc": job_desc, "resume": resume_for_scoring})
        score = result.get("score", 0)
        try:
            score = int(round(float(score)))
        except Exception:
            score = 0
        score = max(0, min(100, score))
        return {
            "score": score,
            "missing_keywords": result.get("missing_keywords", "") or "",
        }
    except Exception as e:
        print(f"Error analyzing resume: {e}")
        return {"score": 0, "missing_keywords": ""}

def parse_resume(resume_text: str) -> dict:
    llm = get_llm()
    prompt = PromptTemplate(
        template="""You are a resume parsing expert. Extract structured information from the following resume text.

Resume:
{resume}

Return ONLY a valid JSON object with these exact keys (use empty string if not found):
- full_name: the person's full name
- title: their professional title or headline
- location: their location (city, state/country)
- email: email address
- phone: phone number
- linkedin: LinkedIn profile URL
- github: GitHub profile URL
- portfolio: portfolio or personal website URL
- skills: a comprehensive comma-separated list of ALL keywords found anywhere in the resume. Include every programming language, framework, library, tool, database, cloud platform, technology, methodology, certification, domain/expertise area, and relevant soft skill. Do not summarize, deduplicate loosely, or omit any keyword.
- bio: a brief 2-3 sentence professional summary extracted from the resume""",
        input_variables=["resume"]
    )
    chain = prompt | llm | JsonOutputParser()
    try:
        result = chain.invoke({"resume": resume_text})
        return {
            "full_name": result.get("full_name", ""),
            "title": result.get("title", ""),
            "location": result.get("location", ""),
            "email": result.get("email", ""),
            "phone": result.get("phone", ""),
            "linkedin": result.get("linkedin", ""),
            "github": result.get("github", ""),
            "portfolio": result.get("portfolio", ""),
            "skills": result.get("skills", ""),
            "bio": result.get("bio", ""),
        }
    except Exception as e:
        # Surface the failure so the UI can tell the user parsing did not work
        # (e.g. an invalid/expired API key) instead of silently losing keywords.
        print(f"Error parsing resume: {e}")
        raise


def _strip_code_fences(text: str) -> str:
    """Remove markdown code fences an LLM may wrap around LaTeX."""
    text = (text or "").strip()
    text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
    text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _extract_latex_document(text: str) -> str:
    """Return only the LaTeX document body from an LLM response."""
    cleaned = _strip_code_fences(text)
    start = cleaned.find("\\documentclass")
    end = cleaned.rfind("\\end{document}")
    if start != -1 and end != -1:
        cleaned = cleaned[start:end + len("\\end{document}")]
    return cleaned.strip()


def generate_latex_resume(
    resume_text: str,
    profile: dict | None = None,
    base_template: str = "",
) -> str:
    """Build a compilable LaTeX resume that faithfully represents ``resume_text``.

    When ``base_template`` is a LaTeX document, its preamble/style is preserved
    as a formatting base and only the body content is rewritten to match this
    candidate. Otherwise a clean, ATS-friendly template is generated from scratch.
    """
    profile = profile or {}
    base_template = (base_template or "").strip()
    has_base = "\\documentclass" in base_template

    if has_base:
        format_instructions = (
            "Preserve the ENTIRE preamble and visual style from the formatting base below "
            "(documentclass, every package, colors, macros, title/header formatting, geometry, "
            "spacing). Keep the same look and feel, but rewrite ALL body content so it "
            "accurately represents THIS candidate. Remove any content from the base that does "
            "not belong to this candidate."
        )
        base_section = (
            "\nFORMATTING BASE (style reference only — do NOT copy its factual content):\n"
            f"{base_template}\n"
        )
    else:
        format_instructions = (
            "Use a clean, professional, single-page style: letterpaper with small margins, a "
            "centered name header with contact links, and section headings with a thin rule. "
            "Load only standard packages such as geometry, enumitem, titlesec, xcolor, "
            "hyperref and ulem."
        )
        base_section = ""

    llm = get_llm(temperature=0.2)
    prompt = PromptTemplate(
        template=r"""You are an expert LaTeX resume writer. Produce a complete, one-page, ATS-friendly LaTeX resume that faithfully represents the candidate below.

STRICT RULES:
1. Return ONLY the complete, compilable LaTeX document. No markdown fences, no commentary.
2. Use ONLY facts from the candidate profile and resume text. Never invent employers, job titles, dates, degrees, certifications, projects, metrics, or skills.
3. Escape LaTeX special characters in all text: ampersand as \&, percent as \%, dollar as \$, hash as \#, underscore as \_, tilde as \textasciitilde, caret as \textasciicircum, backslash as \textbackslash.
4. Keep the resume to ONE page. Tighten wording instead of overflowing.
5. The output must compile with pdflatex.
6. Include only the sections that have real content: Summary, Technical Skills, Experience, Projects, Education, Certifications/Awards.

FORMATTING INSTRUCTIONS:
{format_instructions}
{base_section}
CANDIDATE PROFILE:
Name: {full_name}
Title: {title}
Location: {location}
Email: {email}
Phone: {phone}
LinkedIn: {linkedin}
GitHub: {github}
Portfolio: {portfolio}
Skills: {skills}
Summary: {bio}

RESUME TEXT (authoritative source):
{resume_text}

Return the complete LaTeX document now:""",
        input_variables=[
            "format_instructions",
            "base_section",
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
            "resume_text",
        ],
    )
    chain = prompt | llm | StrOutputParser()
    result = chain.invoke(
        {
            "format_instructions": format_instructions,
            "base_section": base_section,
            "full_name": profile.get("full_name", "") or "",
            "title": profile.get("title", "") or "",
            "location": profile.get("location", "") or "",
            "email": profile.get("email", "") or "",
            "phone": profile.get("phone", "") or "",
            "linkedin": profile.get("linkedin", "") or "",
            "github": profile.get("github", "") or "",
            "portfolio": profile.get("portfolio", "") or "",
            "skills": profile.get("skills", "") or "",
            "bio": profile.get("bio", "") or "",
            "resume_text": resume_text or "",
        }
    )
    return _extract_latex_document(result)


def tailor_latex_resume(
    latex_template: str,
    job_title: str,
    company: str,
    job_description: str,
    resume_text: str = "",
    missing_keywords: str = "",
) -> str:
    """Rewrite the candidate's LaTeX resume to align with a specific job description.

    The model edits content (summary, skills, bullets) and must keep the
    document compilable. It must not fabricate employers, dates or degrees.
    """
    llm = get_llm(temperature=0.4)
    prompt = PromptTemplate(
        template=r"""You are an elite ATS resume optimizer and LaTeX specialist. Tailor the candidate's existing LaTeX resume for a specific job description with one goal: maximize ATS keyword match and recruiter relevance while remaining 100% truthful.

TARGET OUTCOME:
- The tailored resume should score 75%+ ATS match against this job description.
- Aggressively mirror the JD's exact terminology, skill names, tools, and action verbs wherever they truthfully apply to the candidate.
- Prioritize the missing/important keywords listed below.

STRICT RULES:
1. Return ONLY the complete, compilable LaTeX document. No markdown fences, no commentary.
2. Preserve the ENTIRE preamble exactly (documentclass, every \usepackage, \definecolor, \newcommand, \titleformat, \titlespacing, \setlist, geometry, etc.). Do NOT remove or rename packages/macros.
3. Do NOT invent employers, job titles, dates, degrees, certifications, awards, or fake metrics. Do NOT fabricate projects that do not exist in the original resume.
4. You MAY rewrite, reorder, expand, or replace existing content to surface JD-relevant truth:
   - Rewrite the Summary to be laser-targeted to "{job_title}" at "{company}", using the JD's most important keywords that match the candidate's real background.
   - Rebuild Technical Skills so JD-relevant skills appear first. Group/rename lines to match JD categories when useful. Include exact JD keyword forms (e.g. "REST APIs", "CI/CD", "PostgreSQL") when supported by the candidate's experience or adjacent tools already present.
   - Rewrite experience/project bullets to include JD keywords, responsibilities, and impact language. Keep facts true; rephrase aggressively.
   - You may replace weak bullets with stronger JD-aligned bullets grounded in the same role/project.
   - You may add at most 1-2 bullets total across the whole resume ONLY when directly supported by existing experience/stack.
   - You may add a skill/keyword to Skills if it is a truthful synonym or directly adjacent to evidence in the resume (e.g. REST APIs from FastAPI/Django work, GitHub Actions from CI/CD, SQL from PostgreSQL, Agile collaboration from team delivery). Do NOT add unrelated technologies.
5. Cover as many of these missing/important JD keywords as truthfully possible: {missing_keywords}
6. Keep contact details, links, and certificate unchanged unless a small formatting fix is required for LaTeX safety.
7. Escape LaTeX special characters in any new text (\&, \%, \$, \#, \_, \textasciitilde{{}}, \textbackslash{{}}). Do not break braces.
8. Keep using \textbf{{}}, \textit{{}}, and \% exactly like the original. The output must compile with pdflatex.
9. Keep the resume to ONE page. Be concise; tighten wording instead of inflating length.

JOB TITLE: {job_title}
COMPANY: {company}

JOB DESCRIPTION:
{job_description}

MISSING / IMPORTANT KEYWORDS TO COVER:
{missing_keywords}

CANDIDATE RESUME (plain text, reference only):
{resume_text}

ORIGINAL LATEX RESUME:
{latex_template}

Return the complete tailored LaTeX document now:""",
        input_variables=["job_title", "company", "job_description", "resume_text", "latex_template", "missing_keywords"],
    )
    chain = prompt | llm | StrOutputParser()
    result = chain.invoke({
        "job_title": job_title or "",
        "company": company or "",
        "job_description": job_description or "",
        "resume_text": resume_text or "",
        "latex_template": latex_template,
        "missing_keywords": missing_keywords or "None provided - infer the most important keywords from the job description.",
    })

    cleaned = _strip_code_fences(result)
    start = cleaned.find("\\documentclass")
    end = cleaned.rfind("\\end{document}")
    if start != -1 and end != -1:
        cleaned = cleaned[start:end + len("\\end{document}")]
    return cleaned.strip()


def generate_cold_email(job_desc: str, resume_text: str, contact_info: str) -> str:
    llm = get_llm()
    prompt = PromptTemplate(
        template="You are an expert career coach helping a candidate write a cold email to a recruiter.\n\nHere is the Job Description:\n{job_desc}\n\nHere is the Contact Info of the recruiter (if any):\n{contact_info}\n\nHere is the candidate's Resume:\n{resume}\n\nWrite a concise, highly professional cold outreach email to the recruiter. Keep it under 150 words. Focus on the candidate's strengths that directly match the job description. Do not include placeholders like [Your Name] if you can infer it from the resume, but use placeholders if the information is completely missing.",
        input_variables=["job_desc", "resume", "contact_info"]
    )
    chain = prompt | llm | StrOutputParser()
    try:
        result = chain.invoke({"job_desc": job_desc, "resume": resume_text, "contact_info": contact_info})
        return result
    except Exception as e:
        print(f"Error generating email: {e}")
        return "Error generating email draft."
