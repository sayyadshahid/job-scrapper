# PROJECT SYNOPSIS

---

## 1. TITLE OF THE PROJECT
**AI-POWERED JOB SCRAPER & TRACKING SYSTEM (JOB SCRAPER PRO)**

### Submitted By:
1. **SHAHID SAYYAD** (Class: SYBSC(CA))
2. **MUSAIB SABADIYA** (Class: SYBSC(CA))

### Course / Class:
**S.Y.B.Sc. (Computer Applications) - Sem IV**

---

## 2. ABSTRACT / EXECUTIVE SUMMARY
Searching for employment across fragmented job boards (like LinkedIn, Indeed, Glassdoor, and specialized remote portals) is time-consuming and inefficient. Candidates must manually filter listings, evaluate compatibility with their resumes, hunt for recruiter contact info, and draft personalized cold emails. **Job Scraper Pro** is a modern, full-stack, AI-powered system designed to automate, streamline, and centralize job discovery, compatibility matching, and recruiter outreach.

Built using a containerized, decoupled client-server architecture, it comprises:
1. **A Next.js (React 19) Frontend Web Application** built with TypeScript and styled using TailwindCSS v4, offering a responsive, premium user dashboard. It integrates SheetJS (`xlsx`) for exporting tracked job details.
2. **A FastAPI (Python) Backend** providing a high-performance, asynchronous RESTful API framework running on Uvicorn.
3. **A PostgreSQL Database** integrated with SQLAlchemy ORM for secure and structured storage of job listings, search session details, and candidate profiles.
4. **An AI-powered Smart Scraper** utilizing **ScrapeGraphAI** and the **DeepSeek API** (`deepseek-chat` model) to extract clean job details from complex HTML layouts, with dynamic fallbacks to DuckDuckGo search queries and Playwright browser execution to bypass anti-bot mechanisms.
5. **An Asynchronous Pure Scraper** for rapid, rate-limit-free job fetching from open APIs and feeds (RemoteOK, Remotive, Arbeitnow, Jobicy, We Work Remotely RSS, Himalayas).
6. **An AI ATS Resume Matcher & Parser** that extracts structured candidate profiles from uploaded resumes, computes compatibility scores (0-100), flags critical missing keywords, and automatically writes customized recruiter outreach emails.

---

## 3. INTRODUCTION & MOTIVATION
In the current competitive employment market, job seekers waste countless hours scanning dozens of websites. Each job board uses different search filters and inconsistent layouts. Furthermore, major job portals employ sophisticated anti-scraping systems (such as Cloudflare or Distil Networks), preventing automated collection. Finally, matching a candidate's specific background to lengthy job requirements and drafting tailored outreach letters remains a highly manual task.

**Job Scraper Pro** is motivated by the need for a central, automated tool that acts as a candidate's personal job search assistant. By coupling standard scraping methods with LLM-based HTML structure analysis, the system normalizes data from any portal. Empowering candidates with instant ATS alignment analysis and auto-generated cold emails saves valuable time and drastically increases application quality and response rates.

---

## 4. PROBLEM STATEMENT
Traditional job searching and basic scrape tools suffer from several limitations:
* **Severe Data Fragmentation**: Job postings are scattered across multiple, isolated websites, requiring redundant search queries.
* **Anti-Bot & Script Blocking**: Standard HTTP scraping libraries are quickly flagged and blocked by modern job boards.
* **Manual ATS Compatibility Check**: Candidates must manually compare their resume details with long, complex job descriptions to check if they match.
* **Hidden Recruiter Contact Details**: Finding the direct email, phone number, or careers website of hiring managers requires tedious manual research.
* **Outreach Bottleneck**: Writing a tailored, professional cold email for every single application takes a significant amount of time and effort.

---

## 5. OBJECTIVES OF THE SYSTEM
The primary objectives of the **Job Scraper Pro** system are:
1. To develop a **unified job search and aggregation engine** capable of scraping HTML portals and querying open APIs/RSS feeds in parallel.
2. To implement a **hybrid anti-bot bypass mechanism** that combines direct HTTP requests, Playwright-based headless browser rendering, and DuckDuckGo text-search fallback methods.
3. To design an **AI-powered Resume Parser** using DeepSeek LLM to extract text into structured candidate records (Full Name, Skills, Contact details).
4. To establish an **ATS Resume Matching Engine** that calculates compatibility scores (0-100) and lists up to 5 critical missing keywords.
5. To build a **Recruiter Contact Extractor** utilizing LLM-based page extraction and fallback web searches (`SearchGraph`) to discover HR emails and phone numbers.
6. To implement an **AI Cold Email Generator** that writes concise outreach emails tailored to candidate experience and job criteria.
7. To deliver a **premium React 19/Next.js dashboard** for tracking applications and exporting saved jobs to Excel sheets via SheetJS.

---

## 6. EXISTING VS. PROPOSED SYSTEM

| Feature / Metric | Existing System | Proposed System (Job Scraper Pro) |
| :--- | :--- | :--- |
| **Search Workflow** | Searching and filtering on 15+ job boards individually. | Unified search console query running parallelized scrapers. |
| **Anti-Bot Handling** | Blocked by Cloudflare/DDoS guards during standard requests. | Hybrid bypass combining Playwright and DuckDuckGo fallbacks. |
| **Requirement Check** | Manual read of descriptions to verify qualification matches. | Automated ATS compatibility score (0-100) with missing keyword alerts. |
| **Recruiter Contacts** | Manual searching on Google/LinkedIn to find hiring contacts. | Automated recruiter email, phone, and website extraction via AI. |
| **Outreach Writing** | Manual drafting or copying static templates. | Custom, 150-word AI-generated cold email drafts per job. |
| **Data Organization** | Browser bookmarks, manual notes, or manual spreadsheets. | Local PostgreSQL tracking dashboard with 1-click Excel export. |

---

## 7. SYSTEM ARCHITECTURE

```mermaid
graph TD
    %% Frontend Clients
    subgraph Frontend Application [Next.js Web Client]
        DashboardUI[Dashboard / Tabs Navigation]
        ExcelExport[Excel Export - SheetJS]
    end

    %% Backend Services
    subgraph Backend API [FastAPI App]
        API_Router[API Router]
        DB_Engine[SQLAlchemy ORM]
        
        subgraph Scraper Services
            PureScraper[Pure Scraper - APIs & RSS]
            SmartScraper[Smart Scraper - LLM & Playwright]
            ContactExtractor[Contact Extractor & DDG fallback]
        end
        
        subgraph LLM Services [LangChain Orchestration]
            ResumeParser[AI Resume Parser]
            ATSMatcher[ATS Match Score Engine]
            EmailGen[Cold Email Draft Writer]
        end
    end

    %% Database
    subgraph Relational Database
        PostgreSQL[(PostgreSQL DB)]
    end

    %% External Interfaces
    subgraph External APIs & Services
        DeepSeek[DeepSeek LLM API]
        JobBoards[Job Boards & Public APIs]
    end

    %% Connections
    DashboardUI -->|HTTP requests| API_Router
    DashboardUI -->|Downloads file| ExcelExport
    
    API_Router --> PureScraper
    API_Router --> SmartScraper
    API_Router --> ResumeParser
    API_Router --> ATSMatcher
    API_Router --> EmailGen
    
    PureScraper -->|Fetches jobs| JobBoards
    SmartScraper -->|Scrapes HTML| JobBoards
    SmartScraper -->|Parses layout| DeepSeek
    ContactExtractor -->|Scrapes contact info| JobBoards
    ContactExtractor -->|Searches company pages| DeepSeek
    
    ResumeParser -->|Extracts details| DeepSeek
    ATSMatcher -->|Compares resume & job| DeepSeek
    EmailGen -->|Drafts cold email| DeepSeek

    PureScraper --> DB_Engine
    SmartScraper --> DB_Engine
    ContactExtractor --> DB_Engine
    
    DB_Engine -->|Persists Data| PostgreSQL
```

### Architectural Data Flow Description:
1. **Job Scraping & Filtering Flow**: User inputs job parameters (role, location, platforms) $\rightarrow$ Next.js calls FastAPI $\rightarrow$ Backend initiates asynchronous jobs fetching. APIs (like Remotive/Arbeitnow) are queried via HTTP, while HTML sites (like LinkedIn) are processed using ScrapeGraphAI (using DeepSeek to extract job cards). If blocked, it executes a DuckDuckGo search fallback to compile job listings.
2. **Resume Parsing & Profile Flow**: User pastes resume text $\rightarrow$ Next.js requests parse $\rightarrow$ FastAPI sends text to DeepSeek LLM via LangChain $\rightarrow$ DeepSeek returns a structured JSON object containing candidate info (name, skills, bio, location, contact) $\rightarrow$ User edits and saves info to PostgreSQL `user_profiles`.
3. **ATS Matching Flow**: When saving jobs, the backend automatically reads the candidate's resume $\rightarrow$ FastAPI invokes DeepSeek, comparing the job description against the resume $\rightarrow$ DeepSeek calculates the match score (0-100) and missing keywords $\rightarrow$ Backend updates the `jobs` table.
4. **Recruiter Contact & Outreach Flow**: During job save, the Contact Extractor tries to scrape direct contact details from the application page using DeepSeek. If empty, it triggers `SearchGraph` to find the company's career page $\rightarrow$ When a user clicks "Draft Email", FastAPI compiles the job requirements, contact info, and candidate resume, calling DeepSeek to write a custom outreach mail $\rightarrow$ Client displays the text.
5. **Data Export Flow**: User clicks "Export to Excel" on the saved jobs page $\rightarrow$ Next.js fetches all saved jobs from PostgreSQL and uses SheetJS (`xlsx`) to bundle the records into a `.xlsx` spreadsheet for download.

---

## 8. DETAILED MODULE-WISE DESCRIPTION

### Module 1: AI-Powered & Pure Job Scraper Module
* **Input**: Search request variables (keywords, location, remote_only, platforms, date_posted, strict_date_filter).
* **Process**: Parallelizes search over two sub-modules:
  * **PureScraper**: Hits rate-limit-free APIs/RSS feeds (RemoteOK, Remotive, Arbeitnow, Jobicy, Himalayas, We Work Remotely) and processes them concurrently.
  * **SmartScraper**: Uses ScrapeGraphAI with DeepSeek to parse HTML job cards. If blocked by anti-bot frameworks, it utilizes Playwright-rendered browser profiles or falls back to DuckDuckGo search API scraper blocks.
* **Output**: Normalized, de-duplicated list of matching jobs containing title, company, location, application link, salary, description snippet, and publication time.

### Module 2: Recruiter Contact Extractor Module
* **Input**: Job application URL and company name.
* **Process**: Visits the target URL to extract contact details using BeautifulSoup regex and LLM-based page scanning. If no info is found, it spins up a web search fallback (`SearchGraph` using DeepSeek LLM) to look up the company's careers or directory pages to extract details.
* **Output**: Extracted contact email, phone number, and company website link.

### Module 3: ATS Resume Matching & Resume Parser Module
* **Input**: User raw resume text and job description.
* **Process**: 
  * **Resume Parser**: Directs DeepSeek to identify name, title, contact, social links (LinkedIn/GitHub/Portfolio), skills, and professional bio, saving them to the database.
  * **Resume Matcher**: Employs an ATS prompting structure that compares the candidate's parsed skills/bio against a specific job description.
* **Output**: Structured user profile database entry, ATS compatibility score (0-100), and a list of missing keywords.

### Module 4: AI Cold Email Generator Module
* **Input**: Job description, candidate resume text, and recruiter contact details.
* **Process**: Inputs data into a LangChain prompt template. DeepSeek analyzes the candidate's key strengths against the job details and generates a professional, custom, concise cold email draft.
* **Output**: Tailored cold outreach email under 150 words.

### Module 5: Job Board, Profile Management & Data Export Module
* **Input**: User actions (save job, update profile, click export).
* **Process**: Manages local database CRUD operations for saved jobs and profiles. Uses the frontend SheetJS (`xlsx`) library to convert JSON tables into formatted spreadsheets.
* **Output**: Persisted jobs/profiles, updated dashboards, and downloadable Excel spreadsheet reports.

---

## 9. SYSTEM CONFIGURATION & TECHNICAL SPECIFICATIONS

### Hardware Requirements
* **Developer / Client Machine**:
  * Processor: Dual-Core Intel Core i3 / AMD Ryzen 3 or higher
  * RAM: 8 GB minimum (16 GB recommended for local Docker/Playwright testing)
  * Storage: 20 GB of available hard disk space
* **Deployment Web Server**:
  * CPU: 1 vCPU or higher
  * RAM: 2 GB or higher (required for Playwright browser dependencies)
  * Disk Space: 20 GB SSD

### Software Requirements
* **Operating System**: Windows 10/11, macOS, or Linux (Ubuntu recommended)
* **Web Browser**: Google Chrome, Mozilla Firefox, Apple Safari, or Microsoft Edge
* **Core Development Stack**:
  * Front-End Framework: **Next.js (v16+) / React 19 (TypeScript)**
  * Styling Framework: **TailwindCSS v4 & Vanilla CSS**
  * Back-End Framework: **FastAPI (Python 3.12+)**
  * Database Engine: **PostgreSQL (v15+)**
  * Deployment/Containerization: **Docker & Docker Compose**
  * Development Servers: Node.js (Next dev), Uvicorn

---

## 10. FUTURE SCOPE & ENHANCEMENTS
* **Automated Application Submission (Auto-Apply)**: Integrating browser automation (Playwright/Puppeteer) to automatically fill out basic application forms for saved jobs.
* **Browser Extension Integration**: A Chrome or Firefox extension that allows users to save any job listing they browse with a single click and sync it with their profile.
* **Direct Email Dispatch**: Incorporating SMTP, Resend, or Gmail API so users can proofread and send the generated cold outreach emails directly from the dashboard.
* **Multi-Resume Management**: Allowing candidates to upload and manage multiple resume versions, dynamically selecting which profile to match against different job types.

---

## 11. CONCLUSION
The **Job Scraper Pro** system provides an automated, AI-driven solution for the modern job seeker. By combining traditional API scrapers with LLM-guided HTML parsing (ScrapeGraphAI & DeepSeek), it overcomes the limitations of traditional web crawlers and bypasses tough anti-bot filters. The system automates the most time-consuming aspects of the job hunt: tracking listings in PostgreSQL, evaluating ATS compatibility, extracting recruiter contact details, and drafting custom outreach emails. Standardized containerization (Docker) ensures seamless deployment, proving how artificial intelligence and modern web technologies can optimize career search workflows.

---

## 12. REFERENCES / BIBLIOGRAPHY
1. FastAPI Official Documentation - [fastapi.tiangolo.com](https://fastapi.tiangolo.com/)
2. Next.js & React Documentation - [nextjs.org](https://nextjs.org/) & [react.dev](https://react.dev/)
3. PostgreSQL & SQLAlchemy Documentation - [postgresql.org](https://www.postgresql.org/) & [sqlalchemy.org](https://www.sqlalchemy.org/)
4. ScrapeGraphAI Framework Documentation - [scrapegraph-ai.readthedocs.io](https://scrapegraph-ai.readthedocs.io/)
5. DeepSeek API Reference - [api-docs.deepseek.com](https://api-docs.deepseek.com/)
6. LangChain Core Specifications - [python.langchain.com](https://python.langchain.com/)
