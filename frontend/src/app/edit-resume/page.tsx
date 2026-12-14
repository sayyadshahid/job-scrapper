"use client";

import { useAppContext } from "../../components/AppShell";
import EditResumeTab from "../../components/EditResumeTab";

export default function EditResumePage() {
  const { refreshProfileName } = useAppContext();
  return <EditResumeTab onSaved={refreshProfileName} />;
}
