"""LaTeX compilation helpers shared by the resume endpoints."""

import os
import re
import shutil
import subprocess
import tempfile


def compile_latex_to_pdf(latex: str) -> tuple[bytes | None, str]:
    """Compile a LaTeX document to PDF in an isolated temp dir (no shell escape)."""
    workdir = tempfile.mkdtemp(prefix="resume_")
    try:
        with open(os.path.join(workdir, "resume.tex"), "w", encoding="utf-8") as f:
            f.write(latex)

        error = ""
        # Run twice so internal references/links resolve.
        for _ in range(2):
            proc = subprocess.run(
                [
                    "pdflatex",
                    "-no-shell-escape",
                    "-interaction=nonstopmode",
                    "-halt-on-error",
                    "resume.tex",
                ],
                cwd=workdir,
                capture_output=True,
                text=True,
                timeout=120,
            )
            if proc.returncode != 0:
                error = (proc.stdout or "") + "\n" + (proc.stderr or "")
                break

        pdf_path = os.path.join(workdir, "resume.pdf")
        if os.path.exists(pdf_path):
            with open(pdf_path, "rb") as f:
                return f.read(), ""
        return None, error.strip() or "pdflatex did not produce a PDF."
    except subprocess.TimeoutExpired:
        return None, "LaTeX compilation timed out."
    except FileNotFoundError:
        return None, "pdflatex is not installed on the server."
    except Exception as e:
        return None, str(e)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def safe_filename(text: str, limit: int = 40) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", text or "").strip("_")
    return cleaned[:limit] or "resume"


def render_pdf_pages(pdf_bytes: bytes, scale: float = 2.0, max_pages: int = 5) -> list[bytes]:
    """Rasterise PDF pages to PNG bytes for a read-only, non-interactive preview."""
    import io

    import pypdfium2 as pdfium

    pages: list[bytes] = []
    document = pdfium.PdfDocument(pdf_bytes)
    try:
        for index in range(min(len(document), max_pages)):
            bitmap = document[index].render(scale=scale)
            try:
                image = bitmap.to_pil()
                buffer = io.BytesIO()
                image.save(buffer, format="PNG", optimize=True)
                pages.append(buffer.getvalue())
            finally:
                bitmap.close()
    finally:
        document.close()
    return pages

