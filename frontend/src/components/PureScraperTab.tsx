import { useState, useEffect, useCallback, useRef } from "react";
import { pureScraperApi, PureJob, PureScrapeResponse, PlatformInfo } from "../services/pureScraperApi";
import { fetchProfile, saveJobs } from "../services/api";
import { exportJobsToFormat } from "../utils/export";

const STATUS_MESSAGES: Record<string, string> = {
  remoteok: "Fetching RemoteOK...",
  remotive: "Fetching Remotive...",
  arbeitnow: "Fetching Arbeitnow...",
  jobicy: "Fetching Jobicy...",
  weworkremotely: "Parsing RSS feeds...",
  himalayas: "Fetching Himalayas...",
  eurojobs: "Scraping Eurojobs...",
  stepstone: "Scraping Stepstone...",
  jobstreet: "Scraping Jobstreet...",
  wellfound: "Scraping Wellfound...",
  themuse: "Fetching The Muse...",
};

export default function PureScraperTab({ onSaved }: { onSaved?: () => void }) {
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keywordInput, setKeywordInput] = useState("");
  const [location, setLocation] = useState("");
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [datePosted, setDatePosted] = useState("Any");
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([]);
  const [platforms, setPlatforms] = useState<PlatformInfo[]>([]);
  const [maxResults, setMaxResults] = useState(50);
  const [isLoading, setIsLoading] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [results, setResults] = useState<PureJob[]>([]);
  const [meta, setMeta] = useState<PureScrapeResponse | null>(null);
  const [sortBy, setSortBy] = useState<'date' | 'platform' | 'type'>('date');
  const [filterText, setFilterText] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [keywordError, setKeywordError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [autoFillState, setAutoFillState] = useState<"idle" | "loading" | "success" | "empty" | "error">("idle");
  const [descriptionModal, setDescriptionModal] = useState<{ title: string; company?: string; description: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    pureScraperApi.getPlatforms().then((res) => {
      const list = res.data.platforms;
      setPlatforms(list);
      setSelectedPlatforms(list.map((p) => p.name));
    }).catch(() => {
      const fallback: PlatformInfo[] = [
        { name: "remoteok", method: "api", label: "RemoteOK" },
        { name: "remotive", method: "api", label: "Remotive" },
        { name: "arbeitnow", method: "api", label: "Arbeitnow" },
        { name: "jobicy", method: "api", label: "Jobicy" },
        { name: "weworkremotely", method: "rss", label: "We Work Remotely" },
        { name: "himalayas", method: "api", label: "Himalayas" },
        { name: "eurojobs", method: "html", label: "Eurojobs" },
        { name: "stepstone", method: "html", label: "Stepstone" },
        { name: "jobstreet", method: "html", label: "Jobstreet" },
        { name: "wellfound", method: "html", label: "Wellfound" },
        { name: "themuse", method: "api", label: "The Muse" },
      ];
      setPlatforms(fallback);
      setSelectedPlatforms(fallback.map((p) => p.name));
    });
  }, []);

  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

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

  const addKeyword = useCallback((value: string) => {
    const trimmed = value.trim();
    if (trimmed && !keywords.includes(trimmed)) {
      setKeywords((prev) => [...prev, trimmed]);
    }
  }, [keywords]);

  const removeKeyword = useCallback((kw: string) => {
    setKeywords((prev) => prev.filter((k) => k !== kw));
  }, []);

  const handleKeywordKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addKeyword(keywordInput);
      setKeywordInput("");
    }
    setKeywordError(false);
  };

  const togglePlatform = (name: string) => {
    setSelectedPlatforms((prev) =>
      prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]
    );
  };

  const selectAllPlatforms = () => {
    setSelectedPlatforms(platforms.map((p) => p.name));
  };

  const deselectAllPlatforms = () => {
    setSelectedPlatforms([]);
  };

  const handleAutoFill = async () => {
    setAutoFillState("loading");
    try {
      let data: any = null;
      try {
        const cached = window.localStorage.getItem("jobscraper_profile");
        if (cached) data = JSON.parse(cached);
      } catch {
        data = null;
      }

      if (!data || (!data.skills && !data.title && !data.location)) {
        data = await fetchProfile();
      }

      if (!data || (!data.skills && !data.title && !data.location)) {
        setAutoFillState("empty");
        return;
      }

      const nextKeywords: string[] = [];
      const add = (value: string) => {
        const v = value.trim();
        if (v && !nextKeywords.some((k) => k.toLowerCase() === v.toLowerCase())) nextKeywords.push(v);
      };

      if (data.title) add(String(data.title));
      if (data.skills) {
        String(data.skills)
          .split(/[,/\n]+/)
          .map((s: string) => s.trim())
          .filter(Boolean)
          .slice(0, 5)
          .forEach(add);
      }

      if (nextKeywords.length > 0) setKeywords(nextKeywords);
      if (data.location) setLocation(String(data.location));
      setKeywordError(false);
      setAutoFillState("success");
    } catch (err) {
      console.error(err);
      setAutoFillState("error");
    }
  };

  const startStatusPolling = () => {
    let idx = 0;
    const keys = Object.keys(STATUS_MESSAGES);
    setStatusText(STATUS_MESSAGES[keys[0]] || "Scraping...");
    pollRef.current = setInterval(() => {
      idx = (idx + 1) % keys.length;
      setStatusText(STATUS_MESSAGES[keys[idx]] || "Scraping...");
    }, 3000);
  };

  const stopStatusPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    setStatusText("");
  };

  const handleScrape = async () => {
    if (keywords.length === 0) {
      setKeywordError(true);
      return;
    }

    setIsLoading(true);
    setKeywordError(false);
    setResults([]);
    setMeta(null);
    setShowErrors(false);
    setSaveNotice(null);
    startStatusPolling();

    try {
      const res = await pureScraperApi.scrape({
        keywords,
        location: location || undefined,
        remote_only: remoteOnly,
        platforms: selectedPlatforms.length === platforms.length ? [] : selectedPlatforms,
        max_results: maxResults,
        date_posted: datePosted,
      });
      setResults(res.data.jobs);
      setMeta(res.data);
      if (res.data.errors.length > 0) {
        setShowErrors(true);
      }
    } catch (err: any) {
      alert(`Error: ${err.message}`);
    } finally {
      stopStatusPolling();
      setIsLoading(false);
    }
  };

  const filteredAndSorted = [...results]
    .filter((job) => {
      if (!filterText) return true;
      const q = filterText.toLowerCase();
      return (
        job.title.toLowerCase().includes(q) ||
        job.company.toLowerCase().includes(q) ||
        job.location.toLowerCase().includes(q) ||
        job.tags.some((t) => t.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => {
      if (sortBy === "date") {
        return (b.posted_date || "").localeCompare(a.posted_date || "");
      }
      if (sortBy === "platform") {
        return a.platform.localeCompare(b.platform);
      }
      return a.job_type.localeCompare(b.job_type);
    });

  const buildSessionName = () => {
    const kw = keywords.length > 0 ? keywords.join(", ") : "jobs";
    const loc = location.trim() || "Any location";
    // Matches HistoryTab's session-name parser: "{role} in {location} ({platform}) - {date}"
    return `Pure Scraper: ${kw} in ${loc} (Pure Scraper) - ${new Date().toLocaleString()}`;
  };

  const handleSaveAll = async () => {
    const toSave = filteredAndSorted;
    if (toSave.length === 0) return;

    setIsSaving(true);
    setSaveNotice(null);
    try {
      const mapped = toSave.map((j) => {
        const base = [
          j.title ? `Title: ${j.title}` : "",
          j.company ? `Company: ${j.company}` : "",
          j.location ? `Location: ${j.location}` : "",
          j.job_type ? `Job type: ${j.job_type}` : "",
          j.salary ? `Salary: ${j.salary}` : "",
          j.tags?.length ? `Skills/Tags: ${j.tags.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        const fullDesc = (j.description || "").trim();
        const description = fullDesc ? `${base}\n\n${fullDesc}` : base;

        const contactParts = [
          j.contact_email ? `Email: ${j.contact_email}` : "",
          j.contact_phone ? `Phone: ${j.contact_phone}` : "",
        ].filter(Boolean);

        return {
          title: j.title,
          company: j.company || "",
          location: j.location || "",
          salary: j.salary || "",
          description,
          application_link: j.url || "",
          source: j.platform || "pure-scraper",
          posted_time: j.posted_date || "",
          contact_info: contactParts.join("\n"),
          contact_email: j.contact_email || "",
          contact_phone: j.contact_phone || "",
          contact_website: "",
        };
      });

      const sessionName = buildSessionName();
      await saveJobs(mapped, sessionName, true);
      setSaveNotice({ type: "success", text: `Saved ${mapped.length} job${mapped.length === 1 ? "" : "s"} to History (${sessionName}).` });
      onSaved?.();
    } catch (err: any) {
      const message = err?.response?.data?.detail || err?.message || "Failed to save jobs.";
      setSaveNotice({ type: "error", text: String(message) });
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = (format: "csv" | "xlsx") => {
    const mapped = results.map((j) => ({
      title: j.title,
      company: j.company,
      location: j.location,
      source: j.platform,
      posted_time: j.posted_date,
      application_link: j.url,
      description: j.description || (j.tags?.length ? `Tags: ${j.tags.join(", ")}` : ""),
      match_score: undefined,
      missing_keywords: "",
      contact_email: j.contact_email || "",
      contact_phone: j.contact_phone || "",
      contact_website: "",
      contact_info: [j.contact_email ? `Email: ${j.contact_email}` : "", j.contact_phone ? `Phone: ${j.contact_phone}` : ""].filter(Boolean).join("\n"),
      created_at: "",
      salary: j.salary,
      job_type: j.job_type,
    }));
    exportJobsToFormat(mapped, "pure_scraper_results", format);
  };

  const sourceTypeColor = (type: string) => {
    switch (type) {
      case "api": return { bg: "rgba(6,78,59,0.5)", color: "#6ee7b7" };
      case "rss": return { bg: "rgba(250,250,250,0.07)", color: "#d4d4d8" };
      case "html": return { bg: "rgba(67,20,7,0.5)", color: "#fdba74" };
      default: return { bg: "rgba(250,250,250,0.07)", color: "#a1a1aa" };
    }
  };

  const jobTypeColor = (type: string) => {
    switch (type) {
      case "remote": return { bg: "rgba(6,78,59,0.5)", color: "#6ee7b7" };
      case "hybrid": return { bg: "rgba(67,20,7,0.5)", color: "#fdba74" };
      default: return { bg: "rgba(250,250,250,0.07)", color: "#d4d4d8" };
    }
  };

  return (
    <div>
      <div className="content-header">
        <h2 style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
          Pure Scraper
          <span style={{
            fontSize: "0.75rem", fontWeight: 500, color: "var(--foreground-muted)",
            background: "var(--surface)", padding: "0.25rem 0.5rem",
            borderRadius: "var(--radius-md)", border: "1px solid var(--border)",
          }}>
            no AI &bull; keyword-based
          </span>
        </h2>
      </div>

      <div className="profile-card" style={{ marginBottom: "1.5rem" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
          <div className="form-group">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", marginBottom: "0.35rem" }}>
              <label style={{ margin: 0 }}>Keywords</label>
              <button
                type="button"
                onClick={handleAutoFill}
                disabled={autoFillState === "loading"}
                className="btn-secondary"
                style={{ padding: "0.35rem 0.75rem", fontSize: "0.8rem" }}
                title="Fill keywords and location from your saved resume"
              >
                {autoFillState === "loading" ? "Reading..." : "Auto-fill from Resume"}
              </button>
            </div>
            <div style={{
              display: "flex", flexWrap: "wrap", gap: "0.5rem",
              padding: "0.5rem", border: "1px solid var(--border)",
              borderRadius: "var(--radius-md)", background: "var(--surface)",
              minHeight: "42px", alignItems: "center",
            }}>
              {keywords.map((kw) => (
                <span key={kw} className="skill-tag">
                  {kw}
                  <button
                    className="skill-tag-remove"
                    onClick={() => removeKeyword(kw)}
                    type="button"
                  >
                    &times;
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={keywordInput}
                onChange={(e) => { setKeywordInput(e.target.value); setKeywordError(false); }}
                onKeyDown={handleKeywordKeyDown}
                placeholder={keywords.length === 0 ? "Type keyword and press Enter..." : "Add more..."}
                style={{
                  flex: 1, minWidth: "120px", border: "none", background: "transparent",
                  color: "var(--foreground)", outline: "none", fontSize: "0.9rem",
                  fontFamily: "Inter, sans-serif",
                }}
              />
            </div>
            {autoFillState === "success" && (
              <span style={{ color: "var(--success, #6ee7b7)", fontSize: "0.82rem", marginTop: "0.4rem", display: "block" }}>
                Filled keywords and location from your resume.
              </span>
            )}
            {autoFillState === "empty" && (
              <span style={{ color: "var(--foreground-muted)", fontSize: "0.82rem", marginTop: "0.4rem", display: "block" }}>
                No resume found. Upload and save one in the Profile tab first.
              </span>
            )}
            {autoFillState === "error" && (
              <span style={{ color: "#f87171", fontSize: "0.82rem", marginTop: "0.4rem", display: "block" }}>
                Could not load your profile. Please try again.
              </span>
            )}
          </div>

          <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
            <div className="form-group" style={{ flex: "1 1 220px" }}>
              <label>Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Netherlands (optional)"
              />
            </div>
            <div className="form-group" style={{ flex: "0 1 180px" }}>
              <label>Date Posted</label>
              <select value={datePosted} onChange={(e) => setDatePosted(e.target.value)}>
                <option value="Any">Any time</option>
                <option value="Past 12 hours">Past 12 hours</option>
                <option value="Past 24 hours">Past 24 hours</option>
                <option value="Past week">Past week</option>
                <option value="Past month">Past month</option>
              </select>
            </div>
            <div className="form-group" style={{ display: "flex", alignItems: "flex-end", paddingBottom: "0.35rem" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", cursor: "pointer", marginBottom: 0, fontWeight: "normal" }}>
                <input
                  type="checkbox"
                  checked={remoteOnly}
                  onChange={(e) => setRemoteOnly(e.target.checked)}
                  style={{ width: "18px", height: "18px", accentColor: "var(--primary)" }}
                />
                Remote only
              </label>
            </div>
          </div>

          <div className="form-group">
            <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              Platforms
              <span style={{ fontSize: "0.8rem", fontWeight: "normal" }}>
                <button
                  type="button"
                  onClick={selectAllPlatforms}
                  style={{ background: "none", border: "none", color: "var(--primary)", cursor: "pointer", fontSize: "0.8rem", padding: 0, marginRight: "0.75rem" }}
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={deselectAllPlatforms}
                  style={{ background: "none", border: "none", color: "var(--foreground-muted)", cursor: "pointer", fontSize: "0.8rem", padding: 0 }}
                >
                  Deselect
                </button>
              </span>
            </label>
            <div style={{
              display: "flex", flexWrap: "wrap", gap: "0.5rem",
              padding: "0.75rem", border: "1px solid var(--border)",
              borderRadius: "var(--radius-md)", background: "var(--surface)",
            }}>
              {platforms.map((p) => {
                const methodColor = sourceTypeColor(p.method);
                return (
                  <label
                    key={p.name}
                    style={{
                      display: "flex", alignItems: "center", gap: "0.35rem",
                      padding: "0.3rem 0.6rem", borderRadius: "var(--radius-md)",
                      background: selectedPlatforms.includes(p.name)
                        ? "var(--primary-light)" : "transparent",
                      border: `1px solid ${selectedPlatforms.includes(p.name) ? "var(--primary)" : "var(--border)"}`,
                      cursor: "pointer", fontSize: "0.85rem", transition: "all 0.2s ease",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedPlatforms.includes(p.name)}
                      onChange={() => togglePlatform(p.name)}
                      style={{ accentColor: "var(--primary)" }}
                    />
                    {p.label}
                    <span style={{
                      fontSize: "0.65rem", padding: "0.1rem 0.35rem",
                      borderRadius: "4px", background: methodColor.bg,
                      color: methodColor.color, fontWeight: 600,
                      textTransform: "uppercase",
                    }}>
                      {p.method}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="form-group">
            <label>Max results</label>
            <input
              type="number"
              value={maxResults}
              onChange={(e) => setMaxResults(Math.max(1, parseInt(e.target.value) || 50))}
              min={1}
              max={500}
              style={{ width: "120px" }}
            />
          </div>

          <button
            type="button"
            className="btn-primary"
            onClick={handleScrape}
            disabled={isLoading}
            style={{ alignSelf: "flex-start", minWidth: "200px" }}
          >
            {isLoading ? (
              <>
                <span className="spinner" style={{ marginRight: "0.5rem" }}></span>
                {statusText || "Scraping..."}
              </>
            ) : (
              "Scrape Jobs"
            )}
          </button>
          {keywordError && (
            <span style={{ color: "#f87171", fontSize: "0.85rem" }}>Add at least one keyword first.</span>
          )}

          {meta && meta.errors.length > 0 && (
            <div style={{
              background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.2)",
              borderRadius: "var(--radius-md)", padding: "0.75rem 1rem",
            }}>
              <button
                type="button"
                onClick={() => setShowErrors(!showErrors)}
                style={{
                  background: "none", border: "none", color: "#f87171",
                  cursor: "pointer", fontWeight: 600, fontSize: "0.875rem",
                  padding: 0, display: "flex", alignItems: "center", gap: "0.5rem",
                  width: "100%", textAlign: "left",
                }}
              >
                {showErrors ? "▾" : "▸"} {meta.errors.length} platform(s) reported errors
              </button>
              {showErrors && (
                <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.5rem", fontSize: "0.8rem", color: "#fca5a5" }}>
                  {meta.errors.map((err, i) => <li key={i}>{err}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {meta && results.length > 0 && (
        <div style={{ marginBottom: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
          <span style={{ fontSize: "0.9rem", color: "var(--foreground-muted)" }}>
            <strong style={{ color: "var(--foreground)" }}>{meta.total}</strong> jobs found
            &nbsp;|&nbsp; {meta.duration_seconds}s
            &nbsp;|&nbsp; {meta.platforms_scraped.length} platform(s)
          </span>
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-primary"
              style={{ padding: "0.5rem 1rem", fontSize: "0.85rem" }}
              onClick={handleSaveAll}
              disabled={isSaving || filteredAndSorted.length === 0}
              title="Save the currently listed jobs to History"
            >
              {isSaving ? "Saving..." : `Save ${filteredAndSorted.length === results.length ? "All" : filteredAndSorted.length} to History`}
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "0.5rem 1rem", fontSize: "0.85rem" }}
              onClick={() => handleExport("csv")}
            >
              Export CSV
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ padding: "0.5rem 1rem", fontSize: "0.85rem" }}
              onClick={() => handleExport("xlsx")}
            >
              Export Excel
            </button>
          </div>
        </div>
      )}

      {saveNotice && (
        <div style={{
          marginBottom: "1rem",
          padding: "0.75rem 1rem",
          borderRadius: "var(--radius-md)",
          border: `1px solid ${saveNotice.type === "success" ? "rgba(16,185,129,0.35)" : "rgba(239,68,68,0.35)"}`,
          background: saveNotice.type === "success" ? "rgba(16,185,129,0.1)" : "rgba(239,68,68,0.1)",
          color: saveNotice.type === "success" ? "#6ee7b7" : "#fca5a5",
          fontSize: "0.875rem",
        }}>
          {saveNotice.text}
        </div>
      )}

      {meta && results.length > 0 && (
        <div className="filters-bar" style={{ marginBottom: "1rem" }}>
          <input
            type="text"
            placeholder="Search by title, company, location, tags..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            style={{ flex: "1 1 250px" }}
          />
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)}>
            <option value="date">Sort by Date</option>
            <option value="platform">Sort by Platform</option>
            <option value="type">Sort by Job Type</option>
          </select>
        </div>
      )}

      {isLoading && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="profile-card"
              style={{
                padding: "1.25rem", display: "flex", flexDirection: "column", gap: "0.75rem",
              }}
            >
              <div className="skeleton skeleton-title"></div>
              <div className="skeleton skeleton-text w-3-4"></div>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <div className="skeleton skeleton-badge"></div>
                <div className="skeleton skeleton-badge"></div>
                <div className="skeleton skeleton-badge"></div>
              </div>
              <div className="skeleton skeleton-text w-full"></div>
            </div>
          ))}
        </div>
      )}

      {!isLoading && results.length === 0 && meta === null && (
        <div className="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginBottom: "1rem", color: "var(--foreground-muted)" }}>
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <h3>No jobs found</h3>
          <p>Try broader keywords or enable more platforms.</p>
        </div>
      )}

      {!isLoading && meta && results.length === 0 && (
        <div className="empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginBottom: "1rem", color: "var(--foreground-muted)" }}>
            <line x1="4" y1="21" x2="4" y2="14"></line>
            <line x1="4" y1="10" x2="4" y2="3"></line>
            <line x1="12" y1="21" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12" y2="3"></line>
            <line x1="20" y1="21" x2="20" y2="16"></line>
            <line x1="20" y1="12" x2="20" y2="3"></line>
            <line x1="1" y1="14" x2="7" y2="14"></line>
            <line x1="9" y1="8" x2="15" y2="8"></line>
            <line x1="17" y1="16" x2="23" y2="16"></line>
          </svg>
          <h3>No jobs match your filters</h3>
          <p>Try clearing your search or filter selections.</p>
        </div>
      )}

      {!isLoading && results.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          {filteredAndSorted.map((job, idx) => {
            const sColor = sourceTypeColor(job.source_type);
            const tColor = jobTypeColor(job.job_type);
            return (
              <div
                key={`${job.platform}-${idx}`}
                className="session-card"
                style={{ marginBottom: 0 }}
              >
                <div className="session-header" style={{ cursor: "default" }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "1.05rem", color: "var(--primary)", fontFamily: "Outfit, sans-serif" }}>
                        {job.title}
                      </strong>
                      <span style={{ color: "var(--foreground-muted)", fontSize: "0.85rem", fontWeight: 500 }}>
                        {job.company}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.5rem", flexWrap: "wrap" }}>
                      <span style={{ display: "flex", alignItems: "center", gap: "0.25rem", fontSize: "0.85rem", color: "var(--foreground-muted)" }}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                        {job.location || "N/A"}
                      </span>
                      {job.salary && (
                        <span style={{ fontSize: "0.85rem", color: "var(--success)" }}>
                          {job.salary}
                        </span>
                      )}
                      <span className="badge" style={{ background: tColor.bg, color: tColor.color }}>
                        {job.job_type}
                      </span>
                      <span className="badge" style={{ background: sColor.bg, color: sColor.color }}>
                        {job.platform}
                      </span>
                      <span className="badge" style={{
                        background: sColor.bg, color: sColor.color,
                        textTransform: "uppercase", fontSize: "0.65rem",
                      }}>
                        {job.source_type}
                      </span>
                      {job.posted_date && (
                        <span className="badge badge-warning" style={{ fontSize: "0.75rem" }}>
                          Posted: {job.posted_date}
                        </span>
                      )}
                    </div>
                    {job.tags.length > 0 && (
                      <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", marginTop: "0.5rem" }}>
                        {job.tags.slice(0, 8).map((tag) => (
                          <span key={tag} className="skill-tag" style={{ fontSize: "0.75rem" }}>
                            {tag}
                          </span>
                        ))}
                        {job.tags.length > 8 && (
                          <span style={{ fontSize: "0.75rem", color: "var(--foreground-muted)" }}>
                            +{job.tags.length - 8} more
                          </span>
                        )}
                      </div>
                    )}
                    {(job.contact_email || job.contact_phone) && (
                      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", marginTop: "0.5rem", fontSize: "0.8rem", color: "var(--foreground-muted)" }}>
                        {job.contact_email && (
                          <span title={job.contact_email}>
                            <strong style={{ color: "var(--foreground)" }}>Email:</strong> {job.contact_email}
                          </span>
                        )}
                        {job.contact_phone && (
                          <span title={job.contact_phone}>
                            <strong style={{ color: "var(--foreground)" }}>Phone:</strong> {job.contact_phone}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "flex-start" }}>
                    {job.description && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ whiteSpace: "nowrap", padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                        onClick={() => {
                          setCopied(false);
                          setDescriptionModal({
                            title: job.title || "Job Description",
                            company: job.company || "",
                            description: job.description || "",
                          });
                        }}
                      >
                        View description
                      </button>
                    )}
                    {job.url && (
                      <a
                        href={job.url}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-secondary"
                        style={{ whiteSpace: "nowrap", padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                      >
                        Apply
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {filteredAndSorted.length === 0 && (
            <div className="empty-state" style={{ padding: "2rem" }}>
              <p>No jobs match your search filters.</p>
            </div>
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
