import axios from 'axios';

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001",
  headers: {
    'Content-Type': 'application/json',
  },
});

export const fetchProfile = async () => {
  const res = await api.get('/api/profile');
  return res.data;
};

export const saveProfile = async (profile: {
  resume_text?: string;
  full_name?: string;
  title?: string;
  location?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  github?: string;
  portfolio?: string;
  skills?: string;
  bio?: string;
  latex_template?: string;
}) => {
  const res = await api.post('/api/profile', profile);
  return res.data;
};

export const parseResume = async (resumeText: string) => {
  const res = await api.post('/api/profile/parse', { resume_text: resumeText });
  return res.data;
};

export const parseResumeFile = async (file: File, baseTemplate?: string) => {
  const form = new FormData();
  form.append('file', file);
  if (baseTemplate) form.append('base_template', baseTemplate);
  const res = await api.post('/api/profile/parse-file', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export type ResumeVersionSummary = {
  id: number;
  full_name: string;
  title: string;
  created_at: string;
  resume_chars: number;
  has_latex: boolean;
  source_filename: string;
  has_file: boolean;
};

export type ResumeVersionDetail = {
  id: number;
  created_at: string;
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
  source_filename: string;
  mime_type: string;
  file_size: number;
  has_file: boolean;
};

export const fetchResumeHistory = async (): Promise<ResumeVersionSummary[]> => {
  const res = await api.get('/api/profile/history');
  return res.data;
};

export const fetchResumeVersion = async (id: number): Promise<ResumeVersionDetail> => {
  const res = await api.get(`/api/profile/history/${id}`);
  return res.data;
};

export const deleteResumeVersion = async (id: number) => {
  const res = await api.delete(`/api/profile/history/${id}`);
  return res.data;
};

export const resumeVersionFileUrl = (id: number) => {
  const base = api.defaults.baseURL || '';
  return `${base}/api/profile/history/${id}/file`;
};

export const extractTextFile = async (
  file: File
): Promise<{ text: string; filename: string }> => {
  const form = new FormData();
  form.append('file', file);
  const res = await api.post('/api/profile/extract-text', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export type TailorResumeResult = {
  latex_template: string;
  ats_score: number | null;
  ats_missing: string;
  compile_error: string;
};

export const tailorResumeToJd = async (payload: {
  job_description: string;
  job_title?: string;
  company?: string;
  latex_template?: string;
}): Promise<TailorResumeResult> => {
  const res = await api.post('/api/profile/tailor', payload);
  return res.data;
};

export const compileLatex = async (
  latex: string
): Promise<{ blob: Blob }> => {
  try {
    const res = await api.post('/api/profile/compile', { latex }, { responseType: 'blob' });
    return { blob: res.data as Blob };
  } catch (error: any) {
    const data = error?.response?.data;
    let detail = 'LaTeX failed to compile.';
    if (data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text());
        const d = parsed?.detail;
        detail = (d && (d.log || d.message)) || d || detail;
      } catch {
        /* ignore */
      }
    } else if (typeof data?.detail === 'string') {
      detail = data.detail;
    } else if (data?.detail) {
      detail = data.detail.log || data.detail.message || detail;
    }
    throw new Error(detail);
  }
};

export type LatexPreview = {
  pages: string[];
};

export const previewLatex = async (latex: string): Promise<LatexPreview> => {
  try {
    const res = await api.post('/api/profile/preview', { latex });
    return res.data;
  } catch (error: any) {
    const data = error?.response?.data;
    const detail = data?.detail;
    const message =
      (typeof detail === 'string' && detail) ||
      (detail && (detail.log || detail.message)) ||
      error?.message ||
      'LaTeX failed to compile.';
    throw new Error(message);
  }
};

export const scrapeJobs = async (payload: any) => {
  const res = await api.post('/api/jobs/scrape', payload);
  return res.data;
};

export const saveJobs = async (jobsToSave: any[], sessionName: string, skipEnrichment = false) => {
  const res = await api.post('/api/jobs/save', {
    jobs: jobsToSave,
    session_name: sessionName,
    skip_enrichment: skipEnrichment,
  });
  return res.data;
};

export const fetchSavedJobs = async (status?: string) => {
  const res = await api.get('/api/jobs', { params: status ? { status } : undefined });
  return res.data;
};

export type JobTrackingUpdate = {
  status?: string;
  applied_at?: string | null;
  last_contacted_at?: string | null;
  next_follow_up_at?: string | null;
  notes?: string | null;
};

export const updateJobTracking = async (jobId: number, payload: JobTrackingUpdate) => {
  const res = await api.patch(`/api/jobs/${jobId}`, payload);
  return res.data;
};

export const deleteJob = async (jobId: number) => {
  const res = await api.delete(`/api/jobs/${jobId}`);
  return res.data;
};

export const renameSession = async (oldName: string, newName: string) => {
  const res = await api.post('/api/jobs/sessions/rename', { old_name: oldName, new_name: newName });
  return res.data;
};

export const deleteSession = async (sessionName: string) => {
  const res = await api.post('/api/jobs/sessions/delete', { session_name: sessionName });
  return res.data;
};

export const tailorResume = async (jobId: number) => {
  try {
    const res = await api.post(`/api/jobs/${jobId}/tailor-resume`, null, {
      responseType: 'blob',
    });
    const disposition: string = res.headers['content-disposition'] || '';
    const match = /filename="?([^";]+)"?/.exec(disposition);
    return {
      blob: res.data as Blob,
      filename: match ? match[1] : 'tailored_resume.pdf',
      atsScore: res.headers['x-ats-score'] ? Number(res.headers['x-ats-score']) : null,
      atsMissing: (res.headers['x-ats-missing'] as string) || '',
      compileError: (res.headers['x-compile-error'] as string) || '',
    };
  } catch (error: any) {
    const data = error?.response?.data;
    let detail = 'Failed to tailor resume';
    if (data instanceof Blob) {
      try {
        const parsed = JSON.parse(await data.text());
        detail = parsed.detail || detail;
      } catch {
        /* ignore */
      }
    } else if (data?.detail) {
      detail = data.detail;
    }
    throw new Error(detail);
  }
};

export const draftEmail = async (jobId: number) => {
  try {
    const res = await api.post(`/api/jobs/${jobId}/draft-email`);
    return res.data;
  } catch (error: any) {
    if (error.response && error.response.data && error.response.data.detail) {
      throw new Error(error.response.data.detail);
    }
    throw new Error("Failed to draft email");
  }
};

export type LinkedInProfileResult = {
  name: string;
  title?: string;
  role_hint?: string;
  company?: string;
  location?: string;
  profile_url: string;
  snippet?: string;
  search_url?: string;
  is_search_link?: boolean;
};

export type LinkedInProfilesResponse = {
  job_id: number;
  company: string;
  role?: string;
  location?: string;
  profiles: LinkedInProfileResult[];
};

export const searchLinkedInProfiles = async (jobId: number): Promise<LinkedInProfilesResponse> => {
  try {
    const res = await api.post(`/api/jobs/${jobId}/linkedin-profiles`);
    return res.data;
  } catch (error: any) {
    if (error.response && error.response.data && error.response.data.detail) {
      throw new Error(error.response.data.detail);
    }
    throw new Error("Failed to search LinkedIn profiles");
  }
};
