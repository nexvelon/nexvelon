import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dashboard",
  description:
    "Operational pulse — pipeline, project status, technician utilization, and inventory health.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/dashboard">{children}</ModuleGate>;
}
