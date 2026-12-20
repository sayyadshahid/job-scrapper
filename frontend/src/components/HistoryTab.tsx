"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Search,
  Clock,
  CheckCircle2,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react";
import { deleteJob, deleteSession, draftEmail, fetchSavedJobs, renameSession, searchLinkedInProfiles, tailorResume, updateJobTracking } from "../services/api";
import type { LinkedInProfileResult } from "../services/api";
import { exportJobsToFormat } from "../utils/export";
import {
  isHybridJob,
  isRemoteJob,
  locationWithWorkModel,
  siteLabel,
} from "../utils/jobs";

const PAGE_SIZE = 8;

const STATUS_OPTIONS = [
  { value: "saved", label: "Saved" },
  { value: "applied", label: "Applied" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
  { value: "hired", label: "Hired" },
  { value: "rejected", label: "Rejected" },
  { value: "no_response", label: "No response" },
  { value: "withdrawn", label: "Withdrawn" },
] as const;

const STATUS_LABEL: Record<string, string> = Object.fromEntries(STATUS_OPTIONS.map(o => [o.value, o.label]));

const statusColor = (status: string) => {
  switch (status) {
    case "applied": return { bg: "rgba(59,130,246,0.12)", fg: "#60a5fa", border: "rgba(59,130,246,0.35)" };
    case "interview": return { bg: "rgba(168,85,247,0.12)", fg: "#c084fc", border: "rgba(168,85,247,0.35)" };
    case "offer": return { bg: "rgba(16,185,129,0.12)", fg: "#34d399", border: "rgba(16,185,129,0.35)" };
    case "hired": return { bg: "rgba(34,197,94,0.16)", fg: "#4ade80", border: "rgba(34,197,94,0.4)" };
    case "rejected": return { bg: "rgba(239,68,68,0.10)", fg: "#f87171", border: "rgba(239,68,68,0.35)" };
    case "no_response": return { bg: "rgba(245,158,11,0.10)", fg: "#fbbf24", border: "rgba(245,158,11,0.35)" };
    case "withdrawn": return { bg: "rgba(148,163,184,0.10)", fg: "#cbd5e1", border: "rgba(148,163,184,0.35)" };
    default: return { bg: "rgba(148,163,184,0.10)", fg: "#cbd5e1", border: "rgba(148,163,184,0.25)" };
  }
};

const toLocalInput = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (v: string) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const isFollowUpDue = (job: any) => {
  if (!job?.next_follow_up_at) return false;
  const s = job.status || "saved";
  if (["hired", "rejected", "no_response", "withdrawn", "offer"].includes(s)) return false;
  const t = new Date(job.next_follow_up_at).getTime();
  return !Number.isNaN(t) && t <= Date.now();
};
const fmtDate = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString();
};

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
  const [linkedinLoadingId, setLinkedinLoadingId] = useState<number | null>(null);
  const [linkedinResults, setLinkedinResults] = useState<Record<number, { company: string; profiles: LinkedInProfileResult[]; error?: string }>>({});
  const [openMenuJobId, setOpenMenuJobId] = useState<number | null>(null);
  const [deletingJobId, setDeletingJobId] = useState<number | null>(null);
  const [sessionAction, setSessionAction] = useState<{ name: string; type: "rename" | "delete" } | null>(null);
  const [linkedinModalJobId, setLinkedinModalJobId] = useState<number | null>(null);
  const [copiedMsgKey, setCopiedMsgKey] = useState<string | null>(null);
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
  const [statusFilter, setStatusFilter] = useState("All");
  const [followUpOnly, setFollowUpOnly] = useState(false);
  const [trackingDrafts, setTrackingDrafts] = useState<Record<number, any>>({});
  const [savingTrackingId, setSavingTrackingId] = useState<number | null>(null);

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

  const handleDeleteJob = async (jobId: number) => {
    if (!confirm("Delete this saved job?")) return;
    setDeletingJobId(jobId);
    try {
      await deleteJob(jobId);
      setSavedJobs((prev) => prev.filter((j) => j.id !== jobId));
      setDrafts((prev) => { const n = { ...prev }; delete n[jobId]; return n; });
      setTailored((prev) => { const n = { ...prev }; delete n[jobId]; return n; });
      setLinkedinResults((prev) => { const n = { ...prev }; delete n[jobId]; return n; });
      setTrackingDrafts((prev) => { const n = { ...prev }; delete n[jobId]; return n; });
      if (expandedJobId === jobId) setExpandedJobId(null);
      if (openMenuJobId === jobId) setOpenMenuJobId(null);
      onCountChange?.();
    } catch (e: any) {
      alert(`Error: ${e.message || "Failed to delete job"}`);
    } finally {
      setDeletingJobId(null);
    }
  };

  const handleRenameSession = async (name: string) => {
    const next = prompt("Rename session", name);
    if (next == null) return;
    const trimmed = next.trim();
    if (!trimmed || trimmed === name) return;
    try {
      await renameSession(name, trimmed);
      setSavedJobs((prev) => prev.map((j) => (sessionKey(j) === name ? { ...j, session_name: trimmed } : j)));
      setSelectedSession((prev) => (prev === name ? trimmed : prev));
    } catch (e: any) {
      alert(`Error: ${e.message || "Failed to rename session"}`);
    } finally {
      setSessionAction(null);
    }
  };

  const handleDeleteSession = async (name: string) => {
    if (!confirm(`Delete session "${name}" and all its saved jobs?`)) return;
    try {
      await deleteSession(name);
      setSavedJobs((prev) => prev.filter((j) => sessionKey(j) !== name));
      if (selectedSession === name) setSelectedSession(null);
      onCountChange?.();
    } catch (e: any) {
      alert(`Error: ${e.message || "Failed to delete session"}`);
    } finally {
      setSessionAction(null);
    }
  };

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

  const buildConnectionDraft = (job: any, profile: LinkedInProfileResult) => {
    const firstName = (profile.name || "").trim().split(/\s+/)[0];
    const greeting = firstName && !/^(search|linkedin)/i.test(firstName) ? `Hi ${firstName},` : "Hi,";
    const company = profile.company || job?.company || "your company";
    const role = (job?.title || "a relevant role").trim();
    const hint = (profile.role_hint || "").toLowerCase();
    if (hint.includes("recruit") || hint.includes("hr") || hint.includes("talent")) {
      return `${greeting} I came across your profile while exploring ${company}. I’m interested in the ${role} opening and would love to connect. If appropriate, I’d appreciate any guidance on the application process. Thank you.`;
    }
    if (hint.includes("cto") || hint.includes("head") || hint.includes("manager") || hint.includes("lead")) {
      return `${greeting} I came across your profile while learning more about ${company}. I’m interested in the ${role} role and would value connecting with you. I’d appreciate the chance to follow your work and learn more about the team.`;
    }
    return `${greeting} I came across your profile while exploring opportunities at ${company}. I’m interested in the ${role} role and would be glad to connect.`;
  };

  const handleCopyConnectionDraft = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgKey(key);
      setTimeout(() => setCopiedMsgKey((k) => (k === key ? null : k)), 1500);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopiedMsgKey(key);
      setTimeout(() => setCopiedMsgKey((k) => (k === key ? null : k)), 1500);
    }
  };

  const fetchLinkedInProfiles = async (job: any, openModal = true) => {
    if (openModal) setLinkedinModalJobId(job.id);
    setLinkedinLoadingId(job.id);
    try {
      const data = await searchLinkedInProfiles(job.id);
      setLinkedinResults((prev) => ({
        ...prev,
        [job.id]: { company: data.company, profiles: data.profiles || [] },
      }));
    } catch (e: any) {
      setLinkedinResults((prev) => ({
        ...prev,
        [job.id]: { company: job.company || "Company", profiles: [], error: e.message || "Failed to find profiles" },
      }));
    } finally {
      setLinkedinLoadingId(null);
    }
  };

  const handleFindLinkedInProfiles = async (job: any) => {
    setLinkedinModalJobId(job.id);
    if (linkedinResults[job.id]?.profiles?.length && !linkedinResults[job.id]?.error) return;
    await fetchLinkedInProfiles(job, true);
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

      if (statusFilter && statusFilter !== "All") {
        if (statusFilter === "offers") {
          const s = job.status || "saved";
          if (s !== "offer" && s !== "hired") return false;
        } else if ((job.status || "saved") !== statusFilter) {
          return false;
        }
      }

      if (followUpOnly && !isFollowUpDue(job)) return false;

      return true;
    });
  }, [savedJobs, searchTerm, sourceFilter, timeFilter, workModeFilter, statusFilter, followUpOnly]);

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
  }, [selectedSession, searchTerm, sourceFilter, timeFilter, workModeFilter, statusFilter, followUpOnly]);

  useEffect(() => {
    if (!descriptionModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDescriptionModal(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [descriptionModal]);

  useEffect(() => {
    if (linkedinModalJobId == null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLinkedinModalJobId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [linkedinModalJobId]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.("[data-job-menu]")) setOpenMenuJobId(null);
      if (!target?.closest?.("[data-session-menu]")) setSessionAction(null);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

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
    setStatusFilter("All");
    setFollowUpOnly(false);
  };

  const canExport = filteredJobs.length > 0 && !loading;

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: savedJobs.length, due: 0 };
    for (const opt of STATUS_OPTIONS) counts[opt.value] = 0;
    for (const job of savedJobs) {
      const s = job.status || "saved";
      counts[s] = (counts[s] || 0) + 1;
      if (isFollowUpDue(job)) counts.due += 1;
    }
    return counts;
  }, [savedJobs]);

  const getDraft = (job: any) => {
    const d = trackingDrafts[job.id];
    if (d) return d;
    return {
      status: job.status || "saved",
      applied_at: toLocalInput(job.applied_at),
      next_follow_up_at: toLocalInput(job.next_follow_up_at),
      last_contacted_at: toLocalInput(job.last_contacted_at),
      notes: job.notes || "",
    };
  };

  const setDraftField = (jobId: number, field: string, value: string) => {
    setTrackingDrafts((prev) => {
      const job = savedJobs.find((j) => j.id === jobId) || {};
      const base = prev[jobId] || {
        status: job.status || "saved",
        applied_at: toLocalInput(job.applied_at),
        next_follow_up_at: toLocalInput(job.next_follow_up_at),
        last_contacted_at: toLocalInput(job.last_contacted_at),
        notes: job.notes || "",
      };
      return { ...prev, [jobId]: { ...base, [field]: value } };
    });
  };

  const handleSaveTracking = async (job: any) => {
    const draft = getDraft(job);
    setSavingTrackingId(job.id);
    try {
      const payload = {
        status: draft.status,
        applied_at: fromLocalInput(draft.applied_at),
        next_follow_up_at: fromLocalInput(draft.next_follow_up_at),
        last_contacted_at: fromLocalInput(draft.last_contacted_at),
        notes: draft.notes ?? "",
      };
      const updated = await updateJobTracking(job.id, payload);
      setSavedJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, ...updated } : j)));
      setTrackingDrafts((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
    } catch (e: any) {
      alert(`Error: ${e.message || "Failed to update job"}`);
    } finally {
      setSavingTrackingId(null);
    }
  };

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
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "0.75rem", marginBottom: "1rem" }}>
            {[
              { label: "Saved", value: statusCounts.saved || 0, key: "saved", color: "#cbd5e1" },
              { label: "Applied", value: statusCounts.applied || 0, key: "applied", color: "#60a5fa" },
              { label: "Interview", value: statusCounts.interview || 0, key: "interview", color: "#c084fc" },
              { label: "Offers/Hired", value: (statusCounts.offer || 0) + (statusCounts.hired || 0), key: "offers", color: "#34d399" },
              { label: "Due follow-up", value: statusCounts.due || 0, key: "due", color: "#fbbf24" },
            ].map((card) => {
              const active = (card.key === "due" && followUpOnly) || (card.key !== "due" && !followUpOnly && statusFilter === card.key);
              return (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => {
                    if (card.key === "due") { setFollowUpOnly((v) => !v); setStatusFilter("All"); }
                    else { setFollowUpOnly(false); setStatusFilter((prev) => prev === card.key ? "All" : card.key); }
                  }}
                  style={{
                    textAlign: "left",
                    padding: "0.9rem 1rem",
                    borderRadius: 12,
                    border: `1px solid ${active ? card.color : "var(--border)"}`,
                    background: active ? "rgba(255,255,255,0.04)" : "var(--surface, rgba(255,255,255,0.02))",
                    cursor: "pointer",
                  }}
                  title={`Filter by ${card.label}`}
                >
                  <div style={{ fontSize: "0.75rem", color: "var(--foreground-muted)", marginBottom: 6 }}>{card.label}</div>
                  <div style={{ fontSize: "1.4rem", fontWeight: 700, color: card.color, lineHeight: 1 }}>{card.value}</div>
                </button>
              );
            })}
          </div>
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

            <div className="history-filter-select history-filter-time">
              <select
                className="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by application status"
              >
                <option value="All">All Statuses</option>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", margin: "0 0 1rem 0", alignItems: "center" }}>
            <button
              type="button"
              className={`btn-ghost btn-sm ${statusFilter === "All" && !followUpOnly ? "active" : ""}`}
              onClick={() => { setStatusFilter("All"); setFollowUpOnly(false); }}
              style={{ border: "1px solid var(--border)", borderRadius: 999, padding: "0.3rem 0.7rem" }}
            >
              All <span style={{ opacity: 0.7, marginLeft: 4 }}>{statusCounts.all || 0}</span>
            </button>
            {STATUS_OPTIONS.map((s) => (
              <button
                key={s.value}
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => { setStatusFilter(s.value); setFollowUpOnly(false); }}
                style={{
                  border: `1px solid ${statusFilter === s.value && !followUpOnly ? statusColor(s.value).border : "var(--border)"}`,
                  borderRadius: 999,
                  padding: "0.3rem 0.7rem",
                  background: statusFilter === s.value && !followUpOnly ? statusColor(s.value).bg : "transparent",
                  color: statusFilter === s.value && !followUpOnly ? statusColor(s.value).fg : "inherit",
                }}
              >
                {s.label} <span style={{ opacity: 0.7, marginLeft: 4 }}>{statusCounts[s.value] || 0}</span>
              </button>
            ))}
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => { setFollowUpOnly((v) => !v); setStatusFilter("All"); }}
              style={{
                border: `1px solid ${followUpOnly ? "rgba(245,158,11,0.45)" : "var(--border)"}`,
                borderRadius: 999,
                padding: "0.3rem 0.7rem",
                background: followUpOnly ? "rgba(245,158,11,0.10)" : "transparent",
                color: followUpOnly ? "#fbbf24" : "inherit",
                marginLeft: "auto",
              }}
              title="Show jobs whose follow-up date is due"
            >
              <Clock size={13} style={{ marginRight: 4, verticalAlign: "-2px" }} />
              Due follow-up <span style={{ opacity: 0.8, marginLeft: 4 }}>{statusCounts.due || 0}</span>
            </button>
          </div>
        </>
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
                const menuOpen = sessionAction?.name === session.name;
                return (
                  <div
                    key={session.name}
                    role="option"
                    aria-selected={isSelected}
                    className={`session-item ${isSelected ? "selected" : ""}`}
                  >
                    <button
                      type="button"
                      className="session-item-main"
                      onClick={() => setSelectedSession(session.name)}
                      title={session.name}
                    >
                      <span className="session-item-body">
                        <span className="session-item-title">{session.role}</span>
                        {meta && <span className="session-item-meta">{meta}</span>}
                      </span>
                      <span className="count-pill">{session.jobs.length} Jobs</span>
                    </button>
                    <div className="session-item-actions" data-session-menu>
                      <button
                        type="button"
                        className="session-menu-trigger"
                        aria-label={`Session actions for ${session.role}`}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSessionAction((prev) => (prev?.name === session.name ? null : { name: session.name, type: "rename" }));
                        }}
                      >
                        <MoreHorizontal size={16} />
                      </button>
                      {menuOpen && (
                        <div className="session-menu" role="menu">
                          <button
                            type="button"
                            className="session-menu-item"
                            role="menuitem"
                            onClick={(e) => { e.stopPropagation(); handleRenameSession(session.name); }}
                          >
                            <Pencil size={13} /> Rename
                          </button>
                          <button
                            type="button"
                            className="session-menu-item danger"
                            role="menuitem"
                            onClick={(e) => { e.stopPropagation(); handleDeleteSession(session.name); }}
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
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
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                  {(() => {
                    const companyJob = visibleSessionJobs.find((j: any) => (j.company || "").trim());
                    if (!companyJob) return null;
                    const loading = linkedinLoadingId === companyJob.id;
                    return (
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        onClick={() => handleFindLinkedInProfiles(companyJob)}
                        disabled={loading}
                        title={`Find LinkedIn HR/manager/CTO contacts for ${companyJob.company}`}
                      >
                        {loading && <span className="spinner on-dark" />}
                        {loading ? "Finding..." : "Find LinkedIn Contacts"}
                      </button>
                    );
                  })()}
                  {avgMatch !== null && (
                    <span className="match-pill">Avg {avgMatch}% Match</span>
                  )}
                </div>
              </header>

              <div className="history-table-wrap">
                <table className="history-table">
                  <thead>
                    <tr>
                      <th>Role &amp; Company</th>
                      <th>Location</th>
                      <th>Status</th>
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
                          <tr
                            className="history-row-clickable"
                            onClick={() => setExpandedJobId(isExpanded ? null : job.id)}
                          >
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
                              {(() => {
                                const st = job.status || "saved";
                                const c = statusColor(st);
                                const due = isFollowUpDue(job);
                                return (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                                    <span style={{ fontSize: "0.72rem", padding: "0.18rem 0.55rem", borderRadius: 999, background: c.bg, color: c.fg, border: `1px solid ${c.border}`, fontWeight: 600, whiteSpace: "nowrap" }}>
                                      {STATUS_LABEL[st] || st}
                                    </span>
                                    {due && (
                                      <span style={{ fontSize: "0.68rem", color: "#fbbf24", display: "inline-flex", alignItems: "center", gap: 4 }}>
                                        <Clock size={11} /> Follow-up due
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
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
                            <td onClick={(e) => e.stopPropagation()}>
                              <div className="history-row-actions">
                                <button
                                  type="button"
                                  className="btn-secondary btn-sm"
                                  onClick={() => handleFindLinkedInProfiles(job)}
                                  disabled={linkedinLoadingId === job.id || !job.company}
                                  title={job.company ? `Find LinkedIn HR/manager/team contacts at ${job.company}` : "No company name available for this job"}
                                >
                                  {linkedinLoadingId === job.id && <span className="spinner on-dark" />}
                                  {linkedinLoadingId === job.id ? "Finding..." : "LinkedIn"}
                                </button>
                                <div className="job-menu-wrap" data-job-menu>
                                  <button
                                    type="button"
                                    className="job-menu-trigger"
                                    aria-label={`Actions for ${job.title}`}
                                    aria-haspopup="menu"
                                    aria-expanded={openMenuJobId === job.id}
                                    onClick={() => setOpenMenuJobId((prev) => (prev === job.id ? null : job.id))}
                                  >
                                    <MoreHorizontal size={16} />
                                  </button>
                                  {openMenuJobId === job.id && (
                                    <div className="job-menu" role="menu">
                                      <button
                                        type="button"
                                        className="job-menu-item"
                                        role="menuitem"
                                        onClick={() => { setOpenMenuJobId(null); handleTailorResume(job.id); }}
                                        disabled={tailoringId === job.id}
                                      >
                                        {tailoringId === job.id ? "Tailoring..." : "Tailor resume"}
                                      </button>
                                      {job.application_link ? (
                                        <a
                                          className="job-menu-item"
                                          role="menuitem"
                                          href={job.application_link}
                                          target="_blank"
                                          rel="noreferrer"
                                          onClick={() => setOpenMenuJobId(null)}
                                        >
                                          Open job <ExternalLink size={12} />
                                        </a>
                                      ) : (
                                        <button type="button" className="job-menu-item" role="menuitem" disabled>
                                          Open job
                                        </button>
                                      )}
                                      <div className="job-menu-divider" />
                                      <button
                                        type="button"
                                        className="job-menu-item danger"
                                        role="menuitem"
                                        onClick={() => { setOpenMenuJobId(null); handleDeleteJob(job.id); }}
                                        disabled={deletingJobId === job.id}
                                      >
                                        {deletingJobId === job.id ? "Deleting..." : "Delete"}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="history-detail-row">
                              <td colSpan={5}>
                                <div className="history-detail">
                                  <div className="history-detail-col">
                                    <span className="detail-label">Application tracking</span>
                                    {(() => {
                                      const draft = getDraft(job);
                                      const st = draft.status || "saved";
                                      const c = statusColor(st);
                                      return (
                                        <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                                          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
                                            <span style={{ fontSize: "0.72rem", padding: "0.18rem 0.55rem", borderRadius: 999, background: c.bg, color: c.fg, border: `1px solid ${c.border}`, fontWeight: 600 }}>
                                              {STATUS_LABEL[st] || st}
                                            </span>
                                            {isFollowUpDue({ ...job, ...{ next_follow_up_at: fromLocalInput(draft.next_follow_up_at) || job.next_follow_up_at, status: st } }) && (
                                              <span style={{ fontSize: "0.72rem", color: "#fbbf24", display: "inline-flex", alignItems: "center", gap: 4 }}>
                                                <Clock size={12} /> Follow-up due
                                              </span>
                                            )}
                                          </div>
                                          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.78rem" }}>
                                            <span style={{ color: "var(--foreground-muted)" }}>Status</span>
                                            <select className="select" value={draft.status} onChange={(e) => setDraftField(job.id, "status", e.target.value)}>
                                              {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                            </select>
                                          </label>
                                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
                                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.78rem" }}>
                                              <span style={{ color: "var(--foreground-muted)" }}>Applied at</span>
                                              <input className="input" type="datetime-local" value={draft.applied_at} onChange={(e) => setDraftField(job.id, "applied_at", e.target.value)} />
                                            </label>
                                            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.78rem" }}>
                                              <span style={{ color: "var(--foreground-muted)" }}>Next follow-up</span>
                                              <input className="input" type="datetime-local" value={draft.next_follow_up_at} onChange={(e) => setDraftField(job.id, "next_follow_up_at", e.target.value)} />
                                            </label>
                                          </div>
                                          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.78rem" }}>
                                            <span style={{ color: "var(--foreground-muted)" }}>Last contacted</span>
                                            <input className="input" type="datetime-local" value={draft.last_contacted_at} onChange={(e) => setDraftField(job.id, "last_contacted_at", e.target.value)} />
                                          </label>
                                          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.78rem" }}>
                                            <span style={{ color: "var(--foreground-muted)" }}>Notes</span>
                                            <textarea className="input" rows={3} placeholder="Interview notes, who you contacted, next steps..." value={draft.notes} onChange={(e) => setDraftField(job.id, "notes", e.target.value)} style={{ resize: "vertical" }} />
                                          </label>
                                          <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                                            <button type="button" className="btn-primary btn-sm" onClick={() => handleSaveTracking(job)} disabled={savingTrackingId === job.id}>
                                              {savingTrackingId === job.id ? <span className="spinner" /> : <CheckCircle2 size={13} />}
                                              {savingTrackingId === job.id ? "Saving..." : "Save tracking"}
                                            </button>
                                            {job.status_updated_at && (
                                              <span style={{ fontSize: "0.72rem", color: "var(--foreground-muted)" }}>Updated {fmtDate(job.status_updated_at)}</span>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </div>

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

                                    {(job.contact_email || job.contact_phone || job.contact_website) && (
                                      <div className="contact-card" style={{ marginTop: "0.75rem" }}>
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
                                        <div className="contact-card" style={{ marginTop: "0.75rem" }}>
                                          <strong className="contact-card-title">
                                            Contact Information
                                          </strong>
                                          <span style={{ whiteSpace: "pre-wrap" }}>
                                            {job.contact_info}
                                          </span>
                                        </div>
                                      )}

                                    <div className="contact-card" style={{ marginTop: "0.75rem" }}>
                                      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "center", marginBottom: "0.5rem" }}>
                                        <strong className="contact-card-title" style={{ margin: 0 }}>
                                          LinkedIn contacts (for connection)
                                        </strong>
                                        <button
                                          type="button"
                                          className="btn-secondary btn-sm"
                                          onClick={() => handleFindLinkedInProfiles(job)}
                                          disabled={linkedinLoadingId === job.id || !job.company}
                                        >
                                          {linkedinLoadingId === job.id ? "Searching..." : (linkedinResults[job.id]?.profiles?.length ? "View contacts" : "Find profiles")}
                                        </button>
                                      </div>
                                      <div style={{ fontSize: "0.8rem", color: "var(--foreground-muted)" }}>
                                        {linkedinResults[job.id]?.profiles?.length
                                          ? `${linkedinResults[job.id].profiles.length} profiles found for ${linkedinResults[job.id].company || job.company}. Open to copy a ready connection message.`
                                          : <>Find HR, recruiter, hiring manager, team lead, or CTO profiles for <strong>{job.company || "this company"}</strong>.</>}
                                      </div>
                                    </div>

                                    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginTop: "0.75rem" }}>
                                      {job.description && (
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

                                    {drafts[job.id] && (
                                      <div className="draft-card" style={{ marginTop: "0.75rem" }}>
                                        <strong className="draft-card-title">
                                          Drafted Email
                                        </strong>
                                        {drafts[job.id]}
                                      </div>
                                    )}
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

      {linkedinModalJobId != null && (() => {
        const job = savedJobs.find((j) => j.id === linkedinModalJobId);
        const result = linkedinResults[linkedinModalJobId];
        const profiles = result?.profiles || [];
        return (
          <div role="dialog" aria-modal="true" aria-label="LinkedIn contacts" onClick={() => setLinkedinModalJobId(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: "1rem", zIndex: 1000 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: "min(920px, 100%)", maxHeight: "85vh", overflow: "hidden", background: "var(--surface, #111318)", border: "1px solid var(--border, #2a2f3a)", borderRadius: "var(--radius-lg, 12px)", boxShadow: "0 20px 60px rgba(0,0,0,0.45)", display: "flex", flexDirection: "column" }}>
              <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid var(--border, #2a2f3a)", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "1.05rem", color: "var(--foreground)" }}>LinkedIn contacts</h3>
                  <p style={{ margin: "0.25rem 0 0", color: "var(--foreground-muted)", fontSize: "0.85rem" }}>{(result?.company || job?.company || "Company")} {job?.title ? `• ${job.title}` : ""} • HR / recruiter / hiring manager / team lead / CTO</p>
                </div>
                <div style={{ display: "flex", gap: "0.5rem", flexShrink: 0 }}>
                  <button type="button" className="btn-secondary btn-sm" onClick={() => job && fetchLinkedInProfiles(job, true)} disabled={linkedinLoadingId === linkedinModalJobId || !job}>{linkedinLoadingId === linkedinModalJobId ? "Searching..." : "Refresh"}</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setLinkedinModalJobId(null)}>Close</button>
                </div>
              </div>
              <div style={{ padding: "1rem 1.25rem", overflow: "auto", display: "flex", flexDirection: "column", gap: "0.85rem" }}>
                {linkedinLoadingId === linkedinModalJobId && <div style={{ color: "var(--foreground-muted)" }}>Searching LinkedIn profiles...</div>}
                {!linkedinLoadingId && result?.error && <div style={{ color: "var(--danger, #f87171)", fontSize: "0.9rem" }}>{result.error}</div>}
                {!linkedinLoadingId && !result?.error && profiles.length === 0 && <div style={{ color: "var(--foreground-muted)" }}>No profiles found yet. Try Refresh.</div>}
                {profiles.map((p, idx) => {
                  const draft = buildConnectionDraft(job, p);
                  const key = `${linkedinModalJobId}-${idx}`;
                  const copiedMsg = copiedMsgKey === key;
                  return (
                    <div key={key} style={{ border: "1px solid var(--border)", borderRadius: 10, padding: "0.9rem", background: "rgba(255,255,255,0.02)" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem", alignItems: "flex-start", flexWrap: "wrap" }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: "var(--foreground)" }}>{p.name || "LinkedIn profile"}</div>
                          <div style={{ fontSize: "0.78rem", color: "var(--foreground-muted)", marginTop: 3 }}>{(p.role_hint || "Relevant role") + (p.company ? ` • ${p.company}` : "")}{p.is_search_link ? " • search link" : ""}</div>
                          {p.snippet && <div style={{ fontSize: "0.76rem", color: "var(--foreground-muted)", marginTop: 6, lineHeight: 1.4 }}>{p.snippet}</div>}
                        </div>
                        <a className="btn-secondary btn-sm" href={p.profile_url} target="_blank" rel="noreferrer" style={{ flexShrink: 0 }}>{p.is_search_link ? "Open search" : "Open profile"} <ExternalLink size={12} /></a>
                      </div>
                      <div style={{ marginTop: "0.75rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "center", marginBottom: 6 }}>
                          <span style={{ fontSize: "0.74rem", color: "var(--foreground-muted)", fontWeight: 600 }}>Connection message draft</span>
                          <button type="button" className="btn-ghost btn-sm" onClick={() => handleCopyConnectionDraft(key, draft)}>{copiedMsg ? "Copied!" : "Copy message"}</button>
                        </div>
                        <textarea className="input" readOnly value={draft} rows={3} style={{ width: "100%", resize: "vertical", fontSize: "0.8rem", lineHeight: 1.45 }} />
                      </div>
                    </div>
                  );
                })}
                <div style={{ fontSize: "0.74rem", color: "var(--foreground-muted)" }}>Tip: personalize the first line before sending. Prioritize recruiter/HR for process, hiring manager/team lead/CTO for role fit.</div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
