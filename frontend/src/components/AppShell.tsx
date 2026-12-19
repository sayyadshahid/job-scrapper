"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Briefcase, FilePenLine, History, Search, User, Zap } from "lucide-react";
import { fetchProfile, fetchSavedJobs } from "../services/api";

type AppContextValue = {
  refreshSavedCount: () => void;
  refreshProfileName: () => void;
};

const AppContext = createContext<AppContextValue>({
  refreshSavedCount: () => {},
  refreshProfileName: () => {},
});

export function useAppContext() {
  return useContext(AppContext);
}

const NAV_ITEMS = [
  { href: "/search", label: "Search", icon: Search },
  { href: "/history", label: "History", icon: History },
  { href: "/edit-resume", label: "Edit Resume", icon: FilePenLine },
  { href: "/profile", label: "Profile", icon: User },
] as const;

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [profileName, setProfileName] = useState("");
  const [savedCount, setSavedCount] = useState(0);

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

  const initials =
    profileName
      .trim()
      .split(/\s+/)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "JS";

  const value = useMemo(
    () => ({ refreshSavedCount, refreshProfileName }),
    [refreshSavedCount, refreshProfileName]
  );

  return (
    <AppContext.Provider value={value}>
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

            <nav className="navbar-center" aria-label="Main navigation">
              {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                const active = isActive(pathname, href);
                return (
                  <Link
                    key={href}
                    href={href}
                    className={`nav-tab ${active ? "active" : ""}`}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon size={14} />
                    {label}
                    {href === "/history" && <span className="nav-count">{savedCount}</span>}
                  </Link>
                );
              })}
            </nav>

            <div className="navbar-right">
              <Link
                href="/pure-scraper"
                className={`pure-pill ${isActive(pathname, "/pure-scraper") ? "active" : ""}`}
                aria-current={isActive(pathname, "/pure-scraper") ? "page" : undefined}
                title="Open the keyword-based scraper"
              >
                <Zap size={13} />
                Pure Scraper
              </Link>

              <span className="nav-divider" aria-hidden="true" />

              <div className="nav-user" title={profileName || "Your profile"}>
                <span className="avatar" aria-hidden="true">
                  {initials}
                </span>
                <span className="nav-username">{profileName || "Your profile"}</span>
              </div>
            </div>
          </div>
        </header>

        {children}
      </div>
    </AppContext.Provider>
  );
}
