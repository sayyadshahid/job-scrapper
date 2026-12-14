from datetime import datetime

from pydantic import BaseModel, ConfigDict


class ProfileSchema(BaseModel):
    resume_text: str = ""
    full_name: str = ""
    title: str = ""
    location: str = ""
    email: str = ""
    phone: str = ""
    linkedin: str = ""
    github: str = ""
    portfolio: str = ""
    skills: str = ""
    bio: str = ""
    latex_template: str = ""


class ResumeParseRequest(BaseModel):
    resume_text: str


class ResumeParseResponse(BaseModel):
    full_name: str = ""
    title: str = ""
    location: str = ""
    email: str = ""
    phone: str = ""
    linkedin: str = ""
    github: str = ""
    portfolio: str = ""
    skills: str = ""
    bio: str = ""


class ResumeParseFileResponse(ResumeParseResponse):
    resume_text: str = ""
    latex_template: str = ""
    version_id: int | None = None
    source_filename: str = ""


class ResumeVersionSummary(BaseModel):
    id: int
    full_name: str = ""
    title: str = ""
    created_at: datetime
    resume_chars: int = 0
    has_latex: bool = False
    source_filename: str = ""
    has_file: bool = False


class ResumeVersionDetail(ProfileSchema):
    id: int
    created_at: datetime
    source_filename: str = ""
    mime_type: str = ""
    file_size: int = 0
    has_file: bool = False

    model_config = ConfigDict(from_attributes=True)


class JdTextResponse(BaseModel):
    text: str = ""
    filename: str = ""


class CompileLatexRequest(BaseModel):
    latex: str


class TailorResumeRequest(BaseModel):
    job_description: str
    job_title: str = ""
    company: str = ""
    latex_template: str = ""


class TailorResumeResponse(BaseModel):
    latex_template: str
    ats_score: int | None = None
    ats_missing: str = ""
    compile_error: str = ""


class LatexPreviewResponse(BaseModel):
    pages: list[str] = []
    compile_error: str = ""
