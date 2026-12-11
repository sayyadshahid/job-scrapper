"use client";

import { useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Search,
  Sparkles,
} from "lucide-react";
import { fetchProfile } from "../services/api";

interface ScraperCriteriaProps {
  onSearch: (payload: any) => void;
  loading: boolean;
}

export default function ScraperCriteria({ onSearch, loading }: ScraperCriteriaProps) {
  const [location, setLocation] = useState("");
  const [role, setRole] = useState("");
  const [skills, setSkills] = useState("");
  const [targetSite, setTargetSite] = useState("linkedin");

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [workModel, setWorkModel] = useState("Any");
  const [datePosted, setDatePosted] = useState("Any");
  const [experienceLevel, setExperienceLevel] = useState("Any");
  const [jobType, setJobType] = useState("Any");
  const [excludeKeywords, setExcludeKeywords] = useState("");
  const [minSalary, setMinSalary] = useState("");
  const [visaRelocation, setVisaRelocation] = useState(false);
  const [companySize, setCompanySize] = useState("Any");
  const [clearance, setClearance] = useState("None");
  const [easyApply, setEasyApply] = useState(false);
  const [autoFillState, setAutoFillState] = useState<
    "idle" | "loading" | "success" | "empty" | "error"
  >("idle");

  const handleAutoFill = async () => {
    setAutoFillState("loading");
    try {
      // Prefer the freshly parsed resume cached by the Profile tab so auto-fill
      // works immediately after an upload, even before a manual save.
      let data: any = null;
      try {
        const cached = window.localStorage.getItem("jobscraper_profile");
        if (cached) data = JSON.parse(cached);
      } catch {
        data = null;
      }

      // Fall back to the saved profile on the server.
      if (!data || (!data.skills && !data.title && !data.location)) {
        data = await fetchProfile();
      }

      if (!data || (!data.skills && !data.title && !data.location)) {
        setAutoFillState("empty");
        return;
      }

      if (data.title) setRole(data.title);
      if (data.location) setLocation(data.location);
      if (data.skills) setSkills(data.skills);
      setAutoFillState("success");
    } catch (err) {
      console.error(err);
      setAutoFillState("error");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearch({
      location,
      role,
      skills,
      target_site: targetSite,
      work_model: workModel,
      date_posted: datePosted,
      experience_level: experienceLevel,
      job_type: jobType,
      exclude_keywords: excludeKeywords,
      min_salary: minSalary,
      visa_relocation: visaRelocation,
      company_size: companySize,
      clearance,
      easy_apply: easyApply,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="criteria-card">
      <div className="criteria-header">
        <div className="criteria-heading">
          <h2 className="criteria-title">Scraper Criteria</h2>
          <p className="criteria-subtitle">Tell the scraper what you are looking for.</p>
        </div>
        <button
          type="button"
          onClick={handleAutoFill}
          disabled={autoFillState === "loading"}
          className="autofill-btn"
          title="Fill role, location and keywords from your saved resume"
        >
          {autoFillState === "loading" ? (
            <span className="spinner on-dark" />
          ) : (
            <Sparkles size={13} />
          )}
          {autoFillState === "loading" ? "Reading..." : "Auto-fill from Resume"}
        </button>
      </div>

      {autoFillState === "success" && (
        <div className="success-banner" role="status">
          <CheckCircle2 size={14} />
          <span>Filled role, location and keywords from your resume.</span>
        </div>
      )}
      {autoFillState === "empty" && (
        <p className="field-note">
          No resume found. Upload and save one in the Profile tab first.
        </p>
      )}
      {autoFillState === "error" && (
        <p className="field-note error">Could not load your profile. Please try again.</p>
      )}

      <div className="criteria-fields">
        <div className="field">
          <label htmlFor="job-role">Job Role</label>
          <input
            id="job-role"
            className="input"
            type="text"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            required
            placeholder="e.g. Frontend Developer"
          />
        </div>

        <div className="field">
          <label htmlFor="job-location">Location</label>
          <input
            id="job-location"
            className="input"
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            required
            placeholder="e.g. San Francisco, CA"
          />
        </div>

        <div className="field">
          <label htmlFor="job-skills">Skills / Keywords</label>
          <input
            id="job-skills"
            className="input"
            type="text"
            value={skills}
            onChange={(e) => setSkills(e.target.value)}
            placeholder="e.g. React, TypeScript"
          />
        </div>

        <div className="field">
          <label htmlFor="target-site">Target Site</label>
          <select
            id="target-site"
            className="select"
            value={targetSite}
            onChange={(e) => setTargetSite(e.target.value)}
          >
            <option value="all">All Platforms</option>

            <optgroup label="Remote Portals (API)">
              <option value="remotive">Remotive</option>
              <option value="arbeitnow">Arbeitnow</option>
              <option value="jobicy">Jobicy</option>
            </optgroup>

            <optgroup label="Indian Portals">
              <option value="naukri">Naukri</option>
              <option value="unstop">Unstop</option>
              <option value="workindia">WorkIndia</option>
              <option value="internshala">Internshala</option>
              <option value="shine">Shine</option>
              <option value="timesjobs">TimesJobs</option>
            </optgroup>

            <optgroup label="Abroad Portals">
              <option value="linkedin">LinkedIn</option>
              <option value="indeed">Indeed</option>
              <option value="glassdoor">Glassdoor</option>
              <option value="wellfound">Wellfound</option>
              <option value="foundit">FoundIt</option>
            </optgroup>
          </select>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setShowAdvanced(!showAdvanced)}
        className={`advanced-toggle ${showAdvanced ? "open" : ""}`}
        aria-expanded={showAdvanced}
      >
        Advanced Filters
        <ChevronDown size={16} className="chevron" />
      </button>

      {showAdvanced && (
        <div className="advanced-panel">
          <div className="advanced-grid">
            <div className="field">
              <label htmlFor="work-model">Work Model</label>
              <select
                id="work-model"
                className="select select-compact"
                value={workModel}
                onChange={(e) => setWorkModel(e.target.value)}
              >
                <option value="Any">Any</option>
                <option value="Remote">Remote</option>
                <option value="Hybrid">Hybrid</option>
                <option value="On-site">On-site</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="date-posted">Date Posted</label>
              <select
                id="date-posted"
                className="select select-compact"
                value={datePosted}
                onChange={(e) => setDatePosted(e.target.value)}
              >
                <option value="Any">Any time</option>
                <option value="Past 12 hours">Past 12 hours</option>
                <option value="Past 24 hours">Past 24 hours</option>
                <option value="Past week">Past week</option>
                <option value="Past month">Past month</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="experience-level">Experience Level</label>
              <select
                id="experience-level"
                className="select select-compact"
                value={experienceLevel}
                onChange={(e) => setExperienceLevel(e.target.value)}
              >
                <option value="Any">Any</option>
                <option value="Entry Level">Entry Level</option>
                <option value="Mid-Senior">Mid-Senior</option>
                <option value="Director/Executive">Director/Executive</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="job-type">Job Type</label>
              <select
                id="job-type"
                className="select select-compact"
                value={jobType}
                onChange={(e) => setJobType(e.target.value)}
              >
                <option value="Any">Any</option>
                <option value="Full-Time">Full-Time</option>
                <option value="Contract">Contract</option>
                <option value="Internship">Internship</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="company-size">Company Size</label>
              <select
                id="company-size"
                className="select select-compact"
                value={companySize}
                onChange={(e) => setCompanySize(e.target.value)}
              >
                <option value="Any">Any</option>
                <option value="Startup">Startup</option>
                <option value="Mid-Size">Mid-Size</option>
                <option value="Enterprise">Enterprise / Fortune 500</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="security-clearance">Security Clearance</label>
              <select
                id="security-clearance"
                className="select select-compact"
                value={clearance}
                onChange={(e) => setClearance(e.target.value)}
              >
                <option value="None">None required</option>
                <option value="Secret">Secret</option>
                <option value="Top Secret">Top Secret</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="exclude-keywords">Exclude Keywords</label>
              <input
                id="exclude-keywords"
                className="input"
                type="text"
                value={excludeKeywords}
                onChange={(e) => setExcludeKeywords(e.target.value)}
                placeholder="e.g. Revature, unpaid"
              />
            </div>

            <div className="field">
              <label htmlFor="min-salary">Minimum Salary</label>
              <input
                id="min-salary"
                className="input"
                type="text"
                value={minSalary}
                onChange={(e) => setMinSalary(e.target.value)}
                placeholder="e.g. $80,000"
              />
            </div>
          </div>

          <div className="check-list">
            <label className="check-row">
              <input
                type="checkbox"
                className="native-checkbox"
                checked={visaRelocation}
                onChange={(e) => setVisaRelocation(e.target.checked)}
              />
              <span className={`check-circle ${visaRelocation ? "checked" : ""}`}>
                {visaRelocation && <Check size={10} strokeWidth={3} />}
              </span>
              Must offer Visa / Relocation
            </label>

            <label className="check-row">
              <input
                type="checkbox"
                className="native-checkbox"
                checked={easyApply}
                onChange={(e) => setEasyApply(e.target.checked)}
              />
              <span className={`check-circle ${easyApply ? "checked" : ""}`}>
                {easyApply && <Check size={10} strokeWidth={3} />}
              </span>
              Easy Apply only
            </label>
          </div>
        </div>
      )}

      <button type="submit" disabled={loading} className="btn-primary full-width">
        {loading ? (
          <>
            <span className="spinner" />
            Scraping jobs...
          </>
        ) : (
          <>
            <Search size={15} />
            Search Jobs
          </>
        )}
      </button>
    </form>
  );
}
