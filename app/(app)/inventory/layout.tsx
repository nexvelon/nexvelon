import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Inventory & Warehouse",
  description:
    "Stock levels, allocations, transfers, and purchasing across all warehouse locations.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/inventory">{children}</ModuleGate>;
}
