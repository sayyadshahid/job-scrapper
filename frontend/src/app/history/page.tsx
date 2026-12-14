"use client";

import { useAppContext } from "../../components/AppShell";
import HistoryTab from "../../components/HistoryTab";

export default function HistoryPage() {
  const { refreshSavedCount } = useAppContext();
  return <HistoryTab onCountChange={refreshSavedCount} />;
}
