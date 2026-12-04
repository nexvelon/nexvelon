// SCOPE-1 — the ONE place the app asks "which sites can I see?".
//
// The database decides (nx_visible_site_ids(), migration 0141): a user's sites are
// their direct assignments plus their role's. Row security on every business
// table uses the same function, so this resolver can't disagree with what a
// query returns. The app uses it only to EXPLAIN the scope (§2.8: an empty list
// caused by scope must say so), never to filter — filtering is the database's job.
//
// Admin (Active) sees everything and has no scope.
//
// SCOPE-2 — and WHOSE records: at the "own only" level (the default for every
// non-Admin) the database also limits each record type to the ones the user owns
// or created (migration 0143). The level is records:viewAll — the same cell the
// database reads in nx_sees_all_on_sites(), resolved here with the same matrix +
// overrides, so the line on screen and the rows returned agree.

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/profile";
import { getCurrentAuth } from "@/lib/permissions/resolve";

export type MyScope =
  | { kind: "all" }
  /** ownOnly — SCOPE-2: only records they own or created are shown (the default). */
  | { kind: "sites"; siteIds: string[]; ownOnly: boolean }
  /** The scope couldn't be read (signed out, or the resolver failed). Say nothing rather than guess. */
  | { kind: "unknown" };

export const getMyScope = cache(async (): Promise<MyScope> => {
  const me = await getCurrentProfile();
  if (!me) return { kind: "unknown" };
  if (me.role === "Admin" && me.status === "Active") return { kind: "all" };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("nx_visible_site_ids");
    if (error) return { kind: "unknown" };
    const ids = ((data ?? []) as unknown[]).map((r) =>
      typeof r === "string" ? r : String((r as Record<string, unknown>).nx_visible_site_ids ?? "")
    );
    const auth = await getCurrentAuth();
    return { kind: "sites", siteIds: ids.filter(Boolean), ownOnly: !auth.can("records", "viewAll") };
  } catch {
    return { kind: "unknown" };
  }
});

/** SCOPE-2 — the reason an own-only list is short or empty (§2.8). */
export const OWN_ONLY_TEXT = "Only your own records are shown.";

export const SCOPE_EMPTY_TEXT =
  "No sites are assigned to you yet, so there's nothing to show here. An Admin can assign you sites from each site's page.";

/** The line shown above the app for a scoped user; null for Admin / unknown. */
export function scopeBannerText(scope: MyScope): string | null {
  if (scope.kind !== "sites") return null;
  const n = scope.siteIds.length;
  if (n === 0) return SCOPE_EMPTY_TEXT;
  const sites = `the ${n} site${n === 1 ? "" : "s"} assigned to you`;
  if (scope.ownOnly) return `${OWN_ONLY_TEXT} Showing records you own or created, on ${sites}.`;
  return `Showing records for ${sites}.`;
}
