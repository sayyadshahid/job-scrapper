# Job Scraper Pro

A full-stack job search workspace that helps you discover roles, track applications, and tailor your resume for each opportunity — all from one dashboard.

Built with a **FastAPI** backend, a **Next.js** frontend, and **PostgreSQL** for persistent storage, Job Scraper Pro combines multi-source job scraping with practical candidate tools like resume parsing, LaTeX-based resume tailoring, email drafting, and application tracking.

---

## Highlights

- **Smart job search** — Scrape and collect job listings using configurable search criteria (role, location, site, work model, date posted, experience level).
- **Pure scraper mode** — Run keyword-driven scraping across supported platforms through a dedicated scraping workflow.
- **Application history & tracking** — Save jobs, review them later, and update application status/notes over time.
- **Profile-driven workflow** — Store your professional profile once and reuse it across search, tailoring, and outreach.
- **Resume parsing** — Extract profile/resume information from pasted text or uploaded files.
- **Resume tailoring for a JD** — Generate a tailored LaTeX resume for a specific job description and company.
- **LaTeX compile & preview** — Compile resume LaTeX to PDF and preview output before downloading.
- **Resume version history** — Keep track of generated/uploaded resume versions and retrieve files when needed.
- **Email draft assistance** — Generate a draft outreach email for a saved job.
- **Built-in backend terminal** — Open a web terminal panel connected to the backend container/environment for operational tasks.
- **Docker-ready setup** — Run the full stack (frontend, backend, database) with Docker Compose.

---

## Tech Stack

### Frontend
- **Next.js 16** (App Router)
- **React 19**
- **TypeScript**
- **Tailwind CSS 4**
- **Axios** for API communication
- **Lucide React** for icons
- **xterm.js** for the integrated terminal UI

### Backend
- **FastAPI**
- **SQLAlchemy**
- **PostgreSQL**
- **Pydantic** for request/response schemas
- **Playwright / BeautifulSoup / DDGS / feed parsing** for scraping workflows
- **LangChain + OpenAI-compatible client** (configured for DeepSeek) for LLM-powered features
- **PyPDF / python-docx / Pillow** for document handling

### Infrastructure
- **Docker Compose** for local orchestration
- **PostgreSQL 15** as the primary database

---

## Project Structure

```text
job-scrapper/
├── backend/
│   ├── app/
│   │   ├── api/                # API route modules
│   │   ├── controllers/        # Request handling / orchestration
│   │   ├── core/               # Database, storage, utilities
│   │   ├── models/             # SQLAlchemy models
│   │   ├── routes/             # FastAPI routers
│   │   ├── schemas/            # Pydantic schemas
│   │   ├── services/           # Scraping, LLM, LaTeX, action-layer logic
│   │   └── main.py             # App entrypoint
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── app/                # Next.js app routes (search, history, profile, etc.)
│   │   ├── components/         # UI components and feature panels
│   │   └── services/           # API client
│   ├── Dockerfile
│   └── package.json
├── docker-compose.yml
├── APPLY_AGENT_PLAN.md         # Planned automation/apply-agent roadmap
└── README.md
```

---

## Core Features

### 1. Search & Discovery
Use the **Search** page to run job searches with structured criteria. Results are returned in a unified workspace where you can review roles and save promising opportunities.

### 2. Saved Jobs & History
The **History** page keeps your saved jobs in one place. You can revisit listings, update tracking details, and manage your application pipeline.

### 3. Profile Management
The **Profile** page stores the information used across the app, including:
- Basic personal/contact details
- Professional summary and skills
- Resume text
- LaTeX resume template

### 4. Resume Tools
Job Scraper Pro includes resume-focused utilities to speed up applications:
- Parse resume content from text or uploaded files
- Extract text from uploaded documents
- Tailor a resume to a job description
- Compile LaTeX into a PDF
- Preview rendered LaTeX output
- Browse and reuse resume history

### 5. Pure Scraper
The **Pure Scraper** page provides a focused interface for keyword/platform-based scraping runs, separate from the main search workflow.

### 6. Integrated Terminal
A built-in terminal panel is available from the app shell for backend-side operational access during development.

---

## Getting Started

### Prerequisites

- **Docker** and **Docker Compose** (recommended)
- Or, for local development:
  - **Python 3.10+**
  - **Node.js 20+**
  - **PostgreSQL 15+**

### Option 1: Run with Docker Compose (Recommended)

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd job-scrapper
   ```

2. **Create an environment file** (optional but recommended for LLM features)
   ```bash
   # in the project root
   export DEEPSEEK_API_KEY=your_api_key_here
   ```
   Or create a `.env` file in the root and ensure your shell/compose setup loads it.

3. **Start the stack**
   ```bash
   docker compose up --build
   ```

4. **Open the app**
   - Frontend: [http://localhost:3000](http://localhost:3000)
   - Backend API: [http://localhost:8001](http://localhost:8001)
   - API docs (FastAPI): [http://localhost:8001/docs](http://localhost:8001/docs)

### Option 2: Run Locally (Without Docker)

#### 1. Start PostgreSQL
Make sure PostgreSQL is running and create a database (default name used by the app: `jobsdb`).

#### 2. Backend setup
```bash
cd backend
python -m venv .venv
source .venv/bin/activate   # On Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

Set environment variables:
```bash
export DATABASE_URL="postgresql://postgres:password@localhost:5432/jobsdb"
export DEEPSEEK_API_KEY="your_api_key_here"
```

Run the API:
```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

#### 3. Frontend setup
```bash
cd frontend
npm install
```

Set the API URL:
```bash
export NEXT_PUBLIC_API_URL="http://localhost:8000"
```

Run the frontend:
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Environment Variables

### Backend

| Variable | Description | Default / Example |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://postgres:password@db:5432/jobsdb` |
| `DEEPSEEK_API_KEY` | API key used by LLM-powered features | `your_api_key_here` |
| `PYTHONUNBUFFERED` | Recommended for real-time logs in containers | `1` |
| `TERMINAL_CWD` | Optional working directory for the built-in terminal | project root |

### Frontend

| Variable | Description | Default / Example |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | Base URL of the backend API | `http://localhost:8001` |

> **Note:** LLM-dependent features (such as tailoring/drafting flows) require a valid `DEEPSEEK_API_KEY`.

---

## API Overview

The backend exposes REST endpoints for the main workflows, including:

- `GET /api/jobs` — list saved jobs
- `POST /api/jobs/scrape` — scrape jobs from search criteria
- `POST /api/jobs/save` — save selected jobs
- `PATCH /api/jobs/{job_id}` — update tracking/status
- `POST /api/jobs/{job_id}/draft-email` — generate an outreach draft
- `POST /api/jobs/{job_id}/tailor-resume` — tailor a resume for a saved job
- `GET /api/profile` / `POST /api/profile` — read/update profile
- `POST /api/profile/parse` — parse resume text
- `POST /api/profile/parse-file` — parse an uploaded resume file
- `POST /api/profile/extract-text` — extract text from an uploaded document
- `POST /api/profile/compile` — compile LaTeX to PDF
- `POST /api/profile/preview` — preview LaTeX output
- `POST /api/profile/tailor` — tailor resume content to a job description
- `GET /api/profile/history` — list resume versions
- `POST /api/pure-scraper/scrape` — run pure scraper workflow
- `GET /api/pure-scraper/platforms` — list supported pure-scraper platforms
- `WS /api/terminal/ws` — backend terminal websocket

For the full, up-to-date contract, run the backend and visit **`/docs`**.

---

## Main App Pages

| Page | Route | Purpose |
|---|---|---|
| Search | `/search` | Configure and run job searches |
| History | `/history` | Review and manage saved jobs |
| Edit Resume | `/edit-resume` | Work on resume editing/tailoring flows |
| Profile | `/profile` | Manage profile and resume data |
| Pure Scraper | `/pure-scraper` | Run keyword/platform-based scraping |

---

## Development Notes

- The backend automatically creates database tables on startup.
- A lightweight startup migration is applied for existing PostgreSQL databases (without Alembic).
- CORS is configured for the local frontend (`http://localhost:3000`) by default.
- Scraping behavior may depend on third-party sites, selectors, and network conditions; results can vary over time.
- Generated files and uploads are stored under backend upload/storage paths used by the application.

---

## Roadmap

The repository includes a planning document for the next phase of automation:

- **[APPLY_AGENT_PLAN.md](./APPLY_AGENT_PLAN.md)** — design plan for a profile-driven application agent (contract-first, staged rollout, with safety gates and evidence).

This roadmap is **planned work** and not fully implemented in the current codebase.

---

## Troubleshooting

- **Frontend cannot reach backend:** verify `NEXT_PUBLIC_API_URL` points to the correct backend address.
- **Database connection errors:** confirm PostgreSQL is running and `DATABASE_URL` is correct.
- **LLM features fail:** ensure `DEEPSEEK_API_KEY` is set and valid.
- **Scrape results are empty/inconsistent:** target sites may have changed structure, rate limits, or anti-bot protections.
- **Docker port conflicts:** adjust the host ports in `docker-compose.yml` if `3000`, `8001`, or `5433` are already in use.

---

## Contributing

Contributions are welcome. If you plan to make a larger change:

1. Open an issue describing the problem or proposal.
2. Keep changes focused and consistent with the existing project structure.
3. Update documentation when behavior or setup changes.

---

## License

No license file is currently included in this repository. Add a `LICENSE` file to define usage and distribution terms.
