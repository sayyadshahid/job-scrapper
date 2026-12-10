"use client";

import { useState, useEffect, useRef } from "react";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  Code2,
  FileText,
  RotateCw,
  Save,
  Sparkles,
  Upload,
} from "lucide-react";
import { fetchProfile, saveProfile as saveProfileApi, parseResumeFile } from "../services/api";
import { DEFAULT_LATEX_TEMPLATE } from "../lib/defaultResume";

interface ProfileData {
  resume_text: string;
  full_name: string;
  title: string;
  location: string;
  email: string;
  phone: string;
  linkedin: string;
  github: string;
  portfolio: string;
  skills: string;
  bio: string;
  latex_template: string;
}

const emptyProfile: ProfileData = {
  resume_text: "",
  full_name: "",
  title: "",
  location: "",
  email: "",
  phone: "",
  linkedin: "",
  github: "",
  portfolio: "",
  skills: "",
  bio: "",
  latex_template: "",
};

const SKILL_PREVIEW_COUNT = 19;

export default function ProfileTab({ onSaved }: { onSaved?: () => void }) {
  const [profile, setProfile] = useState<ProfileData>(emptyProfile);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved" | "error">("idle");
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [storedProfile, setStoredProfile] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [skillsExpanded, setSkillsExpanded] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const texInputRef = useRef<HTMLInputElement>(null);
  const lastFileRef = useRef<File | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetchProfile()
      .then((data) => {
        const hasData = data.resume_text || data.full_name;
        const latex = data.latex_template || DEFAULT_LATEX_TEMPLATE;
        setProfile({ ...emptyProfile, ...data, latex_template: latex });
        setStoredProfile(Boolean(hasData));
        if (hasData && data.resume_text) {
          setFileName("Saved resume");
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  // Keep a local copy of the parsed profile so the Search sidebar can auto-fill
  // immediately after an upload, even before the user saves to the server.
  useEffect(() => {
    if (loading) return;
    try {
      if (profile.resume_text) {
        window.localStorage.setItem("jobscraper_profile", JSON.stringify(profile));
      } else {
        window.localStorage.removeItem("jobscraper_profile");
      }
    } catch {
      // Ignore storage errors (private mode, quota, etc.)
    }
  }, [profile, loading]);

  const processFile = async (file: File) => {
    lastFileRef.current = file;
    setFileName(file.name);
    setParsing(true);
    setParseError(null);
    setSkillsExpanded(false);
    try {
      const parsed = await parseResumeFile(file);
      setProfile((prev) => ({
        ...prev,
        resume_text: parsed.resume_text || "",
        full_name: parsed.full_name || "",
        title: parsed.title || "",
        location: parsed.location || "",
        email: parsed.email || "",
        phone: parsed.phone || "",
        linkedin: parsed.linkedin || "",
        github: parsed.github || "",
        portfolio: parsed.portfolio || "",
        skills: parsed.skills || "",
        bio: parsed.bio || "",
      }));
    } catch (err: any) {
      console.error(err);
      const message =
        err?.response?.data?.detail ||
        (err instanceof Error
          ? err.message
          : "Failed to parse resume. Check the backend/API key and try again.");
      setParseError(message);
    } finally {
      setParsing(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void processFile(file);
  };

  const retryParse = () => {
    if (lastFileRef.current) void processFile(lastFileRef.current);
  };

  const handleLatexUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setProfile((prev) => ({ ...prev, latex_template: text }));
    } catch (err) {
      console.error(err);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveStatus("idle");
    try {
      await saveProfileApi(profile);
      setSaveStatus("saved");
      setLastSyncedAt(new Date());
      onSaved?.();
      setTimeout(() => setSaveStatus("idle"), 3500);
    } catch {
      setSaveStatus("error");
    } finally {
      setSaving(false);
    }
  };

  const skillsArray = profile.skills
    ? profile.skills.split(",").map((s) => s.trim()).filter(Boolean)
    : [];

  const updateSkills = (skills: string[]) => {
    setProfile((prev) => ({ ...prev, skills: skills.join(", ") }));
  };

  const removeSkill = (index: number) => {
    updateSkills(skillsArray.filter((_, i) => i !== index));
  };

  const clearSkills = () => {
    if (skillsArray.length === 0) return;
    if (window.confirm("Remove all skills and keywords from your profile?")) {
      updateSkills([]);
    }
  };

  const contactRows: Array<[string, string]> = (
    [
      ["Email", profile.email],
      ["Phone", profile.phone],
      ["LinkedIn", profile.linkedin],
      ["GitHub", profile.github],
      ["Portfolio", profile.portfolio],
    ] as Array<[string, string]>
  ).filter(([, value]) => Boolean(value));

  const hasExtracted = Boolean(
    profile.full_name ||
      profile.title ||
      profile.location ||
      profile.email ||
      profile.phone ||
      profile.linkedin ||
      profile.github ||
      profile.portfolio ||
      profile.skills ||
      profile.bio
  );

  const saveDisabled = saving || parsing || !profile.resume_text;

  const syncLabel = lastSyncedAt
    ? `Last synced ${lastSyncedAt.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })}`
    : storedProfile
      ? "Last synced earlier"
      : "Not synced yet";

  if (loading) {
    return (
      <div className="profile-page">
        <div className="page-header">
          <div className="page-header-text">
            <div className="skeleton" style={{ width: 340, height: 26 }} />
            <div
              className="skeleton skeleton-text w-3-4"
              style={{ maxWidth: 520, marginTop: 12 }}
            />
          </div>
          <div className="skeleton skeleton-button" style={{ width: 240, height: 34 }} />
        </div>
        <div className="profile-container">
          <div className="profile-column">
            <div className="profile-card">
              <div className="skeleton skeleton-title" style={{ width: "45%" }} />
              <div className="skeleton" style={{ height: 132, borderRadius: 8 }} />
              <div className="skeleton skeleton-text w-1-2" style={{ margin: 0 }} />
            </div>
            <div className="profile-card">
              <div className="skeleton skeleton-title" style={{ width: "55%" }} />
              <div className="skeleton" style={{ height: 320, borderRadius: 8 }} />
            </div>
          </div>
          <div className="profile-column">
            <div className="profile-card">
              <div className="skeleton skeleton-title" style={{ width: "60%" }} />
              <div className="skeleton" style={{ height: 8, borderRadius: 999 }} />
              <div className="skeleton skeleton-text w-full" />
              <div className="skeleton skeleton-text w-3-4" />
            </div>
            <div className="profile-card">
              <div className="skeleton skeleton-title" style={{ width: "50%" }} />
              <div className="skeleton skeleton-text w-3-4" />
              <div className="skeleton skeleton-text w-1-2" />
              <div className="skeleton skeleton-text w-full" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="profile-page">
      <header className="page-header">
        <div className="page-header-text">
          <div className="page-title-row">
            <h2 className="results-title">Profile &amp; Resume Intelligence</h2>
          </div>
          <p className="results-sub profile-header-sub">
            Upload your resume and our AI engine auto-extracts your profile
            details to calculate compatibility scores and draft personalized
            applications.
          </p>
        </div>

        <div className="page-header-actions">
          <button
            type="button"
            className="btn-primary btn-icon"
            onClick={handleSave}
            disabled={saveDisabled}
            title="Save your profile and refresh the matching engine"
          >
            {saving ? <span className="spinner" /> : <Save size={14} />}
            {saving ? "Saving..." : "Save Profile & Update Engine"}
          </button>
        </div>
      </header>

      {saveStatus === "saved" && (
        <div className="success-banner" role="status">
          <CheckCircle2 size={14} />
          <span>Profile saved — the matching engine is up to date.</span>
        </div>
      )}

      {saveStatus === "error" && (
        <div className="inline-error" role="alert">
          <AlertTriangle size={15} />
          <div className="inline-error-body">
            <strong>Could not save your profile</strong>
            <span>Check the backend connection and try again.</span>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={handleSave}
            disabled={saving}
          >
            <RotateCw size={12} />
            Retry
          </button>
        </div>
      )}

      <div className="profile-container">
        {/* Left column: resume upload, LaTeX template, resume text */}
        <div className="profile-column">
          <div className="profile-card">
            <div className="profile-card-header">
              <div>
                <h3 className="profile-card-title">
                  <FileText size={16} className="profile-title-icon" />
                  Resume Upload
                </h3>
                <p className="profile-card-subtitle">
                  Upload your resume file — AI parses it automatically.
                </p>
              </div>
            </div>

            <div
              className={`upload-zone ${dragging ? "dragging" : ""}`}
              role="button"
              tabIndex={0}
              aria-busy={parsing}
              aria-label="Upload resume"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void processFile(file);
              }}
            >
              <span className="upload-icon-circle">
                {parsing ? (
                  <span className="spinner on-dark" />
                ) : (
                  <Upload size={20} />
                )}
              </span>
              <p className="upload-zone-title">
                {parsing
                  ? "Parsing resume with AI..."
                  : fileName
                    ? fileName
                    : "Drop your resume here or click to browse"}
              </p>
              <p className="upload-zone-hint">
                {parsing
                  ? "Extracting name, skills, contact, and more"
                  : "Supports PDF, DOCX, TXT and RTF files"}
              </p>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileUpload}
                accept=".pdf,.docx,.txt,.rtf"
                style={{ display: "none" }}
              />
            </div>

            {parseError && !parsing && (
              <div className="inline-error" role="alert">
                <AlertTriangle size={15} />
                <div className="inline-error-body">
                  <strong>Could not extract keywords</strong>
                  <span>{parseError}</span>
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={retryParse}
                  disabled={!lastFileRef.current}
                >
                  <RotateCw size={12} />
                  Retry
                </button>
              </div>
            )}

            <div className="profile-card-footer">
              <span className="sync-note">{syncLabel}</span>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={handleSave}
                disabled={saveDisabled}
              >
                {saving ? <span className="spinner on-dark" /> : <Save size={13} />}
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>

          <div className="profile-card">
            <div className="profile-card-header">
              <div>
                <h3 className="profile-card-title">
                  <Code2 size={16} className="profile-title-icon" />
                  LaTeX Resume Template
                </h3>
                <p className="profile-card-subtitle">
                  Used by &quot;Tailor Resume&quot; on saved jobs.
                </p>
              </div>
              <span className="matched-pill">
                {profile.latex_template.length} chars
              </span>
            </div>

            <div className="latex-actions">
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => texInputRef.current?.click()}
              >
                Upload .tex
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() =>
                  setProfile((prev) => ({
                    ...prev,
                    latex_template: DEFAULT_LATEX_TEMPLATE,
                  }))
                }
              >
                Load Default Template
              </button>
              <input
                type="file"
                ref={texInputRef}
                onChange={handleLatexUpload}
                accept=".tex,.txt"
                style={{ display: "none" }}
              />
            </div>

            <textarea
              className="latex-editor"
              value={profile.latex_template}
              onChange={(e) =>
                setProfile((prev) => ({
                  ...prev,
                  latex_template: e.target.value,
                }))
              }
              placeholder="Paste your LaTeX resume code here..."
              spellCheck={false}
            />

            <p className="field-note">
              Save your profile before tailoring so the engine uses the latest
              template.
            </p>
          </div>

          {profile.resume_text && (
            <details className="profile-card resume-view">
              <summary>
                <span className="resume-view-title">
                  <FileText size={15} className="profile-title-icon" />
                  View Resume Text ({profile.resume_text.length} chars)
                </span>
                <ChevronDown size={16} className="resume-view-chevron" />
              </summary>
              <pre className="resume-view-pre">{profile.resume_text}</pre>
            </details>
          )}
        </div>

        {/* Right column: strength meter and extracted profile */}
        <div className="profile-column">
          <ResumeStrengthCard resumeText={profile.resume_text} />

          <div className="profile-card">
            <div className="profile-card-header">
              <h3 className="profile-card-title">
                <Sparkles size={16} className="profile-title-icon" />
                Extracted Profile
              </h3>
            </div>

            {parsing ? (
              <div>
                <div
                  className="skeleton skeleton-title"
                  style={{ width: "55%" }}
                />
                <div className="skeleton skeleton-text w-3-4" />
                <div
                  className="skeleton skeleton-text w-1-2"
                  style={{ marginBottom: 18 }}
                />
                <div className="skeleton skeleton-text w-full" />
                <div className="skeleton skeleton-text w-3-4" />
                <div
                  className="skeleton skeleton-text w-1-2"
                  style={{ marginBottom: 18 }}
                />
                <div className="skeleton skeleton-badge" />
                <div className="skeleton skeleton-badge" />
                <div className="skeleton skeleton-badge" />
              </div>
            ) : hasExtracted ? (
              <>
                {(profile.full_name ||
                  profile.title ||
                  profile.location) && (
                  <div className="profile-identity">
                    {profile.full_name && (
                      <div className="profile-identity-name">
                        {profile.full_name}
                      </div>
                    )}
                    {profile.title && (
                      <div className="profile-identity-title">
                        {profile.title}
                      </div>
                    )}
                    {profile.location && (
                      <div className="profile-identity-location">
                        {profile.location}
                      </div>
                    )}
                  </div>
                )}

                {contactRows.length > 0 && (
                  <div className="extracted-block">
                    <p className="extracted-label">Contact</p>
                    <div className="extracted-box">
                      {contactRows.map(([label, value]) => (
                        <div className="contact-row" key={label}>
                          <span className="contact-label">{label}</span>
                          <span className="contact-value">{value}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {profile.bio && (
                  <div className="extracted-block">
                    <p className="extracted-label">Summary</p>
                    <div className="summary-box">{profile.bio}</div>
                  </div>
                )}

                {skillsArray.length > 0 && (
                  <div className="extracted-block">
                    <div className="skills-head">
                      <p className="extracted-label">
                        Skills &amp; Keywords ({skillsArray.length})
                      </p>
                      <button
                        type="button"
                        className="clear-link"
                        onClick={clearSkills}
                      >
                        Clear all
                      </button>
                    </div>
                    <div className="skills-list">
                      {skillsArray.map((skill, index) => {
                        if (!skillsExpanded && index >= SKILL_PREVIEW_COUNT) {
                          return null;
                        }
                        return (
                          <span
                            key={`${skill}-${index}`}
                            className="skill-tag"
                          >
                            {skill}
                            <button
                              type="button"
                              className="skill-tag-remove"
                              onClick={() => removeSkill(index)}
                              aria-label={`Remove ${skill}`}
                              title={`Remove ${skill}`}
                            >
                              ×
                            </button>
                          </span>
                        );
                      })}
                      {!skillsExpanded &&
                        skillsArray.length > SKILL_PREVIEW_COUNT && (
                          <button
                            type="button"
                            className="skill-tag skill-tag-more"
                            onClick={() => setSkillsExpanded(true)}
                          >
                            +{skillsArray.length - SKILL_PREVIEW_COUNT} more
                          </button>
                        )}
                      {skillsExpanded &&
                        skillsArray.length > SKILL_PREVIEW_COUNT && (
                          <button
                            type="button"
                            className="skill-tag skill-tag-more"
                            onClick={() => setSkillsExpanded(false)}
                          >
                            Show less
                          </button>
                        )}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="profile-empty">
                <FileText size={28} />
                <p>Upload your resume to see extracted profile details.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ResumeStrengthCard({ resumeText }: { resumeText: string }) {
  const calculateStrength = (text: string) => {
    if (!text.trim()) return 0;
    let score = 0;
    score += Math.min(30, Math.floor(text.trim().length / 60));
    const keywords = [/skills/i, /experience/i, /education/i, /project/i, /work/i];
    keywords.forEach((regex) => {
      if (regex.test(text)) score += 10;
    });
    const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text);
    const hasPhone = /(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/.test(text);
    if (hasEmail) score += 10;
    if (hasPhone) score += 10;
    return Math.min(100, score);
  };

  const hasResume = Boolean(resumeText.trim());
  const strength = calculateStrength(resumeText);
  const charCount = resumeText.length;
  const hasEmail = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(resumeText);
  const hasPhone = /(\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/.test(resumeText);

  const checks = [
    { label: "Resume length over 500 characters", passed: charCount > 500 },
    { label: "Contact information present", passed: hasEmail || hasPhone },
    { label: "Skills section found", passed: /skills/i.test(resumeText) },
    {
      label: "Experience section found",
      passed: /experience|work/i.test(resumeText),
    },
    { label: "Education section found", passed: /education/i.test(resumeText) },
  ];
  const passedCount = checks.filter((check) => check.passed).length;

  return (
    <div className="profile-card">
      <div className="profile-card-header">
        <h3 className="profile-card-title">
          <BarChart3 size={16} className="profile-title-icon" />
          Resume Strength Meter
        </h3>
        {hasResume && <span className="match-pill">{strength}%</span>}
      </div>

      {hasResume ? (
        <>
          <div>
            <div className="strength-label-row">
              <span>Completeness Score</span>
              <span className="strength-checks">
                {passedCount} / {checks.length} Checks
              </span>
            </div>
            <div className="strength-bar-bg">
              <div
                className="strength-bar-fill"
                style={{
                  width: `${strength}%`,
                  backgroundColor: "var(--success)",
                }}
              />
            </div>
          </div>

          <div>
            <div className="strength-divider" />
            <div>
              {checks.map((check) => (
                <ChecklistItem
                  key={check.label}
                  checked={check.passed}
                  label={check.label}
                />
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="profile-empty">
          <BarChart3 size={28} />
          <p>Upload your resume to see your completeness score and checklist.</p>
        </div>
      )}
    </div>
  );
}

function ChecklistItem({ checked, label }: { checked: boolean; label: string }) {
  return (
    <div className="checklist-item">
      {checked ? (
        <span className="checklist-icon checked">
          <Check size={11} strokeWidth={3} />
        </span>
      ) : (
        <span className="checklist-icon unchecked">
          <Circle size={15} />
        </span>
      )}
      <span
        style={{ color: checked ? "var(--foreground)" : "var(--foreground-muted)" }}
      >
        {label}
      </span>
    </div>
  );
}
