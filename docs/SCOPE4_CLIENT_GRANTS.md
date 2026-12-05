# SCOPE-4 — a client belongs to the company, not its creator

Migration `0147_scope4_client_grants.sql` · branch `feat/scope-4-client-grants` · 2026-12-04

## The change

| | Before (SCOPE-3, 0145) | After (SCOPE-4, 0147) |
|---|---|---|
| A non-Admin sees a client if… | they hold a site under it, **or they created it** | they hold a site under it, **or it is granted to them or their role** |
| Creating a client | permanent visibility, nothing could remove it | an ordinary grant row, removable by an Admin |
| `clients.created_by` | decided visibility | a record only: still stored and shown, grants nothing |
| Admin | sees every client | unchanged |

## Step 1 findings (before building)

### 1a — where "a client I created" was evaluated

The rule lived only in the database. No app code reads `created_by` to decide visibility; the
app only writes it (`createClientAction`, `createSiteAction`).

- `nx_can_see_client(p_client)` (0145) had a third clause: `nx_app_role() IS NOT NULL AND
  clients.created_by = auth.uid()`.
- `clients_scope_select` and `clients_scope_update` (0145) repeated it on the row itself
  (`created_by = auth.uid()`), so a rep's `INSERT … RETURNING` could see the row it had written.

Everything that reads `nx_can_see_client`, live:
- policies `clients_scope_select`, `clients_scope_update`, `clients_scope_delete`;
- `sites_scope_insert` (a rep may add a site only to a client they can see);
- `contacts_scope_select`, `contacts_scope_insert`, `contacts_scope_update` (client-level
  contacts);
- `nx_can_see_entity` (activity log, attachments and other entity-keyed rows for `client`).

`clients_scope_insert` also tests `created_by = auth.uid()`, but as a rule about *adding* (you
may only add a client as yourself, with `clients:create`), not about seeing. It is unchanged.

All of these now follow the new rule, because they go through `nx_can_see_client`.

### 1b — clients with a creator

- 4 clients in total; **0 carry a creator**. Top Tech Solution Inc., Excelligent Care /
  Excelligent Consulting, Waterloo Restaurant and Trade name XYZ are all still blank, as SCOPE-3
  left them.
- No client has been created since SCOPE-3, so the backfill applies to **0 clients**.
- Removing the creator clause cannot make a blank client visible to anyone new. Its only path
  is now a grant, and none exists for them. The migration's own check refuses to commit if any
  client with no creator has a grant.

### 1c — does removing a site grant from its creator stick?

**Yes.**
- `sites_grant_creator` is `AFTER INSERT` only, and its function grants only when the inserting
  user is the creator.
- No trigger fires on `UPDATE` of `sites`, and there is none on `site_assignments`.
- `sites_scope_select` is `nx_can_see_site(id)` alone, with no creator clause.
- Proven against the database: after the creator's site grant was removed, an Admin edited the
  site and the client, and the grant did not return (`site_not_regranted = 0`).

One gap, which is not a bug: SCOPE-3's automatic *site* grant writes no audit row. The new
*client* grant does. Recorded as a follow-up.

## What was built

- **`client_assignments`** has the same shape as `site_assignments`: one person or one role per
  row, unique per client, cascading on client or profile delete. Row security:
  - anyone signed in reads only the grants that apply to them;
  - **only an Admin writes**. A rep cannot grant themselves a client, even by calling the API
    directly.
- **`nx_visible_client_ids()`** returns direct grants ∪ grants to the caller's role, for active
  users only.
- **`nx_can_see_client`** = Admin, OR a visible site under the client, OR a client grant.
- **`clients_scope_select` / `clients_scope_update`** = `nx_can_see_client(id)`; the creator
  clause is removed.
- **Trigger `clients_grant_creator`** (`AFTER INSERT`): a non-Admin who creates a client is
  given a grant, and one `activity_log` row records it (`client_access`, "created this client").
- **App changes:**
  - `createClient` now inserts without `RETURNING` and reads the row back by id, as `createSite`
    has done since SCOPE-3. The grant is written after the insert, so `RETURNING` would be
    refused for a rep.
  - The invitation flow uses the service role and is unaffected.
- **"Who can see this client"**: an Admin-only panel on the client page, built from the same
  parts as the SCOPE-1B site picker.
  - It shares `AccessOptionGroup` (extracted from the site control), `buildOptions` and
    `validateBatch` (now told whether it is granting a site or a client).
  - Each grant and each removal writes one activity row (`client_access`).
  - Each row says when removing it won't hide the client, e.g. "also sees this client through
    2 assigned sites".
  - People who see the client **only** through its sites are listed underneath.
  - "Created by X on date — a record only; it doesn't give access" is shown at the top.

## Proof

- `supabase/tests/scope4_client_grants_check.sql` runs as one transaction that is rolled back:
  **35 of 35 pass**, run against the live database together with the migration body.
  - **Visibility:**
    - a rep creates a client and sees it at once;
    - an Admin removes the grant and the rep loses a client with no site;
    - with a site still held, the rep keeps the client;
    - removing both takes it away (client, site and contacts);
    - another rep never sees it;
    - a role grant reaches everyone with the role.
  - **Creator and existing data:**
    - `created_by` is kept;
    - the 4 existing clients stay Admin-only and carry no grant.
  - **Writes and grants:**
    - a rep's direct insert into `client_assignments` (as a person or as a role) is refused;
    - a rep's delete of their own grant is refused;
    - an edit doesn't re-grant a site or client;
    - both automatic grants are audited.
  - **`RETURNING`:** a rep's `INSERT … RETURNING` is now refused, which is why the app reads
    the row back instead.
- `__tests__/scope/scope4-client-grants.test.tsx`:
  - the site-reach notes and the site-only list;
  - the list action;
  - Admin grant and removal, each audited;
  - **a rep calling the grant, remove and list endpoints directly is refused, and nothing is
    written**;
  - the control renders rows, notes and chips, and grants in one call;
  - the migration text guards.

## Extending this to quotes and projects (not built)

The same mechanism would carry over almost unchanged:
- **Tables:** `quote_assignments` (with `quote_id text`, since quote ids are text) and
  `project_assignments`, copied from `client_assignments`, with the same Admin-only write
  policy.
- **Resolvers:** `nx_visible_quote_ids()` / `nx_visible_project_ids()`, and one more `OR …`
  clause in `nx_can_see_quote` / `nx_can_see_project`. Every policy that already routes
  through those functions (quote lines, jobs, project files, activity) would follow
  automatically.
- **UI and actions:**
  - the UI parts are already shared: add `"quote" | "project"` to `AccessThing`;
  - one actions file per record (list / grant-many / revoke), copied from the client one;
  - a `QuoteAccessSection` / `ProjectAccessSection` like the client one.
- **The "through sites" note:**
  - a project reaches through its one site;
  - a quote reaches through its site **and** through SCOPE-2 ownership (a rep sees quotes
    they own), so its note would say so.
- **Decision needed first:** quotes already have an owner (SCOPE-2). A quote grant would be a
  second path, so Jay should decide whether "owner" stays permanent for quotes or becomes a
  removable grant like clients.

## What needs a browser

- **The panel on a real client page** (as Jay):
  1. grant a person and a role together;
  2. remove one;
  3. check the toast and that the client's Activity tab shows both entries.
- **The site note**, on a client whose site is held by the person being removed: the toast
  says they still see it, and the name moves to the "through its sites" list.
- **As a Sales Rep:**
  1. add a client: it opens straight away (the insert-then-read path);
  2. after Jay removes the grant on a client with no sites, it is gone from the rep's list and
     the client URL shows "not found".
