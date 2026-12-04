import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Financials",
  description:
    "Revenue, receivables, project financials, and HST — from live operational data.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/financials">{children}</ModuleGate>;
}
