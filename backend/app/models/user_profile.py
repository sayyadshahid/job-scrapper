from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy.sql import func

from app.core.database import Base


class UserProfile(Base):
    __tablename__ = "user_profiles"
    id = Column(Integer, primary_key=True, index=True)
    resume_text = Column(Text, nullable=True)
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
    latex_template = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now())
