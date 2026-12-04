# SCOPE-3 — Sales Reps create their own clients and sites

**Status:** built, migration 0145 applied (2026-12-04).

## Jay's decisions

| | Decision |
|---|---|
| 1c | **The creator is left blank on all 4 existing clients and all 6 existing sites.** Nothing is backfilled. "Created by unknown" is true; "created by Jay" would be a guess on two of the four (Top Tech and Excelligent have no creation record at all). A blank never matches "a client I created", so no existing record can become visible to a rep. This is safe by construction, not by a rule that could later be changed. |
| 1d | One existing "edit clients" permission covers anything the user can see, whether they created it or were granted it. Created and granted are not split. |
| 1e | No duplicate-client warning. Jay manages duplicates. |

## What changed

**Permissions** (both are editable per role in Users & Permissions, and every grant is audited, §5):
- `clients:create` already existed for Admin only; it is now also granted to Sales Rep.
- `sites:create` is new. It sits on a new `sites` resource, which isn't a module (sites are browsed under Clients). Admin holds every cell; Sales Rep holds `create`.
- The migration added 13 matrix rows, each with a `permission_audit` row giving the reason.

**Who created what:**
- `sites.created_by` is new (references profiles, `ON DELETE SET NULL`, no default). The 6 existing sites are NULL.
- `clients.created_by` already existed; its 4 rows stay NULL.
- The app stamps the creator from the session on **new** clients and sites only. A creator sent from the browser is ignored.
- Only an Admin can change a creator. A trigger enforces this; otherwise a rep could claim a client they hold a site on, and keep it after losing the site.

**Visibility:**
- **Clients:** "a site I hold, OR a client I created". This applies to reading and writing: `nx_can_see_client` and the clients policies. A rep can save a new client before it has any site.
- **Sites:** unchanged. A site is visible through `site_assignments`.
- **Site creation:** a rep can add a site only to a client they can see, and only with `sites:create`. After the insert, a trigger gives the creator the site in `site_assignments`, the same table the "Who can see this site" picker writes, so Jay can remove it there. Removing it hides the site; the client stays visible to its creator.

**Enforced twice:**
- The server actions check `can("clients"|"sites", "create")`, which is DB-resolved, so it reflects per-role edits and per-user overrides.
- The database checks the same permission (`nx_has_perm`), so a direct API call is refused too.

**Codes:**
- `nx_next_client_code` / `nx_next_site_code` count across all clients and sites. The old MAX+1 ran under row security, so a rep (who sees none of the existing clients) computed C-IS-2026-0001, which is already taken.

**App:**
- "Add site" buttons and `/sites/new` check `sites:create`; "Add client" and `/clients/new` check `clients:create`. Without the permission, the reason is shown where the button would be.
- `createSite` inserts without `RETURNING` and then reads the site back. A rep can see the site only after the trigger has run, so `INSERT … RETURNING` is refused for them; the check run below confirms this.

## Proof

`supabase/tests/scope3_create_check.sql` sets up two fresh Sales Reps (R1, R2) holding no site, with Jay as Admin. It ran before applying, as a dry run with the migration body, and again against the live migrated database. Both runs were rolled back, and **all 37 checks pass** both times. Among them:

| Check | Result |
|---|---|
| R1 creates a client and sees it immediately | 1 visible |
| R1 creates a site and holds it immediately (assignment row written) | 1 visible, 1 row |
| R1 sees the existing clients / sites | 0 / 0 |
| R2 sees R1's client / sites; R1 sees R2's client | 0 / 0 / 0 |
| R2 puts a site on R1's client; R1 puts one on Top Tech | refused / refused |
| R1 creates a client "as R2", or with no creator | refused / refused |
| R1 changes their client's creator | refused |
| Jay sees every client | 4 + 2 new |
| Jay removes R1 from their site | R1 loses the site, keeps the client |
| R1 with `clients:create` denied (per-user override) | refused, and the code generator refuses too |
| R2 after `sites:create` is removed from Sales Rep | site refused, client still allowed |

App tests (`__tests__/scope/scope3-*.test.ts`) cover:
- the creator is stamped from the session and can't be forged;
- a revoked `clients:create` or `sites:create` is refused when the action is called directly, and one doesn't affect the other;
- Jay creates as himself;
- every button and page checks the right permission;
- the migration text, plus a guard that the database check keeps the brief's scenarios.

**Row counts before → after applying:**

| | before | after |
|---|---|---|
| clients | 4 (0 with creator) | 4 (0 with creator) |
| sites | 6 (0 with creator) | 6 (0 with creator) |
| site_assignments | 8 | 8 |
| role_permission_matrix | 293 | 306 |
| permission_audit | 95 | 108 |

## Notes

- **The existing Sales Rep** (SalesTeam 6) still sees exactly what Jay assigned through the picker; nothing about existing assignments changed. From now on they can also add clients and sites.
- **Concurrent creates:** the code functions count what's committed. Two creates under the same prefix in the same instant could pick the same client code; `client_code` is UNIQUE, so the second save fails with an error rather than duplicating. Site codes have no UNIQUE constraint.
- **The new-site client picker** lists the clients the user can see, which for a rep means their own.
