import { ModuleGate } from "@/components/nav/ModuleGate";

// NAV-1 — every page under /purchase-orders is gated by this module's permission.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <ModuleGate href="/purchase-orders">{children}</ModuleGate>;
}
