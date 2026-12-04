import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Settings",
  description:
    "Workspace settings, branding, integrations, backups, audit, and billing.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/settings">{children}</ModuleGate>;
}
