import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Users & Permissions",
  description:
    "Granular control over what each team member can see and do — role presets, per-user overrides, and the audit log.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/users">{children}</ModuleGate>;
}
