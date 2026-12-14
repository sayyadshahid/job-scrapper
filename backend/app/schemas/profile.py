from pydantic import BaseModel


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
