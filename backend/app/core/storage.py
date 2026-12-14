"""Local disk storage for uploaded resume files."""

import os
import re
import uuid
from datetime import datetime, timezone

# Allow overriding the location (e.g. a mounted volume) via env.
_ENV_DIR = "RESUME_UPLOAD_DIR"


def resume_upload_dir() -> str:
    """Absolute directory where uploaded resume files are stored."""
    configured = os.getenv(_ENV_DIR)
    if configured:
        return configured
    # Anchor to the backend project root: <root>/uploads/resumes
    backend_root = os.path.dirname(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    )
    return os.path.join(backend_root, "uploads", "resumes")


def _safe_extension(filename: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    if re.fullmatch(r"\.[a-z0-9]{1,10}", ext):
        return ext
    return ""


def save_resume_file(original_filename: str, content: bytes) -> tuple[str, int]:
    """Persist an uploaded resume and return (stored_name, size_in_bytes)."""
    directory = resume_upload_dir()
    os.makedirs(directory, exist_ok=True)

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    stored_name = f"{stamp}_{uuid.uuid4().hex[:12]}{_safe_extension(original_filename)}"
    with open(os.path.join(directory, stored_name), "wb") as f:
        f.write(content)
    return stored_name, len(content)


def resolve_resume_file(stored_name: str | None) -> str | None:
    """Absolute path for a stored file, guarding against path traversal."""
    if not stored_name:
        return None
    safe_name = os.path.basename(stored_name)
    if not safe_name or safe_name != stored_name:
        return None
    return os.path.join(resume_upload_dir(), safe_name)


def delete_resume_file(stored_name: str | None) -> None:
    """Best-effort removal of a stored resume file."""
    path = resolve_resume_file(stored_name)
    if not path:
        return
    try:
        if os.path.isfile(path):
            os.remove(path)
    except OSError as e:
        print(f"Failed to delete resume file {stored_name}: {e}")
