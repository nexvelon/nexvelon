# PERM-GRANULAR-1 — the permission surface, mapped

Status: **STOPPED at Step 1.** 1a came back "scope is evaluated independently of the
module permission", which the brief says makes the Warehouse setup unsafe. Nothing was
built for Steps 2–3, and no permission row was written.

**Afterwards, with Jay's go-ahead, the two urgent holes (U1, U2 below) were fixed:**
- **U1:** migration `0150` revokes the hard-delete functions from signed-in users; applied
  live and verified.
- **U2:** the /quotes page now redacts through `redactQuotesForCaller`. The client and site
  pages were checked and were already safe: they receive a trimmed `QuoteListItem` with no
  cost, margin or notes.

Fresh fetch: HEAD `e9ab77e` (SCOPE-5, #428, is in). Highest migration `0149_scope5_company_wide.sql`.
Live permission tables (unchanged by this chunk): `role_permission_matrix` 306 rows,
`user_permission_overrides` 0, `permission_audit` 108.

Sources: the code at `e9ab77e`, and the live database (policies, function bodies,
grants, matrix) on project `qtznaisrrcqvtggzghil`. Line numbers are at `e9ab77e`.

---

## 1a. Does the module permission gate before the scope level? — **Now yes (migration 0151).**

> **Update — fixed by migration `0151_module_gate_before_scope.sql`** (applied live). Each
> module's records and their child tables require `<module>:view` in the database as well as
> scope. Clients, sites and contacts are deliberately not gated (other modules show them as
> context).
> - **Re-check, live:** the same Warehouse user (quotes:view denied, company-wide) now reads
>   **0 of 11** quotes; with the switch on, 11 of 11.
> - **Proof:** `supabase/tests/perm_granular_1_module_gate_check.sql` — denying each module
>   hides exactly that module and nothing else (151 checks).
> - **Live users:** every user's visible rows were identical before and after, except one
>   project-less vendor bill (a test fixture). The Sales Rep could read it only because that
>   table was open to every signed-in user.
>
> What follows is the finding as it stood before the fix.

### Before 0151: **No.**

**In the app:** yes. Every page sits behind `ModuleGate` (`resource:view`), and every
server action calls `requireModule(resource)` before it reads.

**In the database:** no. The `SELECT` policies test scope only. None of them calls
`nx_has_perm('<module>','view')`:

```
quotes_scope_select   : nx_can_see_site(site_id) AND (nx_sees_all_on_sites() OR owner_id = auth.uid())
projects_scope_select : nx_can_see_site(site_id) AND (nx_sees_all_on_sites() OR pm_user_id = auth.uid() OR created_by = auth.uid())
nx_can_see_site(s)    : nx_sees_company_wide() OR s IN nx_visible_site_ids()
```

The same holds for every other table outside clients, sites and service contracts. The
browser holds an ordinary signed-in Supabase session, and the anon key is public. So
anyone signed in can query the REST API directly and get every row their **scope**
allows, whatever their **module** permissions say.

**Proof:** run live inside a transaction, then rolled back; nothing remains. A Warehouse
user had a **deny** override on `quotes:view` and a grant of `records:viewCompany`:

```
quotes:view = false   level = company   quotes visible = 11 of 11
```

So "Warehouse at company-wide, quotes off" would hide the Quotes module and still let
Warehouse read every quote, including the `quotes.data` blob with cost and margin. The
same applies to Accountant and anything else given company-wide. **Per the brief, the
chunk stops here.**

### What would make it safe (item 1 done in 0151; item 2 still open)

1. **Module gate in the database.** Add `nx_has_perm('<module>','view')` to each module's
   `SELECT` policies and to the per-record checks its child tables use:
   - `nx_can_see_quote` → `quotes`
   - `nx_can_see_project` / `nx_project_child_visible` / `nx_can_see_job` → `projects`
   - `nx_can_see_invoice` → `financials`
   - POs → `purchaseOrders`, RMAs → `rmas`, devices → `devices`, schedule jobs → `scheduling`

   Two cases need a decision first:
   - **Cross-module reads** (a project page showing its quote, the dashboard counting
     quotes) would then need either the module permission or a narrow, explicit
     exception.
   - **`nx_can_see_entity`** (attachments, activity) inherits whichever answer is chosen.
2. **Field protection in the database.** Any financial field must also be unreadable
   directly, not just redacted in server actions. Today `quotes.data`, `job_line_items`
   (cost), `labour_entries`, `margin_snapshots` and `techs.default_cost_rate` can all be
   read straight from the API (see 1d).

After 1 and 2, Steps 2–3 of the brief can proceed as written.

---

## Two urgent findings outside the brief's questions (verified live)

| # | Finding | Evidence | Fix |
|---|---|---|---|
| U1 | **Any signed-in user can permanently delete any client or site.** `hard_delete_client(uuid)` and `hard_delete_site(uuid)` are `SECURITY DEFINER`, executable by `authenticated` (re-granted by the 0138 loop), and check nothing about the caller. | `has_function_privilege('authenticated', …) = true`; the function bodies contain neither `is_admin` nor `auth.uid` | `REVOKE EXECUTE … FROM authenticated`. The app only calls them through the service-role client after its own Admin check, so nothing breaks. |
| U2 | **The Quotes list sends unredacted quotes to the browser.** `app/(app)/quotes/page.tsx:31` passes `listQuotes()` to the client `QuotesView` without `redactQuote`. Every line's cost, margin, lot costs and internal notes go to Sales Reps (no `viewMargin`). | read at `e9ab77e` | Redact in the page with `resolveFieldGates()` + `redactQuote`, the same as `listQuotesAction`. |

Also found: the dashboard's "active contract value" (`lib/api/dashboard.ts:124`) selects
`projects.contract_value`, which **does not exist**. The value lives on
`project_jobs` / `project_cost_centers`, so that tile errors.

---

## How the system works today (applies to every resource)

- **Grantable cells:** 18 resources × 11 grid actions = 198, plus `records:viewCompany`
  and `records:viewAllContracts` = **200**. Any of them can be set per role (matrix) and
  per person (override: granted/denied, audited).
- **Cells actually checked somewhere: 42** (listed below). **158 grantable cells do
  nothing**: ticking them in the grid changes no behaviour.
- **Per-user is real wherever enforcement goes through `can()` / `requireModule` /
  `nx_has_perm`.** It is **not** honoured where code uses:
  - `requireAdmin` or a raw `role === "Admin"` check: all of Users & Permissions, every
    Settings write, quote approve and delete, hard deletes, bulk client import, PO reopen;
  - the static `hasPermission(role, …)`, which ignores overrides: `projects/[id]/page.tsx`,
    the job page, the project schedule page, `quotes/new`, the dashboard widget list, the
    scheduling page, the activity feed filter (`lib/activity-access.ts`), and
    `reports/duplicate-quote-numbers`;
  - `lib/reports/access.ts holds()`, which needs the cell in BOTH the role matrix and the
    effective set, so a grant override can never widen report access.
- **Database writes:** only clients and sites (insert), service contracts (insert, update,
  delete) and the permission/grant tables check `nx_has_perm`. Everything else is either:
  - **"may write what you can see"**: `FOR ALL` with the same predicate as `SELECT`; or
  - **`USING (true)`**, which lets any signed-in user write any row.

  So server-action checks are the only barrier, and a direct REST call bypasses them.
- **Per-record sharing exists for sites, clients and service contracts only**
  (`site_assignments`, `client_assignments`, `service_contract_assignments`). Only an Admin
  may grant. Everything else inherits from site, project or ownership.
- **Per-field redaction exists for:**
  - quotes (`redactQuote`: `viewMargin` → line cost and margin; `viewInternal` → internal
    notes and labour tech names);
  - inventory cost (`inventory:viewCost`);
  - vendor banking reveal (`financials:view`);
  - project money summaries (rollup / WIP / performance / P&L), which borrow
    `financials:edit` rather than a project cell.

### The 42 cells checked today

| Resource | Checked |
|---|---|
| dashboard | view |
| quotes | view, create, edit, convert *(service-contract conversion only)*, viewMargin, viewInternal |
| projects | view, create, edit, delete *(device removal only)* |
| clients | view, create, edit, delete |
| sites | create |
| inventory | view, create, edit, delete, viewCost |
| subcontractors | view, create, edit, delete |
| scheduling | view, edit |
| financials | view, edit |
| reports | view, create *(= may send to others)* |
| settings | view *(page gate)*, manage *(org theme and layout)* |
| users | view *(page gate only; every action is `requireAdmin`)* |
| devices, vendors, purchaseOrders, rmas, activity | view *(module gate)* |
| records | viewAll, viewCompany, viewAllContracts |

---

## The map, resource by resource

Key:
- **Own cells** = actions with their own permission today.
- **Bundled** = distinct operations behind ONE cell, so granting one grants the other.
- **Missing** = UI operations with no permission of their own (a borrowed or wrong cell,
  view only, or a hard-coded Admin check).
- *Per-user*: "yes" means every cell named in the row can be overridden for one person,
  except the noted exceptions.

### Dashboard
| | |
|---|---|
| Own cells | `dashboard:view` |
| Bundled | the layout save rides on `dashboard:view`; the org default layout uses `settings:manage` |
| Missing | none of its own. The tiles are gated by the owning module's cells (financials view/edit, projects, quotes, inventory). |
| Per-user | yes for the data. The widget list (`dashboard/page.tsx:33`) uses the static role, so overrides are ignored there. |
| Per-record | n/a |
| Per-field | financial tiles: `financials:view` / `edit`; inventory value: `inventory:viewCost`; financial tiles are dropped at "own only" |
| Scope | yes, through the underlying tables. **Bug:** the contract-value tile reads a column that doesn't exist. |

### Quotes
| | |
|---|---|
| Own cells | view, create, edit, convert *(service-contract only)*, viewMargin, viewInternal |
| Bundled | **edit = save = send to client (`sendQuotePortalAction`) = reject / close / revise / mark sent = change number = change date** (all through `upsertQuoteAction` or `quotes:edit`); **create = duplicate = mint number** |
| Missing | **approve**: raw `role === "Admin"` (`actions.ts:306`), `quotes:approve` never checked. **delete**: `requireAdmin`, `quotes:delete` never checked. **convert to project**: gated by `projects:create` only (`projects/actions.ts:148`). **convert to change order**: `projects:edit` only (`:248`). Neither re-reads the quote or checks it is Approved, and both trust browser-sent money. **export / print / PDF**: built in the browser from `quotes:view`. **audit-log delete**: `requireAdmin`. `quotes:viewCost` is unused. |
| Per-user | yes for view, create, edit, convert, viewMargin and viewInternal. **No** for approve and delete (role-hard-coded). |
| Per-record | **no** (visible by site + owner) |
| Per-field | `viewMargin` → line unitCost, margin, lot unitCost; `viewInternal` → internal notes, labour tech name. **Bypassed by:** the /quotes page (U2); direct reads of `quotes.data`; conversion copying real cost into `job_line_items` (readable with `projects:view`). |
| Scope | site (SCOPE-1) ✓ owner (SCOPE-2) ✓ company-wide (SCOPE-5) ✓. **The module permission is not in the database (1a).** DB write = visibility, so a direct update can set `status='Approved'` or delete. |

### Projects (and jobs, cost centers, line items, tasks, deficiencies, commissioning, warranties/bonds, site logs, assignments, schedule, folders)
| | |
|---|---|
| Own cells | view, create, edit, delete *(device removal only)* |
| Bundled | **edit = every write and every delete** across the project: cost centers, change orders, line items, tasks, deficiencies, commissioning items, warranties/bonds, site logs, crew assignments, milestones and dependencies, folders. Also **edit = change contract value / job contract value = status change = move to another site = commissioning sign-off**. **create = create from quote = promote change order.** |
| Missing | **delete** (everything except devices uses edit); **approve / sign-off** (commissioning sign-off is edit); **view financials**: borrows `financials:edit`. `projects:viewCost`, `viewMargin` and `viewInternal` exist in the grid but are **unused**. **Labour cost entries** are readable with `projects:view` (`labour-actions.ts:64`); writes use `financials:edit`. **Cost codes and snapshots** use `financials:edit`. **Folder move / rename / delete** accept any attachment id (`folder-actions.ts:203/225/247`). |
| Per-user | yes (cells via `can()`), but the project page and job page decide what to show with the static role (`projects/[id]/page.tsx:33-38`, `jobs/[jobId]/page.tsx:66-68`), so overrides are ignored there |
| Per-record | **no** (site + PM + creator) |
| Per-field | rollup / WIP / performance / P&L blank cost legs without `financials:edit`, with gaps; see 1c and 1d |
| Scope | site ✓ owner (PM / creator) ✓ company-wide ✓. Module permission not in the database. Every child-table write is visibility-only; `techs`, `cost_codes` and `schedule_baseline_tasks` are `USING (true)`. |

### Clients (and contacts)
| | |
|---|---|
| Own cells | view, create, edit, delete |
| Bundled | **edit = add contact = edit contact**; **delete = soft delete client = delete contact** |
| Missing | **hard delete**: raw `role === "Admin"` (no Active check), service role. **Bulk import**: raw Admin. **Invite, tier, approve pending client**: `requireAdmin`. **Share**: `requireAdmin`. Creating a Guardian-opco client needs a raw Admin role. |
| Per-user | yes for the four cells; no for hard delete, import, invite, share |
| Per-record | **yes**: `client_assignments` (Admin grants), plus auto-grant to the creator |
| Per-field | none |
| Scope | `nx_can_see_client` (company-wide OR a site under it OR a client grant). DB: insert checks `clients:create` ✓; **update checks visibility only, `clients:edit` is not enforced**; delete is a soft-delete UPDATE, so `clients:delete` is not enforced in the DB. **Contacts have no DELETE policy**, so `deleteContactAction` probably deletes nothing (not verified in the browser). **U1: the hard-delete RPC is open to every signed-in user.** |

### Sites
| | |
|---|---|
| Own cells | `sites:create` |
| Bundled | **edit site = `clients:edit`**, **delete site = `clients:delete`**, **view site = `clients:view`** (the module is `clients`) |
| Missing | **sites:view / edit / delete** of its own; **hard delete**: raw Admin; **share**: `requireAdmin` |
| Per-user | yes for create and the borrowed client cells |
| Per-record | **yes**: `site_assignments` (Admin grants), plus auto-grant to the creator |
| Per-field | none |
| Scope | `nx_can_see_site` ✓ company-wide ✓. DB insert checks `sites:create` ✓; update is visibility only. |

### Service contracts
| | |
|---|---|
| Own cells | **none**. View = `clients:view` (module); all writes = `financials:edit`; plus `records:viewAllContracts` for breadth |
| Bundled | **`financials:edit` = create = edit lines = set status = run billing now = issue invoice = approve late fee = waive late fee = preview / cancel**, and also every other financial write in the app. Convert from a quote = `quotes:convert` AND `financials:edit`. |
| Missing | a `contracts` resource with view / create / edit / cancel / bill / approve-late-fee; **credits** are listed at `clients:view` without `financials:view` |
| Per-user | yes (borrowed cells); share is `requireAdmin` |
| Per-record | **yes**: `service_contract_assignments` (Admin), plus the seller (`sold_by`) |
| Per-field | none (revenue only) |
| Scope | **separate by design**: `nx_sees_all_contracts()` OR seller OR share; not site scope, not company-wide. DB: update and delete check `financials:edit` ✓. **The `nx_create_service_contract` RPC also accepts `quotes:convert`, so a quote-converter can create contracts directly.** Child tables (lines, invoices, credits, late fees) are visibility-only writes. |

### Devices
| | |
|---|---|
| Own cells | `devices:view` (module gate) |
| Bundled | **view also needs `projects:view`**; **create = edit = save floor = import = `projects:edit`**; remove = `projects:delete` |
| Missing | `devices:create / edit / delete`: exist in the grid, **never checked** |
| Per-user | yes (borrowed) |
| Per-record | no (site) |
| Per-field | none (no money) |
| Scope | site ✓ owner ✓ company-wide ✓. DB write: visibility only; `device_types` is `USING (true)`. |

### Scheduling (dispatch, bookings, techs' certs / hours / absences)
| | |
|---|---|
| Own cells | view, edit |
| Bundled | **edit = create job = delete job = assign / move / cancel / complete booking = approve or decline absence = request absence = set working hours = cert create / edit / delete** |
| Missing | `scheduling:create`, `delete`, `approve` and **`viewAll`**: in the grid, **never checked server-side** (the page reads `viewAll` from the static role). Booking → labour conversion uses `financials:edit`. A Technician can't request their own absence (needs edit). |
| Per-user | yes for view / edit; the page uses the static role |
| Per-record | no |
| Per-field | **none**. `techs.default_cost_rate` is returned to anyone with `scheduling:view` (and `listTechsAction` to anyone signed in). |
| Scope | `nx_can_see_schedule_job` (site / project + owner, company-wide ✓; unlinked jobs visible to all). `tech_certifications`, `tech_working_hours` and `tech_absences` are `USING (true)`. |
| Work orders | there is **no field-service work-order entity**. "Work order" in the app = a **subcontractor agreement** (`sub_agreements`, SUB-5), under Subcontractors. |

### Subcontractors (roster, compliance documents, agreements / work orders)
| | |
|---|---|
| Own cells | view, create, edit, delete |
| Bundled | **edit = link vendor = compliance-doc create / update / delete = agreement create / update / issue (emails the PDF) / status (cancel)** |
| Missing | **approve / issue** of a work order (it's edit); compliance-doc delete |
| Per-user | yes |
| Per-record | no |
| Per-field | **none**. `agreed_value` is visible to anyone with `subcontractors:view` (Technicians hold it). |
| Scope | none on the roster (`USING (true)`); agreements follow the project |

### Inventory (products, stock, lots, movements, counts, pickup slips)
| | |
|---|---|
| Own cells | view, create, edit, delete, viewCost |
| Bundled | **edit = receive = adjust quantity = transfer = mark delivered / installed / lost / returned / consumed = commit stock to a quote = pickup slip create and sign = count enter = count apply = count cancel**; **create = import**; **delete = delete stock unit = *add manual stock* (`actions.ts:493`) = reverse a whole PO receipt (`:514`)** |
| Missing | **approve a count** (`inventory:approve` unused; applying a count adjusts stock at edit); **adjust** as its own cell; **transfer**; **receive** (lives here, not on POs). Pickup-slip and RMA PDF **render writes a file at view**. Stock locations, categories, manufacturers and vocab: `requireAdmin`. |
| Per-user | yes; vocab etc. no |
| Per-record | no |
| Per-field | `viewCost`: product cost, avg cost, lot unit_cost, PO history, report value. **Leaks:** count lines' `unit_cost_snapshot` and `net_variance_value` at `inventory:view`; RMA `unit_cost` at `rmas:view`. |
| Scope | **none** (global, site-less, by design). Every inventory table is `USING (true)` for writes. |

### Vendors
| | |
|---|---|
| Own cells | `vendors:view` (module gate) |
| Bundled | **create = `inventory:create`, edit = `inventory:edit`, delete = `inventory:delete`**; reveal banking = `financials:view` |
| Missing | `vendors:create / edit / delete`: never checked. **Setting or overwriting the bank account number needs only `inventory:create/edit`**, no financial cell. |
| Per-user | yes (borrowed) |
| Per-record | no |
| Per-field | banking: never in bulk payloads; single-record reveal at `financials:view`, logged to activity (SEC-2). Spend metrics at `financials:view`. |
| Scope | global. DB `vendors_write_authenticated` is `USING (true)`; the ciphertext is readable directly, the key is server-only. |

### Purchase orders
| | |
|---|---|
| Own cells | `purchaseOrders:view` (module gate) |
| Bundled | **`inventory:edit` = edit = issue / send to vendor (email) = cancel = close = receive = reopen**; create = `inventory:create`; delete = `inventory:delete` (received POs too) |
| Missing | `purchaseOrders:create / edit / delete / approve`: never checked. **No approve step exists** (draft → issued). **Receive** has no own cell. **Reopen**: raw `role === "Admin"`. |
| Per-user | yes (borrowed); not reopen |
| Per-record | no |
| Per-field | `inventory:viewCost`: list total; detail and PDF need `viewCost` outright |
| Scope | site / project + owner ✓, company-wide ✓; **site-less POs** visible to anyone at "all on my sites" (SCOPE-2 behaviour). **`purchase_order_lines` is `USING (true)` for read and write.** |

### Returns / RMAs
| | |
|---|---|
| Own cells | `rmas:view` (module gate) |
| Bundled | **`inventory:edit` = create = send to vendor (email) = mark shipped = mark credited (writes credit amount, retires stock) = close = cancel** |
| Missing | `rmas:create / edit / delete`: never checked; **credit** has no own cell |
| Per-user | yes (borrowed) |
| Per-record | no |
| Per-field | **none**: `unit_cost`, line totals and `total_value` go out at `rmas:view` |
| Scope | **site-less**: ownership only (all at "all on my sites", else creator) |

### Invoices & payments
| | |
|---|---|
| Own cells | none of its own. View = `financials:view`; every write = `financials:edit` |
| Bundled | **`financials:edit` = create = edit lines = tax / holdback rate = issue (send) = void / re-open = record payment = delete payment** |
| Missing | **void**, **record payment**, **send** as separate cells; `financials:delete` and `financials:approve` unused. No credit notes, no invoice delete, no server export. |
| Per-user | yes |
| Per-record | no (inherits site / project) |
| Per-field | none on invoices; billable materials' lot cost at `inventory:viewCost` |
| Scope | `nx_can_see_invoice`: company-wide ✓, site / project + owner. **DB writes don't check `financials:edit`**: anyone who can see an invoice can void it or add / delete payments directly. |

### Financials (revenue, AR/AP, deposits, bills, holdback, HST, P&L, T5018, WIP portfolio)
| | |
|---|---|
| Own cells | view, edit |
| Bundled | **`financials:edit` = "may see cost and margin" = every money-moving write** (deposits record / apply / delete, bills create / void / pay, holdback release, HST / ITC / T5018 reports, P&L, WIP portfolio, contract writes, labour entries, cost codes) |
| Missing | **view cost / P&L** as its own cell (currently edit); **approve**; **void bill**, **pay bill**, **release holdback** as separate cells |
| Per-user | yes |
| Per-record | no |
| Per-field | P&L / summary cost legs at `financials:edit`; bill tax amounts **not** gated at view |
| Scope | deposits and holdbacks follow the project ✓; **bills with no project are global**; **`bill_payments` is `USING (true)`** |

### Reports
| | |
|---|---|
| Own cells | view, create *(= send a saved report to others)* |
| Bundled | each report borrows its source cell (financials view / edit, quotes, scheduling, inventory) |
| Missing | edit / delete a saved report: owner or raw Admin; schedule: Admin only |
| Per-user | **partly**: `holds()` needs the cell in the role matrix AND the effective set, so a per-person grant never widens it |
| Per-record | owner-only by app rule; **all five saved-report tables are `USING (true)`** |
| Per-field | inventory cost only |
| Scope | via the source tables |

### Activity
| | |
|---|---|
| Own cells | `activity:view` |
| Bundled | view = export the feed |
| Missing | export as its own cell |
| Per-user | **no** for the feed filter (static role, and a stale map: PO / vendor / RMA → inventory, device → projects); yes for the per-record timeline |
| Per-record | follows `nx_can_see_entity` |
| Per-field | **none**: the project timeline shows child rows with amounts (job contract value changes, bill totals, deposits, holdback) to `projects:view` |
| Scope | ✓ (entity + parent must be visible). **Any user can insert activity rows directly** (only `actor_id = auth.uid()`). |

### Attachments
| | |
|---|---|
| Own cells | none; borrows the parent's view / edit |
| Bundled | **edit = upload = delete** |
| Missing | delete as its own cell. `deleteUploadedObjectAction` (service role) doesn't check the record is visible; any quote-drawing path can be deleted with `quotes:edit`. |
| Per-record | follows the parent |

### Users & Permissions
| | |
|---|---|
| Own cells | `users:view` (page gate only) |
| Bundled | everything is `requireAdmin` |
| Missing | **every action**: invite, suspend, terminate, grants, overrides, role baselines, record level. `users:create / edit / delete / manage` are **dead cells** (ticking them does nothing). |
| Per-user | no (Admin by role) |
| DB | override / grant / matrix writes are Admin-only ✓; **`permission_audit` INSERT is open to any signed-in user** (rows can be forged; they can't be edited or deleted) |

### Settings
| | |
|---|---|
| Own cells | `settings:view` (page gate), `settings:manage` (org theme and layout) |
| Bundled | every write = `requireAdmin` |
| Missing | `settings:edit`: never checked. Reads of company settings are signed-in only. |
| Per-user | no for writes |
| DB | **every settings table is `USING (true)`** (`company_settings`, `app_settings`, `techs`, categories, manufacturers, stock locations, vocab, margin tiers, classifications), and **`settings_audit_log` DELETE is `true`**, so every `requireAdmin` here can be bypassed directly |

### Records level (SCOPE-2/5) and the contract switch
`records:viewAll`, `viewCompany` and `viewAllContracts`: per role and per person, audited,
resolved in the database by `nx_record_level()`. **Not tied to any module permission
(1a).**

---

## 1b. Warehouse and Accountant today (live matrix)

**Warehouse: 17 cells**

| Cell | Controls | Flag |
|---|---|---|
| dashboard:view | Dashboard | |
| activity:view | Activity feed | |
| clients:view | Clients, Sites, **Service Contracts** module | contracts list (own / shared only at the DB) |
| devices:view | Devices (also needs projects:view) | |
| inventory:view, create, edit | Inventory, and **via borrowing: vendors create / edit, every PO write including receive, every RMA write** | |
| inventory:viewCost | unit cost, average cost, lot cost, PO totals, valuation | **💲 financial (cost)** |
| projects:view | Projects (and today **labour cost, line-item cost and budget, tech rates, `materials` cost, job invoices and POs, contract values** — see 1c) | **💲 leaks through projects:view** |
| purchaseOrders:view | PO module (detail / PDF also needs viewCost) | |
| quotes:view | **Quotes module** | **commercially sensitive (Jay's rule says NO)** |
| reports:view | Reports (each report also needs its source cell) | |
| rmas:view | RMAs (with unit cost, unredacted) | 💲 |
| scheduling:view | Scheduling (and tech cost rates) | 💲 via tech rates |
| subcontractors:view | Subcontractor roster and **agreed values** | 💲 |
| vendors:view | Vendors | |
| **financials:view** | **Invoices, Financials module, revenue, AR / AP aging, deposits, holdback status, vendor spend, vendor bank-account reveal (SEC-2), contract recurring revenue, P&L revenue** | **💲💲 the big one: banking reveal + all receivables and payables** |

Records level: **own only** (no `records:*`).

**Accountant: 22 cells**

activity:view, clients:view, dashboard:view, devices:view, **financials:view, create, edit,
approve**, inventory:view, inventory:viewCost, projects:view, purchaseOrders:view,
quotes:view, **quotes:viewInternal, quotes:viewMargin**, reports:view, rmas:view,
scheduling:view, **scheduling:viewAll** *(dead cell)*, settings:view, subcontractors:view,
vendors:view.

Records level: **own only**. Accountant holds no sites, so today it sees essentially
nothing record-level. Contract switch: off.

Reconciling Jay's target table against reality, so Jay can see where the app's shape
differs from his:

| Area | Target WH | Target ACC | Reality |
|---|---|---|---|
| Clients | no | view | One cell, `clients:view`, opens **Clients, Sites AND Service Contracts**. "Sites view, Clients no" for Warehouse **can't be expressed** today. |
| Purchase orders | view + receive | view | **receive is `inventory:edit`**, the same cell as editing / issuing / cancelling POs and editing any inventory. There's no separate receive. |
| Returns / RMA | full | view | RMA writes are `inventory:edit` (fine for WH) |
| Work orders | view | view | no work-order entity; nearest is subcontractor agreements (`subcontractors:view`) |
| Scheduling | view | no | ok |
| Invoices & payments | no | full | one resource, `financials`; "full" = view + edit (+ approve, unused) |
| Vendor banking | no | view | the reveal is `financials:view`; WH loses it with financials:view, ACC keeps it |
| Project financials | NO | view | **no cell exists**; today it's `financials:edit` (rollup / WIP / P&L) and partly ungated (1c) |
| Scope level | company-wide | company-wide | **unsafe until 1a is fixed** |

---

## 1c. Every financial field on a project

Stored (live columns):

| Table.column | Returned by | Gated today? |
|---|---|---|
| `project_jobs.contract_value` | `listJobsForProjectAction`, job page, rollup / WIP / performance (as "contract"), activity timeline | **no** (projects:view) |
| `project_cost_centers.contract_value` | `getProjectByIdAction` → `ProjectDetailView`, job page, rollup per cost center | **no** |
| `job_line_items.unit_cost`, `quoted_unit_cost` | `listJobLineItemsAction`, job page `lineItems` | **no** |
| `job_line_items.unit_price`, `quoted_unit_price`, `discount_pct`, `quoted_discount_pct` | same | **no** (selling price / budget) |
| `labour_entries.cost_rate`, `amount` | `listLabourForProjectAction` | **no** (projects:view) |
| `techs.default_cost_rate` | `listActiveTechsAction`, `listAssignableTechsAction`, scheduling | **no**, and the table is `USING (true)` |
| `margin_snapshots.*` (contract, quoted_cost, estimated_cost, actual_cost, actual_revenue, margin, margin_pct, by_code) | cost-analysis actions | `financials:edit` in the app; **readable directly** |
| `project_bonds.coverage_amount`, `premium_amount` | `listBondsForProjectAction` | **no** |
| `project_deposits.amount` | deposits card | `financials:view` |
| `holdback_releases.amount`, `invoices.holdback_amount` / `holdback_rate` | holdback card, invoices | `financials:view`. **The job page passes `listInvoicesForJob` and `getPurchaseOrdersForJob` with no financial check.** |
| `invoices.subtotal`, `tax_amount`, `total`, `amount_due` | job page, invoices | partly (see above) |
| `sub_agreements.agreed_value` | subcontractor module (not a project action) | `subcontractors:view` |

Computed (`lib/api/project-cost-rollup.ts`, `wip.ts`, `performance-board.ts`, `project-pnl.ts`):

| Figure | Gated today? |
|---|---|
| labour, sub_labour, spent, margin, po_committed, billed_cost, variance | blanked without `financials:edit` in `rollup-actions.ts` and the job page. **But `ProjectJobsTable.tsx:25` passes the unredacted `byJob` rows to the client.** |
| **materials** (actual stock cost) | **never blanked** |
| invoiced, billed_pct | **no** (projects:view) |
| WIP estimated / actual cost, earned, over_under, remaining_cost, pct_complete | blanked without `financials:edit`. **The project rollup is blanked with 0s, not null (§2.8 violation).** |
| WIP contract, billed, holdback_retained, remaining_to_bill | **no** |
| Performance budgeted / actual / earned / projected / labour | blanked |
| Performance contract / billed / retention / remaining_to_bill | **no** |
| P&L revenue | `financials:view`; cost / gross profit / margin / memo at `financials:edit` |
| Activity timeline amounts (contract value changes, bill totals, deposits, holdback) | **no** (projects:view) |

---

> **Write side (PERM-DB-2, migrations 0160–0162):** the ~30 tables whose write rules were `USING (true)` now check the same permission as the app; audit tables are append-only. See `docs/PERM_DB_2_STEP1.md`.

## 1d. Can SEC-1's redaction be applied to projects?

> **✅ Done (2026-12-05, migrations 0152 + 0153).** Jay: viewing and changing cost are
> two separate switches, both per role and per person, both audited.
> - **Switches:** `projects:viewCost` (see: Admin, Accountant). `projects:editCost`, a new
>   grid column (change: Admin only; needs viewCost too). PM gets neither by default.
> - **Columns:** `job_line_items.unit_cost` / `quoted_unit_cost`,
>   `labour_entries.cost_rate` / `amount` and `techs.default_cost_rate` are not granted to
>   signed-in users. They are read only through `nx_line_item_costs`, `nx_labour_costs` and
>   `nx_tech_cost_rates`, which return values only to viewCost holders, for rows the caller
>   can see.
> - **App:** shows null (never 0) to everyone else, via `lib/permissions/project-cost.ts`.
> - **Writes:**
>   - line-item cost needs editCost (trigger; restore-on-save in `updateLineItem`);
>   - labour entries and margin snapshots need editCost;
>   - `techs` writes are Admin-only.
> - **Gates moved off `financials:edit`:** rollup, WIP, performance and cost analysis now
>   use `projects:viewCost`. Labour, booking→labour and snapshots now use
>   `projects:editCost`.
> - **Quote conversion and line clone:** they copy cost from a stored record, through the
>   service role.
> - **Proof:** `supabase/tests/perm_granular_1_project_cost_check.sql`, 140 checks over
>   seven people.
> - **Not covered here:** the selling side (contract values, bonds, job invoices / POs)
>   is still visible at `projects:view`. That is a separate decision, not cost.
>
> The original finding follows.

**Not as is.** `redactQuote` (`lib/permissions/field-redaction.ts:74`) is quote-specific:
it walks `Quote.sections[].items[]` and knows only quote fields. The *pattern* carries over:
- resolve gates once, fail closed;
- set the field to null / absent, never 0;
- hand the client a `canSee*` flag;
- restore on save.

Generalising it to projects involves:
1. **A cell.** `projects:viewCost` and `projects:viewMargin` already exist in the grid and
   are unused. One of them (or a new `projects:viewFinancials`) would become the switch,
   replacing today's borrowed `financials:edit`.
2. **A `redactProject*` per payload.** There's no single project blob; money arrives
   through ~12 separate reads: project detail (cost centers), jobs, job page, line items,
   labour, tech lists, rollup incl. `materials` and `byJob`, WIP, performance, bonds, job
   invoices / POs, the activity timeline. Each needs redaction to null, and WIP's
   zero-filling needs fixing.
3. **The database.** Server-side redaction is not enough while the tables can be read
   directly: `job_line_items`, `labour_entries`, `margin_snapshots`, `techs` and
   `project_cost_centers` would need column-level `REVOKE SELECT` with RPCs, views, or
   moving those reads behind the service role. This is the large part. It is the same
   problem 1a has for whole modules.
4. **Writes.** Restore-on-save for line items and cost centers, as quotes do, so a
   redacted editor can't zero them.

---

## Step 2 (not built): the bundled pairs that would be split

Each split would keep every role's abilities exactly as they are: the new cell is
granted to every role that holds the old one. Listed so Jay can see the size of the job.

| Today one cell | Would become | Roles holding the old cell (they'd get both) |
|---|---|---|
| quotes:edit | edit · **send** · status (reject / close / revise) · renumber / redate | PM, SalesRep |
| quotes approve (raw Admin) | **quotes:approve** honoured | Admin only, so no change |
| quotes delete (requireAdmin) | **quotes:delete** honoured | Admin only, so no change |
| projects:create / edit for quote conversion | **quotes:convert** also required | PM holds both; Admin. No change. |
| projects:edit | edit · **delete** · **status** · **contract value** · **sign-off** | PM |
| clients:edit / delete for sites | **sites:edit / sites:delete** | edit: PM, SalesRep; delete: Admin |
| clients:edit for contacts | contacts create | PM, SalesRep |
| financials:edit for contracts | **contracts:*** | Accountant |
| projects:* for devices | **devices:create / edit / delete** | PM (edit) |
| scheduling:edit | edit · **create** · **delete** · **assign** · **approve absence** | PM |
| subcontractors:edit | edit · **issue work order** · compliance docs | PM |
| inventory:edit | edit · **receive** · **adjust** · **transfer** · **count apply** | PM, Warehouse |
| inventory:delete | delete · **add manual stock** (currently delete!) · reverse receipt | Admin only |
| inventory:* for vendors | **vendors:create / edit / delete** (+ banking edit → financials) | Warehouse (create / edit), PM (edit) |
| inventory:* for POs | **purchaseOrders:create / edit / delete / send / receive** | Warehouse, PM |
| inventory:edit for RMAs | **rmas:create / edit / send / credit** | Warehouse, PM |
| financials:edit | edit · **view cost / P&L** · **void** · **record payment** · **pay bill** · **release holdback** | Accountant |
| attachments edit | edit · **delete** | per parent |

**Splits that would change a role's abilities** (need Jay's call even after 1a):
- **Vendor banking write:** today `inventory:create/edit` (Warehouse, PM) can set or
  overwrite a vendor's bank account. Moving it under a financial cell **removes that from
  Warehouse and PM**.
- **`inventory:delete` → add manual stock:** only Admin today. If "add stock" became its
  own cell, nobody else changes; but if it moved under `inventory:create` (its natural
  home), **Warehouse and PM would gain it**.
- **`projects:view` → labour / line-item cost:** gating this behind a project-financials
  cell **removes** what PM, SalesRep, Technician, Subcontractor, Accountant, ViewOnly and
  Warehouse can see today.
- **Contracts:** moving view from `clients:view` to `contracts:view` changes nothing only if
  every `clients:view` holder gets it, which includes Warehouse, Technician and ViewOnly.

---

## Jay's menu: the MISSING actions (not built)

Each needs a permission, and most need UI work too:

- **Quotes:** approve (honour the cell), delete (honour the cell), send to client, reject / close, renumber, export / print, convert-to-project / change-order under `quotes:convert` with a server-side Approved check
- **Projects:** delete, status change, change contract value, move site, commissioning sign-off, **view project financials**, view labour, delete tasks / deficiencies / logs separately
- **Sites:** view, edit, delete of its own; share (non-Admin)
- **Clients:** add contact, hard delete, bulk import, invite, share (non-Admin)
- **Service contracts:** a whole `contracts` resource: view, create, edit, cancel, run billing, approve late fee, waive late fee
- **Devices:** honour create / edit / delete; drop the `projects:view` dependency
- **Scheduling:** create, delete, assign, approve absence, request own absence, honour viewAll
- **Subcontractors:** issue work order, approve work order, manage compliance documents
- **Inventory:** receive, adjust, transfer, approve count, add manual stock, reverse receipt
- **Vendors:** create, edit, delete of their own; **edit banking** (financial)
- **Purchase orders:** create, edit, delete, **approve** (needs a workflow step), send, receive, cancel / close, reopen (non-Admin)
- **RMAs:** create, edit, send, credit, close / cancel
- **Invoices:** a resource of their own: view, create, edit, send, **void**, **record / delete payment**
- **Financials:** view cost / P&L (separate from edit), void bill, pay bill, release holdback, HST / T5018 access
- **Reports:** edit / delete saved report, schedule (non-Admin), per-user grants honoured
- **Activity:** export
- **Attachments:** delete separately from edit
- **Users:** invite, suspend, terminate, grant, edit permissions (today all Admin-by-role)
- **Settings:** honour `settings:edit` (today Admin-by-role)

**Counts.** Today: 200 grantable cells; **42 enforced**. Making every action on this menu
real is **≈ 85 more enforced permissions**, counted as distinct new switches. That count
leaves out the database enforcement needed so a direct API call can't skip them.
- **Furthest from it:** Service contracts (no resource), Invoices (no resource), Purchase
  orders, Vendors and RMAs (only a view gate; every write borrowed from inventory),
  Users and Settings (Admin-by-role, cells dead), Scheduling.
- **Closest:** Clients and Subcontractors (four honest cells each).

---

## Cross-cutting holes (ranked)

1. **U1**: hard-delete RPCs open to every signed-in user. *(verified live)*
2. **1a**: no module gate in the database; scope alone decides reads. *(verified live)*
3. **DB writes ignore the matrix** almost everywhere; ~25 tables are `USING (true)`,
   including all settings, `bill_payments`, `purchase_order_lines`, saved reports, techs,
   tech certs / hours / absences, inventory, vendors, subcontractors, and
   `settings_audit_log` delete.
4. **U2**: /quotes page sends unredacted cost, margin and internal notes. *(verified in code)*
5. Project money reaches anyone with `projects:view` (1c).
6. Static `hasPermission(role)` on ~8 pages ignores per-person overrides.
7. Quote → project conversion trusts browser-sent money and doesn't check Approved.
8. `permission_audit` and `activity_log` accept forged inserts.
9. Dashboard contract-value tile reads a column that doesn't exist.
