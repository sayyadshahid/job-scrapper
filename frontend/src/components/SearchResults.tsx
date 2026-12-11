"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Download,
  ExternalLink,
  RotateCw,
  Save,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { saveJobs } from "../services/api";
import { exportJobsToFormat } from "../utils/export";
import { locationWithWorkModel, relativeDays, siteLabel } from "../utils/jobs";

interface SessionContext {
  role?: string;
  location?: string;
  targetSite?: string;
  workModel?: string;
  datePosted?: string;
  experienceLevel?: string;
}

interface SearchResultsProps {
  jobs: any[];
  loading: boolean;
  error?: string | null;
  onClear: () => void;
  onRetry?: () => void;
  onSaved?: () => void;
  sessionContext: SessionContext;
}

const getTags = (job: any): string[] => {
  const raw = Array.isArray(job.tags)
    ? job.tags
    : Array.isArray(job.skills)
      ? job.skills
      : typeof job.tags === "string"
        ? job.tags.split(",")
        : typeof job.skills === "string"
          ? job.skills.split(",")
          : [];
  return raw.map((tag: unknown) => String(tag).trim()).filter(Boolean).slice(0, 8);
};

export default function SearchResults({
  jobs,
  loading,
  error,
  onClear,
  onRetry,
  onSaved,
  sessionContext,
}: SearchResultsProps) {
  const [selectedJobIndices, setSelectedJobIndices] = useState<Set<number>>(new Set());
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  const [sortBy, setSortBy] = useState<"match" | "newest" | "company">("match");

  const [searchTerm, setSearchTerm] = useState("");
  const [sourceFilter, setSourceFilter] = useState("All");
  const [timeFilter, setTimeFilter] = useState("All Time");
  const [workModeFilter, setWorkModeFilter] = useState("All");
  const [descriptionModal, setDescriptionModal] = useState<{ title: string; company?: string; description: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // A new scrape replaces the job list; drop selections from the old list.
  useEffect(() => {
    setSelectedJobIndices(new Set());
  }, [jobs]);

  useEffect(() => {
    if (!descriptionModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDescriptionModal(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [descriptionModal]);

  const handleCopyDescription = async () => {
    if (!descriptionModal?.description) return;
    try {
      await navigator.clipboard.writeText(descriptionModal.description);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = descriptionModal.description;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const toggleSelection = (idx: number) => {
    const newSet = new Set(selectedJobIndices);
    if (newSet.has(idx)) newSet.delete(idx);
    else newSet.add(idx);
    setSelectedJobIndices(newSet);
  };

  const bulkSave = async () => {
    if (selectedJobIndices.size === 0) return;
    setIsBulkSaving(true);

    const jobsToSave = Array.from(selectedJobIndices)
      .map((idx) => jobs[idx])
      .filter(Boolean);
    const sessionName = `${sessionContext.role} in ${sessionContext.location} (${sessionContext.targetSite}) - ${new Date().toLocaleDateString()}`;

    try {
      await saveJobs(jobsToSave, sessionName);
      alert("Jobs saved successfully! Contact info and match scores extracted.");
      setSelectedJobIndices(new Set());
      onSaved?.();
      onClear();
    } catch (err: any) {
      alert(`Error saving jobs: ${err.message}`);
    } finally {
      setIsBulkSaving(false);
    }
  };

  const uniqueSources = Array.from(new Set(jobs.map((j) => j.source))).filter(Boolean);

  const filteredJobs = jobs
    .map((job, originalIndex) => ({ job, originalIndex }))
    .filter(({ job }) => {
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const match =
          job.title?.toLowerCase().includes(term) ||
          job.company?.toLowerCase().includes(term) ||
          job.description?.toLowerCase().includes(term) ||
          job.location?.toLowerCase().includes(term);
        if (!match) return false;
      }

      if (sourceFilter && sourceFilter !== "All") {
        if (job.source !== sourceFilter) return false;
      }

      if (timeFilter && timeFilter !== "All Time") {
        const pt = job.posted_time?.toLowerCase() || "";
        if (timeFilter === "Last 24 hours") {
          if (
            !pt.includes("hour") &&
            !pt.includes("today") &&
            !pt.includes("now") &&
            !pt.includes("minute") &&
            !pt.includes("second") &&
            pt !== "1 day ago"
          )
            return false;
        } else if (timeFilter === "Last 7 days") {
          if (
            pt.includes("month") ||
            pt.includes("year") ||
            pt.includes("2 week") ||
            pt.includes("3 week") ||
            pt.includes("4 week")
          )
            return false;
        } else if (timeFilter === "Last 30 days") {
          if (pt.includes("year") || pt.includes("2 month") || pt.includes("3 month")) return false;
        }
      }

      if (workModeFilter && workModeFilter !== "All") {
        const isRemote =
          job.location?.toLowerCase().includes("remote") ||
          job.title?.toLowerCase().includes("remote") ||
          job.description?.toLowerCase().includes("remote") ||
          job.location?.toLowerCase().includes("wfh") ||
          job.description?.toLowerCase().includes("wfh");
        const isHybrid =
          job.location?.toLowerCase().includes("hybrid") ||
          job.title?.toLowerCase().includes("hybrid") ||
          job.description?.toLowerCase().includes("hybrid");

        if (workModeFilter === "Remote" && !isRemote) return false;
        if (workModeFilter === "Hybrid" && !isHybrid) return false;
        if (workModeFilter === "On-site" && (isRemote || isHybrid)) return false;
      }

      return true;
    });

  const sortedJobs = [...filteredJobs].sort((a, b) => {
    if (sortBy === "match") {
      const aScore = typeof a.job.match_score === "number" ? a.job.match_score : -1;
      const bScore = typeof b.job.match_score === "number" ? b.job.match_score : -1;
      return bScore - aScore;
    }
    if (sortBy === "newest") {
      return relativeDays(a.job.posted_time) - relativeDays(b.job.posted_time);
    }
    return (a.job.company || "").localeCompare(b.job.company || "");
  });

  const isAllFilteredSelected =
    sortedJobs.length > 0 && sortedJobs.every((f) => selectedJobIndices.has(f.originalIndex));

  const toggleAllFiltered = () => {
    const newSet = new Set(selectedJobIndices);
    if (isAllFilteredSelected) {
      sortedJobs.forEach((f) => newSet.delete(f.originalIndex));
    } else {
      sortedJobs.forEach((f) => newSet.add(f.originalIndex));
    }
    setSelectedJobIndices(newSet);
  };

  const summaryParts = [
    sessionContext.targetSite ? siteLabel(sessionContext.targetSite) : "",
    sessionContext.workModel && sessionContext.workModel !== "Any" ? sessionContext.workModel : "",
    sessionContext.datePosted && sessionContext.datePosted !== "Any" ? sessionContext.datePosted : "",
    sessionContext.experienceLevel && sessionContext.experienceLevel !== "Any"
      ? sessionContext.experienceLevel
      : "",
    sessionContext.location || "",
  ].filter(Boolean);

  const hasJobs = jobs.length > 0;
  const matchedCount = filteredJobs.length;

  return (
    <div className="results-stack">
      <header className="results-header">
        <div className="results-header-top">
          <div>
            <div className="results-title-row">
              <h2 className="results-title">Search Results</h2>
              <span className="matched-pill">
                {loading ? "Searching" : `${hasJobs ? matchedCount : 0} Matched`}
              </span>
            </div>
            <p className="results-sub">
              {summaryParts.length > 0 ? summaryParts.join(" • ") : "Set your criteria to start searching."}
            </p>
          </div>

          <div className="results-controls">
            {hasJobs && (
              <button
                type="button"
                className="btn-ghost"
                onClick={toggleAllFiltered}
                title={isAllFilteredSelected ? "Deselect all visible jobs" : "Select all visible jobs"}
              >
                {isAllFilteredSelected ? "Clear selection" : "Select all"}
              </button>
            )}

            <select
              className="select btn-icon"
              aria-label="Sort results"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "match" | "newest" | "company")}
            >
              <option value="match">Sort: Highest Match</option>
              <option value="newest">Sort: Newest</option>
              <option value="company">Sort: Company A–Z</option>
            </select>

            <button
              type="button"
              className="btn-secondary btn-icon"
              onClick={() => exportJobsToFormat(sortedJobs.map((f) => f.job), "search_results", "csv")}
              disabled={!hasJobs}
              title="Download CSV"
            >
              <Download size={13} />
              CSV
            </button>

            <button
              type="button"
              className="btn-secondary btn-icon"
              onClick={() => exportJobsToFormat(sortedJobs.map((f) => f.job), "search_results", "xlsx")}
              disabled={!hasJobs}
              title="Download Excel"
            >
              <Download size={13} />
              XLSX
            </button>

            <button
              type="button"
              className="btn-secondary btn-icon"
              onClick={bulkSave}
              disabled={isBulkSaving || selectedJobIndices.size === 0}
              title={
                selectedJobIndices.size === 0
                  ? "Select at least one job to save this session"
                  : "Save selected jobs"
              }
            >
              {isBulkSaving ? (
                <span className="spinner on-dark" />
              ) : (
                <Save size={13} />
              )}
              {isBulkSaving ? "Saving..." : "Save Session"}
            </button>
          </div>
        </div>

        {hasJobs && (
          <div className="results-filters">
            <input
              type="text"
              className="input"
              placeholder="Search title, company, description, location..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <select
              className="select"
              aria-label="Filter by work mode"
              value={workModeFilter}
              onChange={(e) => setWorkModeFilter(e.target.value)}
            >
              <option value="All">All Work Modes</option>
              <option value="Remote">Remote</option>
              <option value="Hybrid">Hybrid</option>
              <option value="On-site">On-site</option>
            </select>
            <select
              className="select"
              aria-label="Filter by platform"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              <option value="All">All Platforms</option>
              {uniqueSources.map((s) => (
                <option key={s as string} value={s as string}>
                  {s as string}
                </option>
              ))}
            </select>
            <select
              className="select"
              aria-label="Filter by date posted"
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value)}
            >
              <option value="All Time">All Time</option>
              <option value="Last 24 hours">Last 24 hours</option>
              <option value="Last 7 days">Last 7 days</option>
              <option value="Last 30 days">Last 30 days</option>
            </select>
          </div>
        )}
      </header>

      {loading ? (
        <div className="results-stack" aria-busy="true" aria-label="Loading jobs">
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton-card">
              <div className="skeleton skeleton-title" />
              <div className="skeleton skeleton-text w-3-4" />
              <div className="skeleton skeleton-text w-full" />
              <div style={{ display: "flex", gap: "8px" }}>
                <div className="skeleton skeleton-badge" />
                <div className="skeleton skeleton-badge" />
                <div className="skeleton skeleton-badge" />
              </div>
              <div style={{ display: "flex", gap: "8px", paddingTop: "10px" }}>
                <div className="skeleton skeleton-button" />
                <div className="skeleton skeleton-button" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="state-card" role="alert">
          <AlertCircle size={34} className="state-icon" />
          <h3>Couldn&apos;t fetch jobs</h3>
          <p>{error}</p>
          {onRetry && (
            <button type="button" className="btn-secondary" onClick={onRetry}>
              <RotateCw size={14} />
              Retry
            </button>
          )}
        </div>
      ) : !hasJobs ? (
        <div className="state-card">
          <Search size={34} className="state-icon" />
          <h3>No jobs found</h3>
          <p>Try adjusting your search criteria and run a new scrape.</p>
        </div>
      ) : sortedJobs.length === 0 ? (
        <div className="state-card">
          <SlidersHorizontal size={34} className="state-icon" />
          <h3>No jobs match your filters</h3>
          <p>Try clearing your search or filter selections.</p>
        </div>
      ) : (
        <div className="results-stack">
          {sortedJobs.map(({ job, originalIndex }) => {
            const tags = getTags(job);
            const locationText = locationWithWorkModel(job);

            return (
              <article key={originalIndex} className="job-card">
                <div className="job-card-top">
                  <div className="job-title-wrap">
                    <div className="job-title-row">
                      <h3 className="job-title">{job.title}</h3>
                      {job.easy_apply === true && <span className="easy-badge">Easy Apply</span>}
                    </div>
                  </div>
                  {typeof job.match_score === "number" && (
                    <span className="match-pill">{job.match_score}% Match</span>
                  )}
                </div>

                {(job.company || locationText || job.salary || job.posted_time) && (
                  <div className="job-meta">
                    {job.company && <span>{job.company}</span>}
                    {locationText && (
                      <>
                        {job.company && <span className="meta-sep">•</span>}
                        <span>{locationText}</span>
                      </>
                    )}
                    {job.salary && (
                      <>
                        {(job.company || locationText) && <span className="meta-sep">•</span>}
                        <span>{job.salary}</span>
                      </>
                    )}
                    {job.posted_time && (
                      <>
                        {(job.company || locationText || job.salary) && (
                          <span className="meta-sep">•</span>
                        )}
                        <span>{job.posted_time}</span>
                      </>
                    )}
                  </div>
                )}

                {job.description && (
                  <div className="job-desc-wrap">
                    <p className="job-desc">
                      {job.description.length > 220 ? `${job.description.slice(0, 220).trim()}...` : job.description}
                    </p>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      style={{ padding: "0.2rem 0", marginTop: "0.25rem" }}
                      onClick={() => {
                        setCopied(false);
                        setDescriptionModal({
                          title: job.title || "Job Description",
                          company: job.company || "",
                          description: job.description,
                        });
                      }}
                    >
                      View full description
                    </button>
                  </div>
                )}

                {tags.length > 0 && (
                  <div className="job-tags">
                    {tags.map((tag, index) => (
                      <span key={`${tag}-${index}`} className="tag-pill">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                <div className="job-actions">
                  <label className="job-select">
                    <input
                      type="checkbox"
                      checked={selectedJobIndices.has(originalIndex)}
                      onChange={() => toggleSelection(originalIndex)}
                    />
                    Select
                  </label>

                  {job.application_link && (
                    <a
                      href={job.application_link}
                      target="_blank"
                      rel="noreferrer"
                      className="apply-link"
                    >
                      Apply on {siteLabel(job.source) || "site"}
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {descriptionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Job description"
          onClick={() => setDescriptionModal(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1rem",
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(900px, 100%)",
              maxHeight: "85vh",
              overflow: "hidden",
              background: "var(--surface, #111318)",
              border: "1px solid var(--border, #2a2f3a)",
              borderRadius: "var(--radius-lg, 12px)",
              boxShadow: "0 20px 60px rgba(0,0,0,0.45)",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                padding: "1rem 1.25rem",
                borderBottom: "1px solid var(--border, #2a2f3a)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "1rem",
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: "1.05rem", color: "var(--foreground)" }}>
                  {descriptionModal.title}
                </h3>
                {descriptionModal.company && (
                  <p style={{ margin: "0.25rem 0 0", color: "var(--foreground-muted)", fontSize: "0.85rem" }}>
                    {descriptionModal.company}
                  </p>
                )}
              </div>
              <div style={{ display: "flex", gap: "0.5rem", flexShrink: 0 }}>
                <button type="button" className="btn-secondary btn-sm" onClick={handleCopyDescription}>
                  {copied ? "Copied!" : "Copy"}
                </button>
                <button type="button" className="btn-ghost btn-sm" onClick={() => setDescriptionModal(null)} aria-label="Close">
                  Close
                </button>
              </div>
            </div>
            <div
              style={{
                padding: "1rem 1.25rem",
                overflow: "auto",
                whiteSpace: "pre-wrap",
                lineHeight: 1.65,
                fontSize: "0.9rem",
                color: "var(--foreground)",
              }}
            >
              {descriptionModal.description}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
