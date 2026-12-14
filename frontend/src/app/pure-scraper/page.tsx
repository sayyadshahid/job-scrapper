"use client";

import { useAppContext } from "../../components/AppShell";
import PureScraperTab from "../../components/PureScraperTab";

export default function PureScraperPage() {
  const { refreshSavedCount } = useAppContext();
  return (
    <div className="workspace single">
      <PureScraperTab onSaved={refreshSavedCount} />
    </div>
  );
}
