// SCOPE-1 — one line at the top of every page for a site-scoped user, so a short
// or empty list is never mistaken for "there's nothing in the business" (§2.8).
// Server component: the text comes from the one resolver.

import { getMyScope, scopeBannerText } from "@/lib/scope/visibility";

export async function ScopeBanner() {
  const text = scopeBannerText(await getMyScope());
  if (!text) return null;
  return (
    <div
      role="status"
      className="bg-card text-muted-foreground mb-4 rounded-md border border-[var(--border)] px-3 py-2 text-xs"
      data-testid="scope-banner"
    >
      {text}
    </div>
  );
}
