// SCOPE-4 — "Who can see this client". A client is visible to a person through a
// grant on the client (client_assignments) OR through any site under it they hold
// (site_assignments, directly or by role). Removing a client grant therefore does
// nothing visible while a site still covers the person — so every row says so, and
// people who see the client only through its sites are listed too (§2.8).
//
// Pure, so it is tested without a browser.

export interface SiteGrant {
  siteId: string;
  userId: string | null;
  role: string | null;
}
export interface ActivePerson {
  id: string;
  label: string;
  /** Raw profiles.role — what a role grant matches. */
  role: string;
}

/** Sites under this client that reach a person: granted to them, or to their role. */
export function sitesReachingPerson(person: Pick<ActivePerson, "id" | "role">, siteGrants: SiteGrant[]): number {
  return new Set(
    siteGrants.filter((g) => g.userId === person.id || (g.role !== null && g.role === person.role)).map((g) => g.siteId)
  ).size;
}

/** Sites under this client granted to a whole role. */
export function sitesReachingRole(role: string, siteGrants: SiteGrant[]): number {
  return new Set(siteGrants.filter((g) => g.role === role).map((g) => g.siteId)).size;
}

const sites = (n: number) => `${n} assigned ${n === 1 ? "site" : "sites"}`;

/** The note on a granted row; null when removing the row really removes access. */
export function siteReachNote(row: { userId: string | null; role: string | null }, siteGrants: SiteGrant[], people: ActivePerson[]): string | null {
  if (row.role) {
    const n = sitesReachingRole(row.role, siteGrants);
    return n > 0 ? `this role also sees this client through ${sites(n)}` : null;
  }
  const p = people.find((x) => x.id === row.userId);
  if (!p) return null;
  const n = sitesReachingPerson(p, siteGrants);
  return n > 0 ? `also sees this client through ${sites(n)}` : null;
}

/**
 * Active people who see the client only through its sites — no client grant to them
 * or to their role. Admins aren't listed (they see every client).
 */
export function seenThroughSitesOnly(
  people: ActivePerson[],
  clientGrants: { userId: string | null; role: string | null }[],
  siteGrants: SiteGrant[]
): { id: string; label: string; sites: number }[] {
  return people
    .filter((p) => p.role !== "Admin")
    .filter((p) => !clientGrants.some((g) => g.userId === p.id || (g.role !== null && g.role === p.role)))
    .map((p) => ({ id: p.id, label: p.label, sites: sitesReachingPerson(p, siteGrants) }))
    .filter((p) => p.sites > 0)
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const throughSites = sites;
