const SITE_LABELS: Record<string, string> = {
  all: "All platforms",
  linkedin: "LinkedIn",
  indeed: "Indeed",
  glassdoor: "Glassdoor",
  wellfound: "Wellfound",
  foundit: "FoundIt",
  naukri: "Naukri",
  unstop: "Unstop",
  workindia: "WorkIndia",
  internshala: "Internshala",
  shine: "Shine",
  timesjobs: "TimesJobs",
  remotive: "Remotive",
  arbeitnow: "Arbeitnow",
  jobicy: "Jobicy",
};

export const siteLabel = (value?: string) => {
  if (!value) return "";
  return SITE_LABELS[value.toLowerCase()] || value;
};

export const relativeDays = (text?: string) => {
  if (!text) return 9999;
  const t = text.toLowerCase();
  if (
    t.includes("just") ||
    t.includes("now") ||
    t.includes("minute") ||
    t.includes("hour") ||
    t.includes("today")
  ) {
    return 0;
  }
  const match = t.match(/(\d+)\s*(day|week|month|year)/);
  if (!match) return 9999;
  const value = Number(match[1]);
  const unit = match[2];
  const factor =
    unit === "day" ? 1 : unit === "week" ? 7 : unit === "month" ? 30 : 365;
  return value * factor;
};

export const detectWorkModel = (job: any) => {
  const haystack = `${job.location || ""} ${job.title || ""}`.toLowerCase();
  if (haystack.includes("remote") || haystack.includes("wfh")) return "Remote";
  if (haystack.includes("hybrid")) return "Hybrid";
  return "";
};

export const isRemoteJob = (job: any) => {
  const haystack = `${job.location || ""} ${job.title || ""} ${job.description || ""}`.toLowerCase();
  return haystack.includes("remote") || haystack.includes("wfh");
};

export const isHybridJob = (job: any) => {
  const haystack = `${job.location || ""} ${job.title || ""} ${job.description || ""}`.toLowerCase();
  return haystack.includes("hybrid");
};

/** Location plus its work model, without duplicating "Remote (Remote)". */
export const locationWithWorkModel = (job: any) => {
  const workModel = detectWorkModel(job);
  if (!job.location) return workModel;
  if (workModel && !job.location.toLowerCase().includes(workModel.toLowerCase())) {
    return `${job.location} (${workModel})`;
  }
  return job.location;
};
