import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Invoices",
  description:
    "Per-entity invoices with flexible cost-center draws, HST, and holdback.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/invoices">{children}</ModuleGate>;
}
