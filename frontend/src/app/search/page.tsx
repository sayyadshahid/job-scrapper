"use client";

import { useState } from "react";
import { useAppContext } from "../../components/AppShell";
import ScraperCriteria from "../../components/ScraperCriteria";
import SearchResults from "../../components/SearchResults";
import { scrapeJobs } from "../../services/api";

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

export default function SearchPage() {
  const { refreshSavedCount } = useAppContext();
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastPayload, setLastPayload] = useState<any | null>(null);
  const [sessionContext, setSessionContext] = useState<SessionContext>(emptySession);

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
    if (lastPayload) void handleSearch(lastPayload);
  };

  return (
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
  );
}
