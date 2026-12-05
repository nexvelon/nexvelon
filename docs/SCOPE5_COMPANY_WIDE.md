# SCOPE-5 — a company-wide level for back-office roles

Migration `0149_scope5_company_wide.sql` · branch `feat/scope-5-company-wide` · 2026-12-05

## Step 0

- HEAD before this branch: `dfaeb7f` (SOLD-BY-1, #427), with `cb2ac64` (SCOPE-4, #426) below it.
- Highest migration before this branch: `0148_sold_by_1_attribution.sql`.

## Step 1 findings (before building)

### 1a — where the SCOPE-2 level is resolved, and what reads it

**In the database (what is enforced):** `nx_sees_all_on_sites()` (0143) reads
`records:viewAll` with the app's precedence: an active deny override wins, then an active grant,
then the role baseline. Admin is always true. It is called inside every per-record check:
- `nx_can_see_quote`, `_project`, `_invoice` and `_schedule_job`;
- `nx_project_child_visible`, which covers jobs, tasks, deficiencies and commissioning runs;
- the `quotes`, `projects`, `devices`, `purchase_orders` and `rmas` policies;
- the `device` and `rma` branches of `nx_can_see_entity`.

**In the app (explanation only, never filtering):**
- `lib/scope/visibility.ts` (`getMyScope` → the scope banner);
- `lib/dashboard/breadth-server.ts` (dashboard breadth);
- both read `records:viewAll` through the same resolved permissions.

**Is "all on my sites" genuinely bounded by site assignments? Yes.** Each check is
"site I hold AND (level OR mine)", so the level can only open records on sites the person holds.
A user with no sites sees no quotes, clients, sites, projects, invoices, payments or contracts at
that level. Proven by the dry run's `sites_*` checks.

**One caveat** (pre-existing, SCOPE-2's design, unchanged here): records that have no site at
all are not bounded by sites.
- A purchase order with neither a project nor a site is visible to anyone at "all on my sites".
  The dry run records this as `sites_po = 1`.
- So is every RMA, because RMAs carry no site.

These don't weaken the premise: a back-office user still sees essentially nothing.

### 1b — roles and their level; who holds sites

| Role | Level today | Users | Site assignments |
|---|---|---|---|
| Admin | everything (by role) | 1 | 6 direct (not needed) |
| Sales Rep | own only | 1 | 1 direct |
| Project Manager, Technician, Subcontractor, Accountant, View-only, Warehouse | own only | 0 | none |

Only Admin holds `records:viewAll`. No role has a role-wide site assignment (`site_assignments.role`
is used by 0 rows). **Every role except Admin and Sales Rep holds zero site assignments**, and
those roles have no users yet.

### 1c — per-user as well as per-role?

**Verified: yes, both.** The same cell can be set:
- on the role, in `role_permission_matrix` via `setRoleBaseline`;
- on one person, in `user_permission_overrides` via `setOverride` / `revokeOverride`.

Both write `permission_audit`. Both the app resolver (`mergeEffective`) and the database
(`nx_has_perm`, `nx_sees_all_on_sites`) apply deny > grant > role. Today there are 0 overrides.
Writes are Admin-only in the app (`requireAdmin`) and in the database (0143 policies; the matrix
is select-only for signed-in users).

### 1d — what an Accountant sees today

The Accountant role can open Quotes, Financials, Purchase Orders and Reports, but its level is
own only and it holds no sites:

| | Today (own only, no sites) | At company-wide | Company-wide + contract switch |
|---|---|---|---|
| Quotes (11 in the system) | 0 | all 11 | all 11 |
| Clients (4) / sites (6) | 0 / 0 | 4 / 6 | 4 / 6 |
| Invoices and their payments | 0 (every invoice needs a site they hold) | all | all |
| Purchase orders | only site-less ones they created | all | all |
| Service contracts | only ones they sold or that are shared | **unchanged** | all |
| Reports (built on the above) | empty | company totals | company totals |

The dry run reproduces this with fixtures: an invoice and payment, a project, a site-less PO, two
quotes on different sites and a contract sold by a rep. Today there are 0 invoices, payments,
POs, projects and contracts.

## The model

| Level | Cell | What it reveals |
|---|---|---|
| Own only | (neither) | Records they own or created, on sites they hold. **Default.** |
| All on their sites | `records:viewAll` | Every record on sites they hold. |
| **Company-wide** | `records:viewCompany` | Every record, no site needed. |

The switch **See all service contracts** (`records:viewAllContracts`) is independent of the
level. Company-wide does not reveal contracts; this switch does. Admin is "everything" by role.

### One resolver

`nx_record_level()` returns one of:
- `all` (Admin);
- `company` (`viewCompany` wins over `viewAll`);
- `sites`;
- `own`;
- `none` (signed out or inactive).

`nx_sees_all_on_sites()` is now `level IN (all, company, sites)`, and `nx_sees_company_wide()`
is `level IN (all, company)`.

Every per-record check already began "Admin OR …". It now begins "Admin or company-wide OR …",
so company-wide passes exactly where Admin did, with ownership not narrowing it. That covers 13
functions:
- `nx_can_see_site`, `_client`, `_project`, `_quote`, `_job`, `_commissioning_run`, `_invoice`,
  `_schedule_job`, `_site_log` and `_cost_center`;
- `nx_project_on_my_sites`, `nx_project_child_visible` and `nx_commissioning_run_on_my_sites`.

Every policy and every child record goes through these, so there is no per-module logic.

The exceptions are `nx_can_see_contract` and the three `service_contracts` policies. They take
`nx_sees_all_contracts()` (Admin or the switch) and never the level. `nx_can_see_entity` keeps
`is_admin()` at its top so contract activity also follows the switch.

The app reads the level with `levelFrom()` (`lib/scope/record-level.ts`), the same rule, from the
same resolved cells.

### Setting it

**Users & Permissions → Role baselines → Record visibility**, and the same panel in each
person's permission sheet, replace the `records` grid row.
- Each choice says what it reveals, and the switch says plainly that Company-wide does not
  include service contracts.
- **A role:** own = neither cell, sites = `viewAll`, company = `viewAll` + `viewCompany`, so
  stepping down from company never drops to own by accident.
- **A person:** the choices are "Same as role", own (both denied), sites (`viewAll` granted,
  `viewCompany` denied) and company (both granted). The switch has Same as role / On / Off.
  A reason is required.
- Saving goes through the existing editors, so each changed cell is one `permission_audit` row.

**What changed for nobody:** the migration writes no rows. No role, Admin included, holds
`viewCompany` or `viewAllContracts`, and every non-Admin is still own only.

### Other surfaces

- The scope banner says "Company-wide: …" and whether contracts are included.
- The dashboard treats company-wide as company breadth.
- "Who can see this contract" lists people who see every contract through the switch, and notes
  it on a share row so removing that share is explained.

## Proof

**Database** (`supabase/tests/scope5_company_wide_check.sql`): **72/72** against the live
database with the migration body, in one transaction that is rolled back. It covers:
- an Accountant with no sites sees nothing at own only, and nothing site-bound at "all on my
  sites";
- the same Accountant at company-wide sees every quote, client and site, the invoice and its
  payment, the PO and the project, but not the contract a rep sold, its lines or its activity,
  and can't edit it;
- the switch reveals the contract and its lines, and alone (with the level revoked) still
  reveals only contracts;
- revoking takes each away;
- a second Accountant is unaffected by the first's grant;
- the role baseline widens the role, and a per-person deny beats it;
- the rep at own only is unchanged;
- an Accountant can't grant themselves either cell, per-person or per-role;
- Admin is `all`;
- no role holds a new cell.

**App** (`__tests__/scope/scope5-company-wide.test.ts`, 22 tests):
- the level and choice translation, and the wording;
- the actions called directly: a non-Admin changes nothing; role and person changes go through
  the audited editors with the right cells; a person's change never touches their role; a reason
  is required; Admin targets are refused;
- the banner;
- migration-text guards: one resolver, every site check opened, contracts on the switch only,
  no rows written.

Also extended: `sold-by-1.test.tsx` covers the switch-holders on the contract panel.

## Needs a browser

1. As Jay, open Role baselines → Accountant and read the Record visibility panel. Set
   Company-wide, check the permission history, then set it back.
2. Open one person's permissions and set "Company-wide" with a reason. Check "In effect now",
   then set it back to "Same as role".
3. As an Accountant at company-wide, check:
   - the banner;
   - that quotes, invoices and POs list everything;
   - that a contract sold by a rep is absent;
   - after the switch is turned on for them, that it appears.
4. On a contract page, check that a switch-holder appears under "Sees every contract".
