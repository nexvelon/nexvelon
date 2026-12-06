# PERM-DB-2: Step 1 report (write side)

- Read from the live database and from the code at `1779708`; highest migration 0159.
- Nothing has been changed.
- "App gate" is the check the server action makes today. "Should govern" is the rule the database would enforce after PERM-DB-2.
- The goal is enforcement only: every role can do exactly what it can do today, and the database now enforces it against a direct call too.

## 1a. Unconditional write policies (36 on 33 tables)

These policies are `USING (true)` / `WITH CHECK (true)` for `authenticated`. Every table has row-level security on. 22 legacy tables have row-level security and no policy at all, so signed-in users already can't touch them.

| Table | Policy · command | Rows | App gate today | Should govern (database) | Exists? |
|---|---|---|---|---|---|
| app_settings | `app_settings_write_authenticated` · ALL | 1 | Admin | Admin (`is_admin()`) | yes |
| company_settings | `company_settings_write_authenticated` · ALL | 11 | Admin; theme and dashboard defaults: settings:manage | `settings:manage` (Admin always) | yes |
| inventory_categories | `inventory_categories_write_authenticated` · ALL | 13 | Admin | Admin | yes |
| inventory_vocab | `inventory_vocab_write_authenticated` · ALL | 0 | Admin | Admin | yes |
| line_item_classifications | "Authenticated users can write …" · ALL | 13 | Admin | Admin | yes |
| manufacturers | `manufacturers_write_authenticated` · ALL | 0 | Admin | Admin | yes |
| margin_tiers | "Authenticated users can write …" · ALL | 5 | Admin | Admin | yes |
| stock_locations | `stock_locations_write_authenticated` · ALL | 1 | Admin | Admin | yes |
| device_types | `device_types_all_authenticated` · ALL | 62 | **no app writes** (seeded by migrations) | no user writes (read-only) | — |
| cost_codes | `cost_codes_all_authenticated` · ALL | 5 | financials:edit | `financials:edit` | yes |
| inventory_products | `inventory_products_write_authenticated` · ALL | 5 | create / edit / delete | INSERT `inventory:create`, UPDATE `inventory:edit`, DELETE `inventory:delete` | yes |
| inventory_stock | `inventory_stock_write_authenticated` · ALL | 0 | inventory:edit (receive, move, commit, count, RMA); adjustStock (manual add, unit delete); reverseReceipt | INSERT `inventory:edit` or `adjustStock`; UPDATE `inventory:edit`; DELETE `inventory:edit`, `adjustStock` or `reverseReceipt` | yes |
| inventory_count_sessions | `…_all_authenticated` · ALL | 0 | inventory:edit | `inventory:edit` | yes |
| inventory_count_lines | `…_all_authenticated` · ALL | 0 | inventory:edit | `inventory:edit` (parent: session) | yes |
| pickup_slips | "authenticated users manage pickup_slips" · ALL | 0 | inventory:edit; **one PDF-path write sits behind inventory:view** (`renderPickupSlipPdfAction`) | `inventory:edit` (see note A) | yes |
| pickup_slip_lines | "… pickup_slip_lines" · ALL | 0 | inventory:edit | `inventory:edit` (parent: slip) | yes |
| purchase_order_lines | `purchase_order_lines_write_authenticated` · ALL | 0 | create / edit, `inventory:reverseReceipt`, batch-row edit | parent PO visible **and** `inventory:create`, `edit` or `reverseReceipt` | yes |
| bill_payments | `bill_payments_all_authenticated` · ALL | 0 | financials:edit | parent bill visible **and** `financials:edit` | yes |
| subcontractors | `subcontractors_all_authenticated` · ALL | 0 | subcontractors:create / edit / delete | per command | yes |
| subcontractor_compliance_docs | `…_all_authenticated` · ALL | 0 | subcontractors:edit (delete too) | `subcontractors:edit` | yes |
| vendors | `vendors_write_authenticated` · ALL | 0 | **inventory**:create / edit / delete (banking: vendors:manage) | the same inventory cells (see note B) | yes |
| tech_absences | `…_all_authenticated` · ALL | 0 | scheduling:edit | `scheduling:edit` | yes |
| tech_certifications | `…_all_authenticated` · ALL | 0 | scheduling:edit | `scheduling:edit` | yes |
| tech_working_hours | `…_all_authenticated` · ALL | 0 | scheduling:edit | `scheduling:edit` | yes |
| schedule_baseline_tasks | `…_all_authenticated` · ALL | 0 | projects:edit | parent baseline's project visible **and** `projects:edit` | yes |
| saved_reports | `saved_reports_all_authenticated` · ALL | 0 | reports:view and can run it; edit / delete: owner or Admin | INSERT: `reports:view`, owner = caller; UPDATE / DELETE: owner or Admin | yes |
| report_schedules | `report_schedules_all_authenticated` · ALL | 0 | owner of the saved report or Admin | owner of the saved report or Admin | yes |
| report_schedule_recipients | `…_all_authenticated` · ALL | 0 | owner or Admin, and every recipient must be allowed to run the report | owner of the schedule's report or Admin | yes |
| report_runs | `report_runs_all_authenticated` · ALL | 0 | written only by the runner (service role) | **no user writes** | — |
| report_deliveries | `report_deliveries_all_authenticated` · ALL | 0 | runner only (service role) | **no user writes** | — |
| permission_audit | `permission_audit_insert_authenticated` · INSERT | 169 | Admin-only writers | INSERT Admin only; UPDATE / DELETE already blocked by a trigger | yes |
| quote_audit_log | `quote_audit_log_delete_authenticated` · DELETE | 1,950 | inserts and deletes go through the service role | no user DELETE (see 1d) | — |
| settings_audit_log | `…_insert_authenticated` · INSERT; `…_delete_authenticated` · DELETE | 0 | insert: Admin or settings:manage; delete: service role | INSERT `settings:manage`; no user DELETE | yes |
| stock_movements | `…_insert_authenticated` · INSERT; `…_delete_authenticated` · DELETE | 0 | insert: inventory:edit, adjustStock or RMA (inventory:edit); delete: service role | INSERT `inventory:edit`, `adjustStock` or `reverseReceipt`; no user DELETE | yes |

**Your list compared with the live database:** it matches all 33 tables. `techs` was already closed (Admin-only writes, migration 0152). Nothing is missing.

**Also found (not unconditional, but writes that only check visibility).** Some write rules check only that you can **see** the row, never the action permission the app uses. One example is `purchase_orders`, where the write rule equals the read rule. The same is true of `vendor_bills` and of most project child tables. "Can see it" is not "may edit it", and closing that is the same job one level up. It is listed for a later chunk.

### Notes

- **A. Pickup slips.** Re-rendering a slip's PDF (`renderPickupSlipPdfAction`) writes `pdf_path` with only `inventory:view`. Under `inventory:edit`-only rules it would fail for view-only users. Proposed fix: write that one column through the service role after the action's own check.
- **B. Vendors.** Vendor writes are gated on the **inventory** cells, not on `vendors:*`. The database will mirror that, so nothing changes. Moving it to `vendors:create/edit/delete` would change who can do it, so it's listed for Jay.
- **C. Absences.** Anyone with `scheduling:edit` can approve an absence. There is no separate approve switch.

## 1b. The permission each table should require

This is the "Should govern" column above. Every permission named there already exists, so nothing needs to be created.

## 1c. Child tables whose parent is protected but which are not

| Child | Parent | Parent protected? |
|---|---|---|
| **purchase_order_lines** | purchase_orders | yes: module and site scope (visibility only, see 1a) |
| **bill_payments** | vendor_bills | yes: financials module and the bill's project |
| **schedule_baseline_tasks** | schedule_baselines | yes: the project |
| **tech_absences**, **tech_certifications**, **tech_working_hours** | techs | yes: Admin-only writes (0152) |
| report_schedule_recipients → report_schedules → saved_reports | (all open) | no |
| report_runs → saved_reports; report_deliveries → report_runs | (all open) | no |
| pickup_slip_lines → pickup_slips | (both open) | no |
| inventory_count_lines → inventory_count_sessions | (both open) | no |
| subcontractor_compliance_docs → subcontractors | (both open) | no |
| inventory_stock, stock_movements → inventory_products | (all open) | no |

**Rule:** a child requires what its parent requires, both visibility of the parent row and the action permission.

## 1d. Audit and history tables

The rule: anyone may INSERT where the action itself is allowed, and nobody signed in may UPDATE or DELETE, Admin included.

| Table | Today | After |
|---|---|---|
| permission_audit | anyone can INSERT (forge); UPDATE / DELETE blocked by a trigger | INSERT Admin only |
| quote_audit_log | **anyone can DELETE** (1,950 rows); inserts via the service role | no user DELETE |
| settings_audit_log | anyone can INSERT and DELETE | INSERT `settings:manage`; no user DELETE |
| stock_movements | anyone can INSERT and DELETE | INSERT by action permission; no user DELETE |
| stock_adjustments | already append-only (0159) | unchanged |
| activity_log, schedule_audit, auth_audit_log | already insert-only or Admin-read; no delete policy | unchanged |

**Admin can still delete audit rows from the app through the service role.** The database rule alone won't stop these "Delete" buttons:

| Action | Deletes |
|---|---|
| `deleteQuoteAuditByIdAction` | one quote audit row |
| `deleteAllQuoteAuditForQuoteAction` | a quote's whole audit history |
| `deleteAuditEntryAction` | a settings audit row |
| `deleteMovementByIdAction` | one stock movement |
| `deleteAllMovementsForProductAction` | all of a product's stock movements |

The rule "no user-facing delete at all" means removing them, which takes an ability away from Admin. **That is Jay's decision.**

## 1e. Employee data in the tech tables

**Yes, it's personal.** All four tables are readable by every signed-in account (`SELECT USING (true)`) and, apart from `techs`, writable by every signed-in account.

| Table | Holds | Sensitivity |
|---|---|---|
| tech_absences | absence type (**sick**, time off, training, holiday), start and end, approval, and a **free-text reason** | **health information** |
| tech_certifications | certificate name, issuer, **reference / licence number**, dates, attached file | personal identifiers |
| tech_working_hours | weekly hours | low |
| techs | name; cost rate (already hidden since 0152) | low |

PERM-DB-2 closes the **writes**. Reading is still open to every role, Sales Rep and Subcontractor included. Narrowing reads to `scheduling:view`, or to Admin plus the tech themselves for absence reasons, is a separate decision for Jay.

## Recipients (report_schedule_recipients)

- **Today:** a recipient is a user profile (`user_id → profiles`), never a free-typed email. The app lets only the report's owner or an Admin add recipients, refuses anyone not allowed to run the report, and re-checks each recipient when sending.
  - The hole is the open database rule: any signed-in account can insert recipient rows directly. The send-time permission check limits what leaks, but the schedule is still edited.
- **Outside addresses:** only if a profile's own email is an outside address.
  - **Recommendation (not decided):** keep recipients internal profiles only. Optionally make an Admin approve any recipient whose profile email is outside the company's domains.

---

## After (migrations 0160–0162, applied 2026-12-06)

| | Before | After |
|---|---|---|
| Unconditional write rules for signed-in users | 36 on 33 tables | **0** |
| Audit tables a signed-in user can UPDATE / DELETE | quote_audit_log, settings_audit_log, stock_movements | none (privileges revoked; no policy) |
| Forgeable audit inserts | permission_audit, settings_audit_log, stock_movements | Admin; `settings:manage`; the inventory action cells |
| report_schedule_recipients | anyone | owner of the report or Admin; outside-domain account → Admin |
| report_runs / report_deliveries | anyone | runner (service role) only |
| tech_absences / tech_certifications reads | everyone | the tech (linked login), Admin, `scheduling:viewInternal` |

- **Jay's decisions:**
  - Admin audit deletes stay, and every one is recorded in `audit_deletions` with a snapshot of the erased rows and a mandatory reason. *(Revised by Jay the same day: the "no trace" option first shipped with 0162 was removed in 0163 — see `docs/AUDIT_DEL_2.md`.)*
  - Tech records are readable by the tech, Admin, the scheduler and the PM.
  - Outside-domain recipients need Admin.
- **Proof:** `supabase/tests/perm_db_2_write_check.sql` ran live and rolled back: **174 checks**, with every write refused or allowed exactly as the app's gate says.
  - The first run caught a probe bug on the two key-only settings tables, re-checked separately: 12/12.
- **Regression:**
  - SCOPE-1: 80 / 125. SCOPE-2: 125 / 165.
  - Every failure is a read or ownership expectation written before 0143 (ownership), 0148–0149 (contract seller, company-wide) or 0151 (module gate).
  - None of the tables those harnesses touch had a rule changed here, so their results are identical before and after PERM-DB-2.
  - Their expectations need updating (follow-up).
