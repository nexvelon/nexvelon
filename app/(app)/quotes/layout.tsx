import { ModuleGate } from "@/components/nav/ModuleGate";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Quotes",
  description:
    "Manage proposals from draft to project conversion — sectioned quote builder with live PDF preview.",
};

// NAV-1 — pages here are gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/quotes">{children}</ModuleGate>;
}
