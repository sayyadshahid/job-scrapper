"use client";

import { useAppContext } from "../../components/AppShell";
import ProfileTab from "../../components/ProfileTab";

export default function ProfilePage() {
  const { refreshProfileName } = useAppContext();
  return <ProfileTab onSaved={refreshProfileName} />;
}
