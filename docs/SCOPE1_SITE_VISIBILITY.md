# SCOPE-1 — per-site data visibility (design + surface inventory)

| | |
|---|---|
| Date | 2026-12-03 |
| Base | `28234e3` (PERM-FIX-1 on main), highest migration 0140 |
| Status | Built in migration 0141 + app changes; see the PR for verification |

**The problem.** Module permissions worked; row scoping never existed. Every business table's
RLS policy was `TO authenticated USING (true)`, so any signed-in user could read every row,
through the app or directly through the API with their own login token (the browser holds it).

**Jay's model (implemented, not re-opened).**
- The unit of assignment is the **site**. Assignment is to a **user** or to a **role**.
- A user's visible sites are those assigned to them directly plus those assigned to their role.
- A user sees a **client only because they hold at least one of its sites**, and on that client
  only their own sites.
- **Admin sees everything.** A new user sees nothing until assigned.
- **Sales Reps can't create clients or sites; only Admin approves quotes.**

---

## Step 1 — every surface that returns site-derived data

"Session" = the cookie session client (runs as the signed-in user, so RLS applies). "Service" =
the service-role client (bypasses RLS). The inventory found **no in-scope table read from the
browser client** (it only reads the user's own profile and permissions).

| Surface | Read path (main entry) | Client | Who could see it before | Under scope |
|---|---|---|---|---|
| Clients list | `getClients` via `clients/page`, `listClientsAction` | Session | **Anyone signed in (no gate)** | Clients with ≥1 visible site |
| Client detail + its site list | `getClientById` → `getSitesByClient`, `getContactsByClient` | Session | Anyone (no gate) | Only if visible; only visible sites; site-less contacts with the client |
| Sites list / detail | `listSites`, `getSiteById` | Session | Anyone (no gate) | Visible sites only |
| Contacts | `getContactsBySite`, `getContactsByClient` | Session | Anyone | Site contacts of visible sites; site-less contacts of visible clients |
| Quotes list / detail / builder store | `listQuotes`, `getQuoteById`, `listQuotesForSite/Client` | Session | quotes:view (list page had **no gate**) | Quotes on visible sites; **site-less quotes Admin-only** |
| Quote save / approve | `upsertQuoteAction` | Session | **Anyone signed in, no gate at all; could set Approved** | Gated create/edit; **Approved = Admin only**; write limited to visible sites |
| Projects + jobs, tasks, labour, site logs, deficiencies, commissioning, assignments, warranties, bonds, cost centres, line items, sub agreements, margin snapshots | `lib/api/projects.ts`, `job-*.ts`, `labour.ts`, `site-logs.ts`, `commissioning.ts`, … | Session | projects:view (several pages **ungated**) | Projects on visible sites, and everything under them |
| Service contracts (+ lines, invoices, credits, late fees) | `listServiceContracts`, `getServiceContract`, … | Session | clients:view | Contracts on visible sites; site-less contracts Admin-only |
| Invoices (+ lines, payments, deposits, holdback) | `listInvoices`, `getInvoiceById`, `financials.ts`, `ar-aging.ts`, `deposits.ts`, `holdback.ts` | Session | **Anyone (invoice reads ungated)** / financials:view | Invoices on a visible site or project; invoices with neither Admin-only |
| Devices + floors | `listDevices`, `getDevice`, `listAllFloors`, `loadDeviceOptions` | Session | projects:view | Visible sites only |
| Scheduling + dispatch | `listScheduleJobs`, `getDispatchBoard`, `schedule.ts`, `gantt.ts`, `resources.ts` | Session | scheduling:view | Jobs on visible sites/projects; client-linked jobs with neither Admin-only; internal (no client/site/project) unchanged |
| Purchase orders / vendor bills | `getPurchaseOrders`, vendor-bill reads | Session | inventory / financials | Project- or site-linked rows only when visible; unlinked rows unchanged (not site data) |
| Attachments + job folders | `listAttachments`, `attachment-folders.ts`, `getSignedDownloadUrlAction` | Session (+ service signing) | **Anyone (no gate)** | Only when the host record is visible; folders on visible sites |
| Global search | `searchClientsAction` → `getClients`; quotes via the quote store; serial lookup | Session | **Anyone (no gate)** | Same rows as the lists (RLS) |
| Dashboard KPIs + widgets (counts, sums, lists) | `lib/api/dashboard.ts`, `financials.ts`, `wip.ts`, `project-pnl.ts`, `dispatch-board.ts` | Session | dashboard:view + per-widget gates | Every count/sum/list computed over visible rows only (RLS) |
| Dashboard balance trend (stored totals) | `getBalanceHistory` on `balance_snapshots` | Session (written by Service cron) | financials:view | **Admin only.** These are stored business-wide totals that can't be filtered after the fact |
| Activity feed, per-entity tabs, per-user page, dashboard recent activity, activity CSV | `listActivityFeed`, `listActivityPage`, `activityUserSummary`, `getRecentActivity`, `exportActivityFeedAction` | Session | Signed in + entity-type gate | A row shows only if its **record and its roll-up parent are both visible** (see 2b) |
| Reports (interactive) + their CSV/XLSX/PDF exports | `buildReportDataset` via report actions | Session | Per-report gate | Built over visible rows (RLS) |
| **Scheduled report delivery (REP-5)** | `runScheduledReports` → `runUnattended(admin)` | **Service** | Owner + recipients with the report gate | **Delivered only when the owner and the recipient are Admins**; a scoped recipient is skipped with a recorded reason (see 2d) |
| Financial CSVs (AR/AP aging, HST, P&L, T5018, WIP) | `financials/actions.ts`, `wip-actions.ts` | Session | financials gates | Visible rows only (RLS) |
| Server PDFs (quote, commissioning cert, PO, work order) | `renderQuotePdf`, `getCommissioningPdfUrl`, PO / work-order actions | Session read then Service render/sign | Module gates | The record is read through the session first, so an invisible record isn't found |
| Quote portal `/q/[token]` | `getPortalByToken` | Service | Token holder (external client) | Unchanged (token-scoped, not a staff surface) |
| Client invite `/invite/[token]` | `getInvitationByToken` | Service | Token holder | Unchanged; `client_invitations` staff reads become Admin-only (it was already Admin-gated in the app) |
| Breadcrumbs, notifications | `resolveProjectCrumbAction`, `resolveQuoteCrumbAction`; `listMyNotifications` | Session | Breadcrumbs **ungated**; notifications own-only | Breadcrumbs resolve only visible records; notifications unchanged (own rows, quote number only) |
| Site portal | — | — | Doesn't exist yet | — |

---

## Step 2 — decisions

### 2a. Storage
New table **`site_assignments`**: one row per grant, `site_id` plus **exactly one** of `user_id`
(a profile) or `role` (a role name, text). Unique per (site, user) and per (site, role); a CHECK
enforces "exactly one principal". The empty `roles` / `user_role_assignments` tables from the
earlier permissions design aren't reused. They model a different thing (role membership) and have
never held data.

### 2b. Resolution — one place
The resolver is the SQL function **`nx_visible_site_ids()`**: sites assigned to `auth.uid()` plus
sites assigned to that user's `profiles.role`. Every check derives from it:

- `nx_can_see_site`
- `nx_can_see_client`: the user holds ≥1 of the client's sites.
- `nx_can_see_project`
- `nx_can_see_quote`
- `nx_can_see_entity(type, id)`: for the polymorphic activity_log and attachments.

Admin (`is_admin()`) short-circuits all of them. The app's TypeScript resolver
(`lib/scope/visibility.ts`) calls the same SQL function; it never re-implements the rule. So
there is one definition.

**Activity roll-up (AUD-1).** A row is visible only if its **own record** *and* its **roll-up
parent** are both visible. A site's event rolls up to its client. A rep on that client sees the
event only if they hold *that* site, because the site check fails for anyone else's site.

A record that has since been deleted can't be resolved, so its site-derived events are hidden
from scoped users (fail closed). Admin still sees them.

Non-site types are visible as before, subject to the existing module gates:

- inventory, products, vendors, subcontractors and their documents;
- RMAs, pickup slips and stock movements;
- saved reports and themes.

An **unknown** type is hidden from scoped users (fail closed), so a future record type must be
added to the function deliberately.

### 2c. Records with no site
Checked against live data. **7 of 9 quotes have no site** (`quotes.site_id` NULL; all 9 have a
client), and **4 of 5 contacts** have none.

| Record | Rule |
|---|---|
| Quote, project, service contract, schedule job tied to a client, or invoice with no site (and, for invoices, no project) | **Admin-only (fail closed).** It's work for some site of that client, and we can't know which |
| New quotes by non-admins | Must name a site the user holds; the RLS write check enforces it |
| Contact with no site | A client-level person (e.g. their AP clerk). **Visible to anyone who can see that client.** It belongs to the client, not to another site |
| Attachment | Follows its host record. A folder follows its site |
| Purchase order / vendor bill / sub agreement with no project or site | Not site data; visibility unchanged |

Jay's 7 site-less quotes stay visible to him (Admin) and are listed in the PR so he can give them
sites before a rep needs them.

### 2d. Enforcement layer — RLS, plus the service-role paths
**RLS is where this must live.** The data layer alone can't be the boundary:

- The rep's browser holds their own Supabase session token.
- `authenticated` can query any table directly through the API.
- Scoping only in `lib/api` would hide rows from the app while leaving them one API call away.
  That's SEC-1's lesson one layer down.

So every site-derived table's `authenticated` policies (SELECT, and the write policies, as
`USING` + `WITH CHECK`) are replaced with the scope predicate. Every session-client read path in
the Step 1 table is then scoped by construction:

- lists, details and pickers;
- search;
- dashboard counts and sums;
- the activity feed and its roll-up;
- reports and exports.

A new read path written later is scoped too, without anyone remembering to.

**RLS alone isn't enough either.** The service-role client bypasses it, so each service-role read
path is handled explicitly:

- **Scheduled reports** run unattended as the service role, and nothing can make that run "as" a
  scoped recipient. Delivery is therefore allowed **only when the owner and the recipient are
  both Admin**. A scoped recipient is skipped, and the skip is recorded on the delivery with the
  reason, never silently. Run-now by the owner goes through the session and is scoped.
- **Stored balance totals** (`balance_snapshots`) are business-wide aggregates, so they're
  Admin-only.
- **Portals** are token-scoped for external clients, so they're unchanged.
- **Attachment signing and PDF rendering** read the record through the session first. An
  invisible record isn't found and nothing is signed.

### 2e. Backfill
Every existing site (6) gets a **user assignment to Jay**. He's Admin, so nothing changes for him.
The explicit rows mean the access screen shows who holds each site from day one.

### 2f. Create rights
- **The permission:** `clients:create` is removed from Sales Rep, in the static matrix and in the
  database row (audited). Site creation uses the same permission.
- **Server gates:** `createClientAction` and `createSiteAction` had **no permission check at all**
  (any signed-in user could create either). They now require `clients:create`, and their
  update/contact siblings require `clients:edit`. RLS also blocks a scoped user inserting a site or
  client they couldn't then see.
- **What the rep sees where the button was:** the New client / New site control is replaced by
  a line saying "Only an Admin can add clients and sites. Ask an Admin to add it and assign you
  its sites." A reason, not a missing button (§2.8).

### 2g. Approval
**A second live hole, wider than "a rep approves their own quote."**

- **The problem:** `upsertQuoteAction` had **no permission check at all**, so any signed-in
  user, View Only included, could edit any quote and set it to Approved through the server. The
  Approve button was hidden by permission, but the server never checked.
- **Now:** saves require `quotes:create` (new) or `quotes:edit` (existing). A transition **to
  Approved requires Admin**, and anything else is refused with "Only an Admin can approve a
  quote."
- **The permission:** `quotes:approve` is removed from Project Manager (static + database row,
  audited), so the matrix matches the rule.
- **Unchanged:** a client accepting through the portal (token) still moves a quote to Approved.
  That's the client's decision, not staff approval.

### Admin screen and audit (§5)
- **Where:** the site detail page gains **"Who can see this site"** (Admin only): grant to a
  user or a role, revoke.
- **Audit:** every grant and revoke writes an `activity_log` row on the site (`site_access`
  change).
- **Empty states (§2.8):**
  - A scoped user with no sites sees a banner on every page: "No sites are assigned to you yet,
    so there's nothing to show here. An Admin can assign you sites from each site's page."
  - A scoped user with sites sees "Showing records for the N sites assigned to you."

### Tables deliberately not in the scoped list
A guard test (`__tests__/scope/scope1-guard.test.ts`) scans every migration for tables that link to
a site, client, project, quote, job, invoice, contract or schedule job. Each one must be scoped
by 0141 or listed here with a reason:

- `site_assignments`: the assignment table itself (own rows or Admin).
- `quote_audit_log`: already Admin-only read since 0038.
- `inventory_stock`: company stock, not site data. `site_id` only marks where a unit is
  allocated, and the joined site name is hidden by the `sites` policy.

The scan found `schedule_audit` still open (`USING (true)`), so it was added to 0141, scoped
through its schedule job.

## Verification
- **Pre-apply dry run on production, rolled back (`supabase/tests/scope1_rls_check.sql`):** 119 of
  120 checks passed. The one miss was a test bug, not the migration: the Admin quote count read 6,
  not 5, because R1's allowed test insert used an id matching the count's filter. The harness ids
  were renamed; the corrected harness has not been rerun yet. The harness creates:
  - two reps on two sites of the same client, a Project Manager holding a site through a role
    grant, and a user with no sites;
  - records on every site.
  It then reads every surface as each user and attempts the writes a rep must not make.
- **Second dry run, rolled back:** the full migration with its existence-check block, after
  `schedule_audit` was added. All checks passed: 6 sites backfilled to Jay, and no open policy left
  on a scoped table. The only non-scoped policies remaining are the two `anon` invite-token policies
  on `client_invitations`, kept by SEC-3. The rollback left no table, function or policy, and the
  matrix stayed at 206 rows.
- **Post-apply (before merge):** rerun the corrected harness in a rolled-back transaction. It has
  125 checks, including 5 for `schedule_audit` that weren't in the first run; all must pass.

