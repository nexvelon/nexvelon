# SCOPE-2 — own records only (ownership on top of site scope)

**Two rules, both apply.**
- **SCOPE-1 (0141): which sites you hold.**
- **SCOPE-2 (0143): whose record it is.**

A non-Admin sees a record only if it's on a site they hold **and** it's theirs, unless their level is
"all on my sites". Ownership only narrows what site scope allows; it never widens it. A quote you own
on a site you don't hold stays hidden.

## The level (Jay's setting)
`records:viewAll` in the permission matrix:

| Level | Meaning | Who |
|---|---|---|
| **Own only** | Records you own or created, on your sites | Default for every non-Admin role (nobody but Admin holds the cell) |
| **All on my sites** | Every record on your sites, whoever made it | Any role (Role Baselines → `records` · viewAll) or any one person (their Permissions sheet → grant) |
| Admin | Everything | Always |

The database reads the cell in `nx_sees_all_on_sites()`, with the app's precedence: an active deny
override wins, then an active grant, then the role baseline. Changing it needs no code change.
Every change goes through the existing editors, which write `permission_audit` (§5).

**Per-user override: yes, works today.** A grant on one person widens only them; a deny on one person
keeps them own-only on a widened role. Both are proven on the real database.

## Table A — who owns each record type (live schema, 2026-12-04)

| Type | Table | Carries | "Yours" means | Rows today |
|---|---|---|---|---|
| Quote | `quotes` | **Owner** `owner_id`: stamped from the creator, reassignable in the builder. **No separate creator** is stored, so a reassigned quote's original creator is lost | `owner_id` = you | 11 (11/11 set) |
| Project | `projects` | `pm_user_id` (assigned PM) + `created_by` (creator). No sales owner | you're the PM or the creator | 0 |
| **Service contract** | `service_contracts` | **Creator only** (`created_by`). **There is no "sold by" owner.** Jay may need that for renewals and commission | you created it | 0 |
| Invoice | `invoices` | Creator only | you created it, or it's on your project | 0 |
| Purchase order | `purchase_orders` | Creator only | you created it, or it's on your project | 0 |
| Work order (job) | `project_jobs` | Creator only | you created it, or it's on your project | 0 |
| RMA | `rmas` | Creator only (+ a free-text name) | you created it | 0 |
| Deficiency | `job_deficiencies` | Creator + `raised_by`; assignees are techs/subs, not users | you created it, or it's on your project | 0 |
| Task | `job_tasks` | Creator; assignees are techs/subs | you created it, or it's on your project | 0 |
| Device | `devices` | Creator only | you created it | 0 |
| Commissioning run | `commissioning_runs` | Creator only | you created it, or it's on your project | 0 |
| **Commissioning item** | `commissioning_items` | **Neither** | **STOPPED**: no ownership rule; it stays site-scoped only, as under SCOPE-1 | 0 |
| Schedule job | `schedule_jobs` | Creator only | you created it, or it's on your project; internal jobs (no client, site or project) unchanged | 0 |
| Activity | `activity_log` | Actor | follows its record: you see activity on records you can see | 98 |
| Documents | `attachments` | `uploaded_by` (4/5 set) | follows its record | 5 |

"Own only" is defined as **"records this user owns or created"**, so creator-only types qualify
without inventing an owner. Every create path in `lib/api` stamps `created_by`. **No column was
added and no owner was backfilled**: every table except quotes, activity and documents is empty,
and the 11 quotes already carry their owner.

**Stopped: commissioning items.** They carry no person at all. The obvious fix is for an item to
follow its run, but that's a decision for Jay, not a guess, so items keep SCOPE-1's site-only rule
for now.

**Service contracts:** the rule uses the creator. A real "sold by" owner, so a contract can be sold
by one rep and entered by another, is a schema change for Jay to decide.

## Table B — every surface, and what it returns now

**How this works:** every staff surface reads through the signed-in user's session (SCOPE-1's
inventory: `docs/SCOPE1_SITE_VISIBILITY.md` Step 1). So the database rule applies to all of them at
once: lists, detail pages, pickers, global search, breadcrumbs, counts, dashboard tiles,
interactive reports and every CSV/XLSX/PDF export. Nothing has to remember it, and nothing can
query around it with the user's own login.

| Surface | Before (after SCOPE-1) | Own only (now) |
|---|---|---|
| Quotes list / detail / builder / search / breadcrumb | All quotes on my sites | My quotes on my sites |
| Quote portal sends, recipients, acceptances, email log | Follow the quote | Follow the quote |
| Service contracts list / detail (+ lines, invoices, credits, fees) | All contracts on my sites | Contracts I created |
| Projects list / detail (+ cost centres, deposits, bonds, warranties, milestones, baselines, holdbacks, margin snapshots, site logs, labour, sub agreements, vendor bills) | All on my sites | Projects I manage or created, and everything under them |
| Work orders (jobs) + job lines | All on my sites | Jobs I created or on my projects |
| Tasks, deficiencies | All on my sites | Created by me, or on my projects |
| Commissioning runs | All on my sites | Created by me, or on my projects |
| Commissioning items | All on my sites | **Unchanged (stopped: no owner)** |
| Invoices (+ lines, payments, deposit applications) | On my sites/projects | Created by me, or on my projects |
| AR aging, financial CSVs, WIP, P&L, HST | Built over visible invoices/projects | Built over my visible invoices/projects (RLS) |
| Purchase orders | Site/project-linked on my sites; unlinked visible to all | Created by me, or on my projects (unlinked included) |
| RMAs (+ lines) | **Everyone, no scope at all** | Created by me |
| Devices | On my sites | Created by me |
| Schedule / dispatch board / assignments / schedule audit | On my sites | Created by me or on my projects; internal jobs unchanged |
| Documents (attachments) + signed downloads | Follow their record | Follow their record |
| Activity: feed, entity tabs, per-user page, CSV export | Record + roll-up parent visible | Same rule, now including ownership |
| Global search | RLS | RLS, own only |
| Reports (interactive) + exports | RLS | RLS, own only |
| Scheduled reports | Admin-only (SCOPE-1) | Unchanged (Admin-only) |
| **Dashboard** | DASH-1: own figures unless `dashboard:viewAll` | **Same, but keyed on `records:viewAll`**, so the lists and the dashboard can't disagree. Company-wide financial tiles, trend, top clients, inventory and utilization stay **hidden** at own; open quotes, quotes by status, active projects, activity and project alerts are own figures |
| Notification bell | Own rows | Unchanged |
| The line above every page | "Showing records for the N sites assigned to you." | **"Only your own records are shown. Showing records you own or created, on the N sites assigned to you."** It sits above every list, so an empty list always has its reason |

## Also fixed: anyone could grant themselves any permission
`user_permission_overrides` and `user_grants` had write policies of `USING (true) WITH CHECK (true)`.
Any signed-in user could insert a "granted" override for themselves through the API with their own
login, and the app honours overrides everywhere. That includes this chunk's level. Writes are now
Admin-only, and reads are your own rows or Admin. Both tables are empty, so nothing changes for
anyone. The harness proves a rep can no longer insert either.

## Verification
`supabase/tests/scope2_ownership_check.sql` was run on production with 0143 inside a rolled-back
transaction: **165 / 165 pass**.
- **Fixture:** R1 and R2 share site S1, each owning one of every type; N1 holds S1 and owns nothing;
  Q-S2 is R1's quote on a site no rep holds.
- **Own only:** each rep sees only their own records, of all 16 types. Quote totals are exactly
  150 (R1: 100 + 50) and 1000 (R2). N1 sees nothing.
- **Role switched to all on my sites:** R1, R2 and N1 see the identical set, which never includes
  Q-S2.
- **Per person:** a grant widens R1 alone; a deny keeps R2 own-only on a widened role.
- **Admin:** unchanged, and sees Q-S2.
- **Writes:** R1 can't create a quote owned by R2 or update R2's quote, but can create their own.
  R1 can't insert a permission override or grant for themselves.
- **Commissioning items:** site-only at every level (stopped).
