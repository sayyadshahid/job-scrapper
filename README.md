# Job Scraper Pro

Job Scraper Pro is a simple, all-in-one workspace for your job search. It helps you discover relevant job opportunities, save and track the roles you care about, and prepare tailored resumes for applications — all from one clean dashboard.

Whether you're actively applying or just exploring the market, this app keeps your search, profile, and application prep organized in one place.

## What You Can Do

- **Search for jobs** using role, location, and other filters
- **Save interesting jobs** and manage them in your history
- **Track application progress** with status updates and notes
- **Build your profile** with your details, skills, and resume content
- **Tailor your resume** for a specific job description
- **Parse resumes/documents** to quickly fill in your profile
- **Use Pure Scraper** for keyword-based scraping across supported platforms

## How to Run the App

### Prerequisites

- [Docker](https://www.docker.com/) and Docker Compose installed

### Start with Docker (Recommended)

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd job-scrapper
   ```

2. **(Optional) Configure environment variables**

   Some features (like resume tailoring and email drafting) use an LLM and need a DeepSeek API key.

   ```bash
   cp .env.example .env
   # then edit .env and set your key
   ```

   `.env` is ignored by git (do not commit real keys). See [`.env.example`](.env.example) for available settings.

3. **Start the app**
   ```bash
   docker compose up --build
   ```

4. **Open in your browser**
   - App: [http://localhost:3000](http://localhost:3000)
   - API (optional): [http://localhost:8001](http://localhost:8001)

To stop the app, press `Ctrl + C` in the terminal, then run:

```bash
docker compose down
```

## How to Use the App

### 1. Set up your profile
Go to the **Profile** page and add your personal details, skills, bio, and resume content.  
You can also upload/parse a resume to fill this in faster.

**Want to edit your resume in your own template?**
- If you already have a LaTeX resume, paste your `.tex` code into the **LaTeX Resume Template** section on the Profile page (or click **Upload .tex**), then save.
- If you don’t have LaTeX code, upload your existing resume and let the app extract/generate a starting template you can edit.
- After saving, open **Edit Resume** to edit the LaTeX, preview changes, and download the PDF.

> Tip: A complete profile gives better results when tailoring resumes.

### 2. Search for jobs
Open the **Search** page, enter your job criteria (role, location, preferences, etc.), and run a search.  
Review the results and save the jobs you want to keep.

### 3. Use Pure Scraper (optional)
Go to **Pure Scraper** when you want a keyword/platform-focused scraping run.  
This is useful for quick, targeted searches.

### 4. Track your saved jobs
Open the **History** page to see jobs you’ve saved.  
From there, you can review listings, update their status, and keep your application pipeline organized.

### 5. Tailor your resume
Use the **Edit Resume** page to adjust your resume for a specific job description.  
You can generate a tailored version, preview it, and compile/download the PDF when ready.

## Notes

- AI-powered features require a valid `DEEPSEEK_API_KEY`.
- If ports `3000` or `8001` are already in use, update them in `docker-compose.yml`.
- Scraping results can vary depending on the source website and availability.

---

Made to make job hunting a little less chaotic.
