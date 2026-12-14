from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy.sql import func

from app.core.database import Base


class ResumeVersion(Base):
    """A saved snapshot of a user's resume/profile for history switching."""

    __tablename__ = "resume_versions"

    id = Column(Integer, primary_key=True, index=True)
    full_name = Column(String, nullable=True)
    title = Column(String, nullable=True)
    location = Column(String, nullable=True)
    email = Column(String, nullable=True)
    phone = Column(String, nullable=True)
    linkedin = Column(String, nullable=True)
    github = Column(String, nullable=True)
    portfolio = Column(String, nullable=True)
    skills = Column(Text, nullable=True)
    bio = Column(Text, nullable=True)
    resume_text = Column(Text, nullable=True)
    latex_template = Column(Text, nullable=True)
    source_filename = Column(String, nullable=True)
    stored_name = Column(String, nullable=True)
    mime_type = Column(String, nullable=True)
    file_size = Column(Integer, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
