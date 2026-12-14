from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.core.database import engine
from app.models import Base  # ensures models are registered
from app.routes.job_routes import router as job_router
from app.routes.profile_routes import router as profile_router
from app.routes.pure_scraper_routes import router as pure_scraper_router
from app.routes.terminal_routes import router as terminal_router

# Create DB tables
Base.metadata.create_all(bind=engine)

# Lightweight startup migration for existing Postgres databases (no Alembic).
with engine.begin() as conn:
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS posted_time VARCHAR;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_email VARCHAR;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_phone VARCHAR;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_website VARCHAR;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS status VARCHAR DEFAULT 'saved';"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS applied_at TIMESTAMP WITH TIME ZONE;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMP WITH TIME ZONE;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS next_follow_up_at TIMESTAMP WITH TIME ZONE;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS notes TEXT;"))
    conn.execute(text("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMP WITH TIME ZONE;"))
    conn.execute(text("UPDATE jobs SET status = 'saved' WHERE status IS NULL;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS full_name VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS title VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS location VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS email VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS phone VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS linkedin VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS github VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS portfolio VARCHAR;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS skills TEXT;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS bio TEXT;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS latex_template TEXT;"))
    conn.execute(text("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();"))
    conn.execute(text("ALTER TABLE resume_versions ADD COLUMN IF NOT EXISTS source_filename VARCHAR;"))
    conn.execute(text("ALTER TABLE resume_versions ADD COLUMN IF NOT EXISTS stored_name VARCHAR;"))
    conn.execute(text("ALTER TABLE resume_versions ADD COLUMN IF NOT EXISTS mime_type VARCHAR;"))
    conn.execute(text("ALTER TABLE resume_versions ADD COLUMN IF NOT EXISTS file_size INTEGER;"))

app = FastAPI(title="Job Scraper API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Disposition",
        "X-ATS-Score",
        "X-ATS-Missing",
        "X-Compile-Error",
    ],
)

app.include_router(job_router)
app.include_router(profile_router)
app.include_router(pure_scraper_router)
app.include_router(terminal_router)
