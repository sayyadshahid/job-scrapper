"use client";

import { useCallback, useEffect, useState } from "react";
import { Briefcase, FilePenLine, History, Search, TerminalSquare, User, Zap } from "lucide-react";
import ScraperCriteria from "../components/ScraperCriteria";
import ProfileTab from "../components/ProfileTab";
import HistoryTab from "../components/HistoryTab";
import SearchResults from "../components/SearchResults";
import PureScraperTab from "../components/PureScraperTab";
import TerminalPanel from "../components/TerminalPanel";
import EditResumeTab from "../components/EditResumeTab";
import { fetchProfile, fetchSavedJobs, scrapeJobs } from "../services/api";

type Tab = "search" | "history" | "edit-resume" | "profile" | "pure-scraper";

interface SessionContext {
  role: string;
  location: string;
  targetSite: string;
  workModel: string;
  datePosted: string;
  experienceLevel: string;
}

const emptySession: SessionContext = {
  role: "",
  location: "",
  targetSite: "",
  workModel: "",
  datePosted: "",
  experienceLevel: "",
};

export default function Home() {
  const [activeTab, setActiveTab] = useState<Tab>("search");

  // Search state
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPayload, setLastPayload] = useState<any | null>(null);
  const [sessionContext, setSessionContext] = useState<SessionContext>(emptySession);

  // Navbar state
  const [profileName, setProfileName] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const [terminalOpen, setTerminalOpen] = useState(false);

  const refreshSavedCount = useCallback(() => {
    fetchSavedJobs()
      .then((data) => setSavedCount(Array.isArray(data) ? data.length : 0))
      .catch(() => {
        /* count is decorative; keep the app usable if it fails */
      });
  }, []);

  const refreshProfileName = useCallback(() => {
    fetchProfile()
      .then((data) => setProfileName(data?.full_name || ""))
      .catch(() => {
        /* profile is optional for the navbar */
      });
  }, []);

  useEffect(() => {
    refreshProfileName();
    refreshSavedCount();
  }, [refreshProfileName, refreshSavedCount]);

  const handleSearch = async (payload: any) => {
    setLoading(true);
    setJobs([]);
    setError(null);
    setLastPayload(payload);
    setSessionContext({
      role: payload.role || "",
      location: payload.location || "",
      targetSite: payload.target_site || "",
      workModel: payload.work_model || "",
      datePosted: payload.date_posted || "",
      experienceLevel: payload.experience_level || "",
    });

    try {
      const data = await scrapeJobs(payload);
      setJobs(Array.isArray(data) ? data : []);
    } catch (err: any) {
      const message =
        err?.response?.data?.detail ||
        err?.message ||
        "Something went wrong while scraping. Please try again.";
      setError(String(message));
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = () => {
    if (lastPayload) handleSearch(lastPayload);
  };

  const initials =
    profileName
      .trim()
      .split(/\s+/)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "JS";

  return (
    <div className="app-shell">
      <header className="navbar">
        <div className="navbar-inner">
          <div className="navbar-left">
            <span className="brand-logo" aria-hidden="true">
              <Briefcase size={17} strokeWidth={2.2} />
            </span>
            <span className="brand-name">Job Scraper Pro</span>
            <span className="version-pill">v2.4</span>
          </div>

          <nav className="navbar-center" role="tablist" aria-label="Main navigation">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "search"}
              className={`nav-tab ${activeTab === "search" ? "active" : ""}`}
              onClick={() => setActiveTab("search")}
            >
              <Search size={14} />
              Search
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "history"}
              className={`nav-tab ${activeTab === "history" ? "active" : ""}`}
              onClick={() => setActiveTab("history")}
            >
              <History size={14} />
              History
              <span className="nav-count">{savedCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "edit-resume"}
              className={`nav-tab ${activeTab === "edit-resume" ? "active" : ""}`}
              onClick={() => setActiveTab("edit-resume")}
            >
              <FilePenLine size={14} />
              Edit Resume
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "profile"}
              className={`nav-tab ${activeTab === "profile" ? "active" : ""}`}
              onClick={() => setActiveTab("profile")}
            >
              <User size={14} />
              Profile
            </button>
          </nav>

          <div className="navbar-right">
            <button
              type="button"
              className={`pure-pill ${activeTab === "pure-scraper" ? "active" : ""}`}
              onClick={() => setActiveTab("pure-scraper")}
              aria-pressed={activeTab === "pure-scraper"}
              title="Open the keyword-based scraper"
            >
              <Zap size={13} />
              Pure Scraper
            </button>

            <button
              type="button"
              className="pure-pill"
              onClick={() => setTerminalOpen(true)}
              aria-pressed={terminalOpen}
              title="Open backend container terminal"
            >
              <TerminalSquare size={13} />
              Terminal
            </button>

            <span className="nav-divider" aria-hidden="true" />

            <button
              type="button"
              className="nav-user"
              onClick={() => setTerminalOpen(true)}
              title="Open backend container terminal"
              style={{ background: "transparent", border: "none", cursor: "pointer" }}
            >
              <span className="avatar" aria-hidden="true">
                {initials}
              </span>
              <span className="nav-username">{profileName || "Your profile"}</span>
            </button>
          </div>
        </div>
      </header>

      {activeTab === "search" ? (
        <div className="workspace">
          <ScraperCriteria onSearch={handleSearch} loading={loading} />
          <SearchResults
            jobs={jobs}
            loading={loading}
            error={error}
            onClear={() => {
              setJobs([]);
              setError(null);
            }}
            onRetry={handleRetry}
            onSaved={refreshSavedCount}
            sessionContext={sessionContext}
          />
        </div>
      ) : activeTab === "history" ? (
        <HistoryTab onCountChange={refreshSavedCount} />
      ) : activeTab === "edit-resume" ? (
        <EditResumeTab onSaved={refreshProfileName} />
      ) : activeTab === "profile" ? (
        <ProfileTab onSaved={refreshProfileName} />
      ) : (
        <div className="workspace single">
          <PureScraperTab onSaved={refreshSavedCount} />
        </div>
      )}

      <TerminalPanel open={terminalOpen} onClose={() => setTerminalOpen(false)} />
    </div>
  );
}
