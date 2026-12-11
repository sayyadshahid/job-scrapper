"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Search,
} from "lucide-react";
import { draftEmail, fetchSavedJobs, tailorResume } from "../services/api";
import { exportJobsToFormat } from "../utils/export";
import {
  isHybridJob,
  isRemoteJob,
  locationWithWorkModel,
  siteLabel,
} from "../utils/jobs";

const PAGE_SIZE = 8;

interface HistorySession {
  name: string;
  role: string;
  location: string;
  platform: string;
  date: string;
  jobs: any[];
  totalJobs: number;
  latest: number;
}

const sessionKey = (job: any) => job.session_name || "Uncategorized Session";

const parseSessionName = (name: string, jobs: any[]) => {
  const cleaned = name || "Uncategorized Session";
  // Session names are written as: "{role} in {location} ({platform}) - {date}"
  const match = cleaned.match(/^(.*)\s+in\s+(.*?)\s*\(([^)]+)\)\s*-\s*(.*)$/);
  if (match) {
    return {
      role: match[1].trim(),
      location: match[2].trim(),
      platform: siteLabel(match[3].trim()),
      date: match[4].trim(),
    };
  }
  const first = jobs[0] || {};
  return {
    role: cleaned,
    location: first.location || "",
    platform: siteLabel(first.source),
    date: first.created_at ? new Date(first.created_at).toLocaleDateString() : "",
  };
};

const sessionMetaText = (session: HistorySession) =>
  [session.location, session.platform, session.date].filter(Boolean).join(" • ");

export default function HistoryTab({
  onCountChange,
}: {
  onCountChange?: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [savedJobs, setSavedJobs] = useState<any[]>([]);
  const [selectedSession, setSelectedSession] = useState<string | null>(null);
  const [expandedJobId, setExpandedJobId] = useState<number | null>(null);
  const [page, setPage] = useState(1);

  const [draftingId, setDraftingId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [tailoringId, setTailoringId] = useState<number | null>(null);
  const [tailored, setTailored] = useState<
    Record<number, { score: number | null; missing: string; warning: string }>
  >({});
  const [descriptionModal, setDescriptionModal] = useState<{
    title: string;
    company?: string;
    description: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const [searchTerm, setSearchTerm] = useState("");
  const [sourceFilter, setSourceFilter] = useState("All");
  const [timeFilter, setTimeFilter] = useState("All Time");
  const [workModeFilter, setWorkModeFilter] = useState("All");

  useEffect(() => {
    setLoading(true);
    fetchSavedJobs()
      .then((data) => {
        setSavedJobs(data);
        onCountChange?.();
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [onCountChange]);

  const handleDraftEmail = async (jobId: number) => {
    setDraftingId(jobId);
    try {
      const data = await draftEmail(jobId);
      setDrafts((prev) => ({ ...prev, [jobId]: data.email_draft }));
    } catch (e: any) {
      alert(`Error: ${e.message}`);
    } finally {
      setDraftingId(null);
    }
  };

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

  const handleTailorResume = async (jobId: number) => {
    setTailoringId(jobId);
    try {
      const result = await tailorResume(jobId);
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setTailored((prev) => ({
        ...prev,
        [jobId]: {
          score: result.atsScore,
          missing: result.atsMissing,
          warning: result.compileError,
        },
      }));
      setExpandedJobId(jobId);
    } catch (e: any) {
      alert(`Error: ${e.message}`);
    } finally {
      setTailoringId(null);
    }
  };

  const uniqueSources = useMemo(
    () => Array.from(new Set(savedJobs.map((j) => j.source))).filter(Boolean),
    [savedJobs]
  );

  const filteredJobs = useMemo(() => {
    return savedJobs.filter((job) => {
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
          if (pt.includes("year") || pt.includes("2 month") || pt.includes("3 month"))
            return false;
        }
      }

      if (workModeFilter && workModeFilter !== "All") {
        const remote = isRemoteJob(job);
        const hybrid = isHybridJob(job);
        if (workModeFilter === "Remote" && !remote) return false;
        if (workModeFilter === "Hybrid" && !hybrid) return false;
        if (workModeFilter === "On-site" && (remote || hybrid)) return false;
      }

      return true;
    });
  }, [savedJobs, searchTerm, sourceFilter, timeFilter, workModeFilter]);

  const sessions = useMemo<HistorySession[]>(() => {
    const totals = new Map<string, number>();
    savedJobs.forEach((job) => {
      const key = sessionKey(job);
      totals.set(key, (totals.get(key) || 0) + 1);
    });

    const groups = new Map<string, any[]>();
    filteredJobs.forEach((job) => {
      const key = sessionKey(job);
      const list = groups.get(key) || [];
      list.push(job);
      groups.set(key, list);
    });

    return Array.from(groups.entries())
      .map(([name, jobs]) => {
        const meta = parseSessionName(name, jobs);
        const latest = jobs.reduce((max, job) => {
          const t = job.created_at ? new Date(job.created_at).getTime() : 0;
          return Math.max(max, t);
        }, 0);
        return {
          name,
          ...meta,
          jobs,
          totalJobs: totals.get(name) || jobs.length,
          latest,
        };
      })
      .sort((a, b) => b.latest - a.latest);
  }, [filteredJobs, savedJobs]);

  // Keep the latest session selected by default, and fall back when a filter
  // removes the currently selected session from the visible list.
  useEffect(() => {
    setSelectedSession((prev) => {
      if (sessions.length === 0) return null;
      if (prev && sessions.some((s) => s.name === prev)) return prev;
      return sessions[0].name;
    });
  }, [sessions]);

  useEffect(() => {
    setPage(1);
  }, [selectedSession, searchTerm, sourceFilter, timeFilter, workModeFilter]);

  useEffect(() => {
    if (!descriptionModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDescriptionModal(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [descriptionModal]);

  const selected =
    sessions.find((s) => s.name === selectedSession) || sessions[0] || null;
  const activeSessionName = selected?.name ?? null;
  const visibleSessionJobs = selected?.jobs || [];
  const totalPages = Math.max(1, Math.ceil(visibleSessionJobs.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageJobs = visibleSessionJobs.slice(pageStart, pageStart + PAGE_SIZE);

  const scoredJobs = visibleSessionJobs.filter(
    (job) => typeof job.match_score === "number"
  );
  const avgMatch = scoredJobs.length
    ? Math.round(
        scoredJobs.reduce((sum, job) => sum + job.match_score, 0) /
          scoredJobs.length
      )
    : null;

  const sessionHeading = selected
    ? [selected.role, selected.location ? `in ${selected.location}` : ""]
        .filter(Boolean)
        .join(" ")
    : "";

  let scrapedLine = "";
  if (selected) {
    if (selected.platform && selected.date) {
      scrapedLine = `Scraped from ${selected.platform} on ${selected.date}`;
    } else if (selected.platform) {
      scrapedLine = `Scraped from ${selected.platform}`;
    } else if (selected.date) {
      scrapedLine = `Scraped on ${selected.date}`;
    }
  }
  const sessionSubtitle = selected
    ? [
        scrapedLine,
        `Showing ${visibleSessionJobs.length} of ${selected.totalJobs} saved jobs`,
      ]
        .filter(Boolean)
        .join(" • ")
    : "";

  const clearFilters = () => {
    setSearchTerm("");
    setSourceFilter("All");
    setTimeFilter("All Time");
    setWorkModeFilter("All");
  };

  const canExport = filteredJobs.length > 0 && !loading;

  return (
    <div className="history-page">
      <header className="page-header">
        <div className="page-header-text">
          <div className="page-title-row">
            <h2 className="results-title">Saved Jobs History</h2>
            <span className="matched-pill">
              {loading ? "Loading" : `${filteredJobs.length} visible`}
            </span>
          </div>
          <p className="results-sub">
            View your previous search sessions, filter saved roles, and export
            curated job lists.
          </p>
        </div>

        <div className="page-header-actions">
          <button
            type="button"
            className="btn-secondary btn-icon"
            onClick={() =>
              exportJobsToFormat(filteredJobs, "saved_jobs_history", "csv")
            }
            disabled={!canExport}
          >
            <Download size={14} />
            Download CSV
          </button>
          <button
            type="button"
            className="btn-primary btn-icon"
            onClick={() =>
              exportJobsToFormat(filteredJobs, "saved_jobs_history", "xlsx")
            }
            disabled={!canExport}
          >
            <FileSpreadsheet size={14} />
            Download Excel
          </button>
        </div>
      </header>

      {!loading && savedJobs.length > 0 && (
        <div className="filters-bar history-filters">
          <div className="history-filter-search">
            <div className="search-field">
              <Search size={15} className="search-field-icon" aria-hidden="true" />
              <input
                type="text"
                className="input"
                placeholder="Search title, company, description, location..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                aria-label="Search saved jobs"
              />
            </div>
          </div>

          <div className="history-filter-select history-filter-work-mode">
            <select
              className="select"
              value={workModeFilter}
              onChange={(e) => setWorkModeFilter(e.target.value)}
              aria-label="Filter by work mode"
            >
              <option value="All">All Work Modes</option>
              <option value="Remote">Remote</option>
              <option value="Hybrid">Hybrid</option>
              <option value="On-site">On-site</option>
            </select>
          </div>

          <div className="history-filter-select history-filter-platform">
            <select
              className="select"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              aria-label="Filter by platform"
            >
              <option value="All">All Platforms</option>
              {uniqueSources.map((s) => (
                <option key={s as string} value={s as string}>
                  {siteLabel(s as string)}
                </option>
              ))}
            </select>
          </div>

          <div className="history-filter-select history-filter-time">
            <select
              className="select"
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value)}
              aria-label="Filter by date posted"
            >
              <option value="All Time">All Time</option>
              <option value="Last 24 hours">Last 24 hours</option>
              <option value="Last 7 days">Last 7 days</option>
              <option value="Last 30 days">Last 30 days</option>
            </select>
          </div>
        </div>
      )}

      {loading ? (
        <div className="history-grid" aria-busy="true" aria-label="Loading history">
          <aside className="sessions-column">
            <h3 className="column-label">Search Sessions</h3>
            <div className="session-list">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton session-skeleton" />
              ))}
            </div>
          </aside>
          <section className="session-panel">
            <div className="session-panel-header">
              <div style={{ width: "100%" }}>
                <div className="skeleton skeleton-title" style={{ width: "40%" }} />
                <div className="skeleton skeleton-text w-1-2" style={{ margin: 0 }} />
              </div>
            </div>
            <div>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="panel-row-skeleton">
                  <div className="skeleton skeleton-text w-1-2" style={{ margin: 0 }} />
                  <div className="skeleton skeleton-text w-3-4" style={{ margin: "8px 0 0" }} />
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : savedJobs.length === 0 ? (
        <div className="state-card">
          <History size={34} className="state-icon" />
          <h3>No saved jobs yet</h3>
          <p>
            Run a search and save the roles you like — your sessions will show
            up here.
          </p>
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="state-card">
          <Search size={34} className="state-icon" />
          <h3>No results for these filters</h3>
          <p>Try a different search term or clear the filters.</p>
          <button type="button" className="btn-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      ) : (
        <div className="history-grid">
          <aside className="sessions-column">
            <h3 className="column-label">Search Sessions</h3>
            <div className="session-list" role="listbox" aria-label="Search sessions">
              {sessions.map((session) => {
                const isSelected = session.name === activeSessionName;
                const meta = sessionMetaText(session);
                return (
                  <button
                    key={session.name}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`session-item ${isSelected ? "selected" : ""}`}
                    onClick={() => setSelectedSession(session.name)}
                  >
                    <span className="session-item-body">
                      <span className="session-item-title">{session.role}</span>
                      {meta && <span className="session-item-meta">{meta}</span>}
                    </span>
                    <span className="count-pill">{session.jobs.length} Jobs</span>
                  </button>
                );
              })}
            </div>
          </aside>

          {selected && (
            <section className="session-panel">
              <header className="session-panel-header">
                <div className="session-panel-heading">
                  <h3 className="session-panel-title">{sessionHeading}</h3>
                  <p className="session-panel-sub">{sessionSubtitle}</p>
                </div>
                {avgMatch !== null && (
                  <span className="match-pill">Avg {avgMatch}% Match</span>
                )}
              </header>

              <div className="history-table-wrap">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>Role &amp; Company</th>
                      <th>Location</th>
                      <th>Match</th>
                      <th className="th-actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageJobs.map((job) => {
                      const isExpanded = expandedJobId === job.id;
                      const jobType = job.job_type || job.employment_type || "";
                      const companyLine = [job.company, jobType]
                        .filter(Boolean)
                        .join(" • ");
                      const locationText = locationWithWorkModel(job);
                      const tailoredResult = tailored[job.id];

                      return (
                        <Fragment key={job.id}>
                          <tr>
                            <td>
                              <div className="job-role-cell">
                                <span className="job-role-title">{job.title}</span>
                                {companyLine && (
                                  <span className="job-role-meta">{companyLine}</span>
                                )}
                              </div>
                            </td>
                            <td className="job-location-cell">
                              {locationText || null}
                            </td>
                            <td>
                              {typeof job.match_score === "number" || tailoredResult?.score != null ? (
                                <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                                  {typeof job.match_score === "number" ? (
                                    <span
                                      className={`match-pill ${
                                        job.match_score >= 85 ? "" : "muted"
                                      }`}
                                      title="Current match score"
                                    >
                                      {job.match_score}%
                                    </span>
                                  ) : (
                                    <span style={{ color: "var(--foreground-muted)", fontSize: "0.82rem" }}>—</span>
                                  )}
                                  {tailoredResult?.score != null && (
                                    <>
                                      <span style={{ color: "var(--foreground-muted)", fontSize: "0.82rem" }}>→</span>
                                      <span
                                        className={`match-pill ${tailoredResult.score >= 85 ? "" : "muted"}`}
                                        title="Match score after tailoring"
                                        style={{ borderColor: "rgba(16,185,129,0.45)" }}
                                      >
                                        {tailoredResult.score}%
                                      </span>
                                      <span style={{ fontSize: "0.72rem", color: "var(--foreground-muted)" }}>tailored</span>
                                    </>
                                  )}
                                </div>
                              ) : null}
                            </td>
                            <td>
                              <div className="history-row-actions">
                                <button
                                  type="button"
                                  className="btn-primary btn-sm"
                                  onClick={() => handleTailorResume(job.id)}
                                  disabled={tailoringId === job.id}
                                  title="Tailor your LaTeX resume to this job and download it"
                                >
                                  {tailoringId === job.id && (
                                    <span className="spinner" />
                                  )}
                                  {tailoringId === job.id ? "Tailoring..." : "Tailor"}
                                </button>
                                {job.application_link && (
                                  <a
                                    className="btn-ghost btn-sm"
                                    href={job.application_link}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    Open
                                    <ExternalLink size={12} />
                                  </a>
                                )}
                                <button
                                  type="button"
                                  className={`btn-ghost btn-sm details-toggle ${
                                    isExpanded ? "open" : ""
                                  }`}
                                  onClick={() =>
                                    setExpandedJobId(isExpanded ? null : job.id)
                                  }
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? "Hide details" : "Show details"}
                                  title="Show contact, keywords, drafts and tailoring details"
                                >
                                  <ChevronDown size={15} />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="history-detail-row">
                              <td colSpan={4}>
                                <div className="history-detail">
                                  <div className="history-detail-col">
                                    <span className="detail-label">Job details</span>
                                    {job.posted_time && (
                                      <div className="detail-line">
                                        <strong>Posted:</strong> {job.posted_time}
                                      </div>
                                    )}
                                    {job.created_at && (
                                      <div className="detail-line">
                                        <strong>Saved:</strong>{" "}
                                        {new Date(job.created_at).toLocaleString()}
                                      </div>
                                    )}
                                    {job.source && (
                                      <div className="detail-line">
                                        <strong>Platform:</strong>{" "}
                                        {siteLabel(job.source)}
                                      </div>
                                    )}
                                    {job.description && (
                                      <div style={{ marginTop: "0.6rem" }}>
                                        <button
                                          type="button"
                                          className="btn-secondary btn-sm"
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
                                    {job.missing_keywords && (
                                      <div className="missing-keywords-box">
                                        <strong
                                          style={{
                                            display: "block",
                                            marginBottom: "0.25rem",
                                          }}
                                        >
                                          Missing Keywords:
                                        </strong>
                                        {job.missing_keywords}
                                      </div>
                                    )}
                                    {tailoredResult && (
                                      <div
                                        className="missing-keywords-box"
                                        style={{
                                          marginTop: "0.5rem",
                                          borderColor: "var(--success)",
                                        }}
                                      >
                                        <strong
                                          style={{
                                            display: "block",
                                            marginBottom: "0.35rem",
                                          }}
                                        >
                                          Tailored Resume Match Score
                                        </strong>
                                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                          <span>
                                            Current: <strong>{typeof job.match_score === "number" ? `${job.match_score}%` : "N/A"}</strong>
                                          </span>
                                          <span style={{ color: "var(--foreground-muted)" }}>→</span>
                                          <span>
                                            After tailoring: <strong>{tailoredResult.score !== null ? `${tailoredResult.score}%` : "N/A"}</strong>
                                          </span>
                                        </div>
                                        {tailoredResult.missing && (
                                          <div style={{ marginTop: "0.35rem" }}>
                                            Still missing: {tailoredResult.missing}
                                          </div>
                                        )}
                                        {tailoredResult.warning && (
                                          <div
                                            style={{
                                              marginTop: "0.2rem",
                                              color: "var(--warning)",
                                            }}
                                          >
                                            PDF compile failed — downloaded .tex
                                            instead.
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  <div className="history-detail-col">
                                    {(job.contact_email ||
                                      job.contact_phone ||
                                      job.contact_website) && (
                                      <div className="contact-card">
                                        <strong className="contact-card-title">
                                          Contact Information
                                        </strong>
                                        {job.contact_email && (
                                          <div className="contact-item">
                                            <strong>Email:</strong>{" "}
                                            <a href={`mailto:${job.contact_email}`}>
                                              {job.contact_email}
                                            </a>
                                          </div>
                                        )}
                                        {job.contact_phone && (
                                          <div className="contact-item">
                                            <strong>Phone:</strong>{" "}
                                            <span>{job.contact_phone}</span>
                                          </div>
                                        )}
                                        {job.contact_website && (
                                          <div className="contact-item">
                                            <strong>Website:</strong>{" "}
                                            <a
                                              href={job.contact_website}
                                              target="_blank"
                                              rel="noreferrer"
                                            >
                                              {job.contact_website}
                                            </a>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {!job.contact_email &&
                                      !job.contact_phone &&
                                      !job.contact_website &&
                                      job.contact_info && (
                                        <div className="contact-card">
                                          <strong className="contact-card-title">
                                            Contact Information
                                          </strong>
                                          <span style={{ whiteSpace: "pre-wrap" }}>
                                            {job.contact_info}
                                          </span>
                                        </div>
                                      )}

                                    {drafts[job.id] && (
                                      <div className="draft-card">
                                        <strong className="draft-card-title">
                                          Drafted Email
                                        </strong>
                                        {drafts[job.id]}
                                      </div>
                                    )}

                                    <button
                                      type="button"
                                      className="btn-secondary btn-sm"
                                      onClick={() => handleDraftEmail(job.id)}
                                      disabled={draftingId === job.id}
                                    >
                                      {draftingId === job.id && (
                                        <span className="spinner on-dark" />
                                      )}
                                      {draftingId === job.id
                                        ? "Drafting..."
                                        : drafts[job.id]
                                          ? "Redraft Email"
                                          : "Draft Email"}
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {visibleSessionJobs.length > PAGE_SIZE && (
                <div className="history-pagination">
                  <span className="pagination-info">
                    Showing {pageStart + 1}–
                    {Math.min(pageStart + PAGE_SIZE, visibleSessionJobs.length)} of{" "}
                    {visibleSessionJobs.length}
                  </span>
                  <div className="pagination-controls">
                    <button
                      type="button"
                      className="page-btn"
                      onClick={() => setPage(Math.max(1, currentPage - 1))}
                      disabled={currentPage === 1}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span className="page-status">
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="page-btn"
                      onClick={() =>
                        setPage(Math.min(totalPages, currentPage + 1))
                      }
                      disabled={currentPage === totalPages}
                      aria-label="Next page"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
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
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={handleCopyDescription}
                >
                  {copied ? "Copied!" : "Copy"}
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setDescriptionModal(null)}
                  aria-label="Close"
                >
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
