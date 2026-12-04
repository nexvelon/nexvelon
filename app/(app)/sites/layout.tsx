import { ModuleGate } from "@/components/nav/ModuleGate";

// NAV-1 — every page under /sites is gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/sites">{children}</ModuleGate>;
}
