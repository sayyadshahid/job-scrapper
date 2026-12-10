import os
import re
import json
from langchain_openai import ChatOpenAI
from langchain_core.prompts import PromptTemplate
from langchain_core.output_parsers import JsonOutputParser, StrOutputParser

def get_llm():
    api_key = os.getenv("DEEPSEEK_API_KEY")
    return ChatOpenAI(
        model="deepseek-chat",
        openai_api_key=api_key,
        openai_api_base="https://api.deepseek.com/v1",
        temperature=0.2
    )

def analyze_resume_match(job_desc: str, resume_text: str) -> dict:
    llm = get_llm()
    prompt = PromptTemplate(
        template="You are an expert ATS (Applicant Tracking System) optimizer. Given the following Job Description and the User's Resume, provide a match score from 0 to 100 based on how well the resume matches the job. Also, identify up to 5 critical missing keywords or skills from the job description that are missing in the resume.\n\nJob Description:\n{job_desc}\n\nResume:\n{resume}\n\nReturn ONLY a valid JSON object with the keys 'score' (an integer) and 'missing_keywords' (a comma-separated string).",
        input_variables=["job_desc", "resume"]
    )
    chain = prompt | llm | JsonOutputParser()
    try:
        result = chain.invoke({"job_desc": job_desc, "resume": resume_text})
        return {
            "score": result.get("score", 0),
            "missing_keywords": result.get("missing_keywords", "")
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


def tailor_latex_resume(
    latex_template: str,
    job_title: str,
    company: str,
    job_description: str,
    resume_text: str = "",
) -> str:
    """Rewrite the candidate's LaTeX resume to align with a specific job description.

    The model edits only content (summary, skills, bullets) and must keep the
    document compilable. It must not fabricate employers, dates or degrees.
    """
    llm = get_llm()
    prompt = PromptTemplate(
        template=r"""You are an expert resume editor and LaTeX specialist. Tailor the candidate's existing LaTeX resume to a specific job description so it matches more ATS keywords, while staying 100% truthful.

STRICT RULES:
1. Return ONLY the complete, compilable LaTeX document. No markdown fences, no commentary.
2. Preserve the ENTIRE preamble exactly (documentclass, every \usepackage, \definecolor, \newcommand, \titleformat, \titlespacing, \setlist, geometry, etc.). Do NOT change fonts, margins, packages, or macros.
3. Edit only the CONTENT: Summary, Technical Skills, Experience bullets, Projects bullets. Keep the same sections and entries. Do not invent employers, job titles, dates, degrees, certifications, metrics, or whole new projects.
4. Rewrite the Summary to target the role "{job_title}" at "{company}", leading with the strongest JD-relevant skills that the candidate genuinely has.
5. Reorder and expand the Technical Skills lines so JD-relevant technologies come first. You may add a synonym or closely related tool ONLY when clearly supported by the candidate's existing experience (e.g. JD says "REST APIs" and resume already has FastAPI/Django). Never invent a technology the candidate has no basis for.
6. Rewrite existing experience/project bullets to naturally include the job description's important keywords, action verbs and terminology, preserving all original facts and metrics.
7. Leave contact details, links and the certificate unchanged.
8. Escape LaTeX special characters in any new text (\&, \%, \$, \#, \_, \textasciitilde{{}}, \textbackslash{{}}).
9. Keep using \textbf{{}}, \textit{{}}, and \% exactly like the original. The output must compile with pdflatex.
10. Keep the resume length the SAME as the original and make it fit on ONE page. Do NOT add new bullet points or sections; rephrase/replace existing lines concisely instead of lengthening them.

JOB TITLE: {job_title}
COMPANY: {company}

JOB DESCRIPTION:
{job_description}

CANDIDATE RESUME (plain text, reference only):
{resume_text}

ORIGINAL LATEX RESUME:
{latex_template}

Return the complete tailored LaTeX document now:""",
        input_variables=["job_title", "company", "job_description", "resume_text", "latex_template"],
    )
    chain = prompt | llm | StrOutputParser()
    result = chain.invoke({
        "job_title": job_title or "",
        "company": company or "",
        "job_description": job_description or "",
        "resume_text": resume_text or "",
        "latex_template": latex_template,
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
