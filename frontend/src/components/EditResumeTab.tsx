"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Redo2,
  Save,
  Sparkles,
  Undo2,
  Upload,
  WandSparkles,
} from "lucide-react";
import {
  compileLatex,
  extractTextFile,
  fetchProfile,
  previewLatex,
  saveProfile as saveProfileApi,
  tailorResumeToJd,
} from "../services/api";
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

type PreviewState = "idle" | "compiling" | "ready" | "error";

const PREVIEW_DELAY_MS = 900;

export default function EditResumeTab({ onSaved }: { onSaved?: () => void }) {
  const [profile, setProfile] = useState<ProfileData>(emptyProfile);
  const [latex, setLatex] = useState("");
  const [loading, setLoading] = useState(true);

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const [previewState, setPreviewState] = useState<PreviewState>("idle");
  const [previewError, setPreviewError] = useState("");
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const [downloading, setDownloading] = useState(false);
  const [mode, setMode] = useState<"edit" | "tailor">("edit");

  const [jdText, setJdText] = useState("");
  const [jdTitle, setJdTitle] = useState("");
  const [jdCompany, setJdCompany] = useState("");
  const [jdFile, setJdFile] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [tailorError, setTailorError] = useState<string | null>(null);
  const [ats, setAts] = useState<{ score: number | null; missing: string } | null>(null);
  const [jdDragging, setJdDragging] = useState(false);

  const jdInputRef = useRef<HTMLInputElement>(null);
  const compileSeq = useRef(0);
  const latexHistoryRef = useRef<string[]>([]);
  const latexHistoryIndexRef = useRef(-1);
  const latexHistoryLastPushRef = useRef(0);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const syncLatexHistoryState = useCallback(() => {
    setCanUndo(latexHistoryIndexRef.current > 0);
    setCanRedo(latexHistoryIndexRef.current < latexHistoryRef.current.length - 1);
  }, []);

  const pushLatexHistory = useCallback((value: string, force = false) => {
    const history = latexHistoryRef.current;
    const index = latexHistoryIndexRef.current;
    const current = index >= 0 ? history[index] : undefined;
    if (current === value) {
      syncLatexHistoryState();
      return;
    }

    const now = Date.now();
    // Coalesce rapid typing into a single undo step unless forced (programmatic changes).
    const atTip = index === history.length - 1;
    if (!force && atTip && index >= 0 && now - latexHistoryLastPushRef.current < 700) {
      history[index] = value;
      latexHistoryRef.current = history.slice(0, index + 1);
      syncLatexHistoryState();
      return;
    }

    const next = history.slice(0, index + 1);
    next.push(value);
    // Cap history to avoid unbounded growth.
    const capped = next.length > 200 ? next.slice(next.length - 200) : next;
    latexHistoryRef.current = capped;
    latexHistoryIndexRef.current = capped.length - 1;
    latexHistoryLastPushRef.current = now;
    syncLatexHistoryState();
  }, [syncLatexHistoryState]);

  const applyLatex = useCallback((value: string, forceHistory = false) => {
    setLatex(value);
    pushLatexHistory(value, forceHistory);
  }, [pushLatexHistory]);

  const undoLatex = useCallback(() => {
    const index = latexHistoryIndexRef.current;
    if (index <= 0) return;
    const nextIndex = index - 1;
    latexHistoryIndexRef.current = nextIndex;
    const value = latexHistoryRef.current[nextIndex] ?? "";
    setLatex(value);
    latexHistoryLastPushRef.current = 0;
    syncLatexHistoryState();
  }, [syncLatexHistoryState]);

  const redoLatex = useCallback(() => {
    const index = latexHistoryIndexRef.current;
    if (index >= latexHistoryRef.current.length - 1) return;
    const nextIndex = index + 1;
    latexHistoryIndexRef.current = nextIndex;
    const value = latexHistoryRef.current[nextIndex] ?? "";
    setLatex(value);
    latexHistoryLastPushRef.current = 0;
    syncLatexHistoryState();
  }, [syncLatexHistoryState]);

  useEffect(() => {
    fetchProfile()
      .then((data) => {
        const next: ProfileData = { ...emptyProfile, ...data };
        setProfile(next);
        const initialLatex = next.latex_template || DEFAULT_LATEX_TEMPLATE;
        setLatex(initialLatex);
        latexHistoryRef.current = [initialLatex];
        latexHistoryIndexRef.current = 0;
        latexHistoryLastPushRef.current = Date.now();
        setCanUndo(false);
        setCanRedo(false);
      })
      .catch(() => {
        const fallback = DEFAULT_LATEX_TEMPLATE;
        setLatex(fallback);
        latexHistoryRef.current = [fallback];
        latexHistoryIndexRef.current = 0;
        latexHistoryLastPushRef.current = Date.now();
        setCanUndo(false);
        setCanRedo(false);
      })
      .finally(() => setLoading(false));
  }, []);

  const compilePreview = useCallback(async (source: string) => {
    if (!source.trim()) return;
    const seq = ++compileSeq.current;
    setPreviewState("compiling");
    setPreviewError("");
    try {
      const result = await previewLatex(source);
      if (seq !== compileSeq.current) return;
      setPreviewPages(result.pages || []);
      setPreviewState("ready");
    } catch (e: any) {
      if (seq !== compileSeq.current) return;
      setPreviewError(e?.message || "Could not compile the preview.");
      setPreviewState("error");
    }
  }, []);

  // Recompile a little after the user stops typing to keep the preview live.
  useEffect(() => {
    if (loading || !latex.trim()) return;
    const timer = setTimeout(() => void compilePreview(latex), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [latex, loading, compilePreview]);

  const handleSave = async () => {
    setSaving(true);
    setNotice(null);
    try {
      await saveProfileApi({ ...profile, latex_template: latex });
      setProfile((prev) => ({ ...prev, latex_template: latex }));
      setNotice({ kind: "ok", text: "Saved. This is now your active resume." });
      onSaved?.();
    } catch (e: any) {
      setNotice({
        kind: "error",
        text: e?.response?.data?.detail || e?.message || "Could not save the resume.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPdf = async () => {
    setDownloading(true);
    setNotice(null);
    try {
      const { blob } = await compileLatex(latex);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${(profile.full_name || "resume").replace(/\s+/g, "_")}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setNotice({ kind: "error", text: e?.message || "Could not build the PDF." });
    } finally {
      setDownloading(false);
    }
  };

  const handleJdFile = async (file: File) => {
    setExtracting(true);
    setTailorError(null);
    setJdFile(file.name);
    try {
      const data = await extractTextFile(file);
      setJdText(data.text || "");
      if (!data.text?.trim()) {
        setTailorError("No readable text found in that file.");
      }
    } catch (e: any) {
      setTailorError(
        e?.response?.data?.detail || e?.message || "Could not read the job description file."
      );
    } finally {
      setExtracting(false);
    }
  };

  const handleTailor = async () => {
    if (!jdText.trim()) {
      setTailorError("Paste or upload a job description first.");
      return;
    }
    setTailoring(true);
    setTailorError(null);
    setAts(null);
    setNotice(null);
    try {
      const result = await tailorResumeToJd({
        job_description: jdText,
        job_title: jdTitle,
        company: jdCompany,
        latex_template: latex,
      });
      applyLatex(result.latex_template, true);
      setProfile((prev) => ({ ...prev, latex_template: result.latex_template }));
      setAts({ score: result.ats_score, missing: result.ats_missing });
    } catch (e: any) {
      setTailorError(
        e?.response?.data?.detail || e?.message || "Could not tailor the resume."
      );
    } finally {
      setTailoring(false);
    }
  };

  return (
    <div className="edit-resume-page">
      <div className="edit-resume-header">
        <div className="page-header-text">
          <div className="page-title-row">
            <h2 className="results-title">Edit Resume</h2>
            <span className="matched-pill">{latex.length.toLocaleString()} chars</span>
          </div>
          <p className="results-sub">
            Edit the LaTeX on the left, watch the preview on the right, and tailor
            the current resume to any job description.
          </p>
        </div>
        <div className="page-header-actions">
          {notice && (
            <span className={`edit-resume-notice ${notice.kind}`} role="status">
              {notice.kind === "ok" ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
              {notice.text}
            </span>
          )}
          <div className="mode-toggle" role="group" aria-label="Resume mode">
            <button
              type="button"
              className={`mode-toggle-btn ${mode === "edit" ? "active" : ""}`}
              aria-pressed={mode === "edit"}
              onClick={() => setMode("edit")}
            >
              <FileText size={13} />
              Edit Resume
            </button>
            <button
              type="button"
              className={`mode-toggle-btn ${mode === "tailor" ? "active" : ""}`}
              aria-pressed={mode === "tailor"}
              onClick={() => setMode("tailor")}
              title="Tailor to a job description"
            >
              <WandSparkles size={13} />
              Tailor to JD
            </button>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleDownloadPdf}
            disabled={downloading || loading || !latex.trim()}
          >
            {downloading ? <span className="spinner on-dark" /> : <Download size={14} />}
            Download PDF
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={handleSave}
            disabled={saving || loading || !latex.trim()}
          >
            {saving ? <span className="spinner on-dark" /> : <Save size={14} />}
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>

      <div className="edit-resume-grid">
        {mode === "edit" && (
        <section className="edit-resume-pane">
          <div className="edit-resume-pane-header">
            <h3 className="profile-card-title">
              <FileText size={16} className="profile-title-icon" />
              LaTeX code
            </h3>
            <div className="latex-editor-tools">
              <button
                type="button"
                className="btn-secondary btn-sm btn-icon"
                onClick={undoLatex}
                disabled={!canUndo}
                title="Undo (Ctrl/Cmd+Z)"
                aria-label="Undo"
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="btn-secondary btn-sm btn-icon"
                onClick={redoLatex}
                disabled={!canRedo}
                title="Redo (Ctrl/Cmd+Y)"
                aria-label="Redo"
              >
                <Redo2 size={14} />
              </button>
              <span className="matched-pill">{latex.length.toLocaleString()} chars</span>
            </div>
          </div>
          <textarea
            className="latex-editor edit-resume-editor"
            value={latex}
            onChange={(e) => applyLatex(e.target.value)}
            onKeyDown={(e) => {
              const mod = e.metaKey || e.ctrlKey;
              if (!mod) return;
              const key = e.key.toLowerCase();
              if (key === "z" && !e.shiftKey) {
                e.preventDefault();
                undoLatex();
              } else if (key === "y" || (key === "z" && e.shiftKey)) {
                e.preventDefault();
                redoLatex();
              }
            }}
            placeholder="Paste your LaTeX resume code here..."
            spellCheck={false}
          />
        </section>
        )}

        {mode === "tailor" && (
        <section className="edit-resume-pane tailor-pane">
          <div className="edit-resume-pane-header">
            <h3 className="profile-card-title">
              <WandSparkles size={16} className="profile-title-icon" />
              Tailor to a job description
            </h3>
            {ats && (
              <span
                className={`matched-pill ${ats.score !== null && ats.score >= 70 ? "strong" : ""}`}
              >
                {ats.score !== null ? `ATS ${ats.score}%` : "ATS scored"}
              </span>
            )}
          </div>
          <p className="profile-card-subtitle">
            Upload or paste a JD. Your current resume is rewritten to match it —
            review the preview, then Save.
          </p>

          <div
            className={`jd-dropzone ${jdDragging ? "dragging" : ""}`}
            role="button"
            tabIndex={0}
            aria-busy={extracting}
            onClick={() => jdInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                jdInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setJdDragging(true);
            }}
            onDragLeave={() => setJdDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setJdDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleJdFile(file);
            }}
          >
            {extracting ? <span className="spinner on-dark" /> : <Upload size={15} />}
            <span>
              {extracting
                ? "Reading job description..."
                : jdFile
                  ? jdFile
                  : "Drop a job description file here, or click to upload (PDF, DOCX, TXT)"}
            </span>
            <input
              type="file"
              ref={jdInputRef}
              accept=".pdf,.docx,.txt,.rtf"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleJdFile(file);
                e.target.value = "";
              }}
            />
          </div>

          <textarea
            className="jd-textarea"
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="…or paste the job description here."
            spellCheck={false}
          />

          <div className="jd-footer">
            <div className="jd-meta-inputs">
              <input
                className="input"
                value={jdTitle}
                onChange={(e) => setJdTitle(e.target.value)}
                placeholder="Job title (optional)"
                aria-label="Job title"
              />
              <input
                className="input"
                value={jdCompany}
                onChange={(e) => setJdCompany(e.target.value)}
                placeholder="Company (optional)"
                aria-label="Company"
              />
              <span className="sync-note">{jdText.length.toLocaleString()} chars</span>
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={handleTailor}
              disabled={tailoring || extracting || !jdText.trim() || !latex.trim()}
            >
              {tailoring ? <span className="spinner on-dark" /> : <Sparkles size={14} />}
              {tailoring ? "Tailoring..." : "Tailor resume"}
            </button>
          </div>

          {tailoring && (
            <p className="field-note">
              Rewriting your resume for this job (this can take 20–40 seconds)…
            </p>
          )}
          {tailorError && (
            <div className="inline-error" role="alert">
              <AlertTriangle size={15} />
              <div className="inline-error-body">
                <strong>Could not tailor the resume</strong>
                <span>{tailorError}</span>
              </div>
            </div>
          )}
          {ats && !tailoring && (
            <div className="ats-result">
              <div className="ats-score-line">
                <span className="ats-label">ATS match</span>
                <span className="ats-score">{ats.score !== null ? `${ats.score}%` : "—"}</span>
              </div>
              {ats.missing && (
                <p className="ats-missing">
                  <strong>Still missing:</strong> {ats.missing}
                </p>
              )}
              <p className="ats-hint">
                Switch to “Edit Resume” to review the updated LaTeX, then Save.
              </p>
            </div>
          )}
        </section>
        )}

        <section className="edit-resume-pane">
          <div className="edit-resume-pane-header">
            <h3 className="profile-card-title">
              <FileText size={16} className="profile-title-icon" />
              Preview
            </h3>
            <div className="preview-tools">
              <span className={`preview-status ${previewState}`}>
                {previewState === "compiling" && <span className="spinner on-dark" />}
                {previewState === "ready" && <CheckCircle2 size={12} />}
                {previewState === "error" && <AlertTriangle size={12} />}
                {previewState === "compiling"
                  ? "Compiling"
                  : previewState === "ready"
                    ? "Up to date"
                    : previewState === "error"
                      ? "Compile error"
                      : "No preview"}
              </span>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => void compilePreview(latex)}
                disabled={previewState === "compiling" || !latex.trim()}
              >
                Refresh
              </button>
            </div>
          </div>

          <div className="resume-preview">
            {previewState === "error" ? (
              <div className="resume-preview-message error" role="alert">
                <AlertTriangle size={22} />
                <p>LaTeX failed to compile.</p>
                <pre>{previewError}</pre>
              </div>
            ) : previewPages.length > 0 ? (
              <div className="resume-preview-pages">
                {previewPages.map((page, index) => (
                  <img
                    key={index}
                    src={`data:image/png;base64,${page}`}
                    alt={`Resume page ${index + 1}`}
                    className="resume-preview-page"
                    draggable={false}
                  />
                ))}
              </div>
            ) : (
              <div className="resume-preview-message">
                <FileText size={26} />
                <p>{previewState === "compiling" ? "Building preview..." : "Your resume preview will appear here."}</p>
              </div>
            )}
            {previewState === "compiling" && previewPages.length > 0 && (
              <div className="resume-preview-overlay">
                <span className="spinner on-dark" />
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
