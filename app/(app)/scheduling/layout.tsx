import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Scheduling & Dispatch",
  description:
    "Technician assignments, service calls, installation crews, and the unassigned-jobs queue.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/scheduling">{children}</ModuleGate>;
}
