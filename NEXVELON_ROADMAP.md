# NEXVELON_ROADMAP.md

> **All known deferred work.** What's coming next, in order. Each item
> has the v1 acceptance bar baked in — so when the time comes, there's
> no re-debate about scope.
>
> A new Claude Code session reads, in order:
> `NEXVELON_PRINCIPLES.md` → `CLAUDE_CONTEXT.md` "Current Session State"
> block → `NEXVELON_SESSION_<latest>_HANDOFF.md` → **this file** for
> next-up work → any task-specific doc.
>
> When an item ships, MOVE its description into the corresponding
> session handoff doc's "what shipped" section and DELETE it from this
> file. Don't strike-through, don't comment out — the roadmap is for
> work that is still ahead.

---

> **Resync marker (2026-09-24): REALITY-1 build-state audit.** The original
> sequence below (feature audit → permissions → Quotes → Projects → Inventory →
> Vendors → Invoices → Subcontractors → Financials → Scheduling → Reports) has
> **all shipped** and was removed per this file's own rule ("when an item ships,
> DELETE it here"). The authoritative built-vs-designed reconciliation is now
> **`docs/BUILD_STATE_AUDIT.md`** (HEAD `f69b815`, PR #388, migration 0124). Every
> capability that was *designed but not built* has been carried into the "Remaining
> work" list below — nothing was dropped. Read the audit for the evidence, the
> permissions gap, and the debt register behind these items.

> **Reinstatement marker (2026-09-25): REALITY-3 doc repair.** Evidence:
> **`docs/INTENT_RECOVERY.md`** (REALITY-2, PR #394). Two things happened here:
> (1) items that shipped since the resync were removed from "Remaining work" and
> marked closed with their PR — **SEC-1 #390, AUD-4 #391, SEC-2 #392 (vendor
> banking encryption + PO cost gates), FIN-TAX-1 #393**; (2) every DROPPED-SILENT /
> UNCERTAIN item recovered by REALITY-2 was folded in below at its tier, merged
> into an existing entry, or explicitly **decided out**. Recurring revenue is now
> the top P1 item; the built-in General Ledger is **decided out** (see that
> section). New tagging: **[recovered]** = reinstated from INTENT_RECOVERY;
> **[catalogue]** = aspirational scope, not a commitment.

---

## Remaining work (ordered)

Tiers + reasoning + evidence are in `docs/BUILD_STATE_AUDIT.md` §6–§7. **(M)** = needs
a migration (additive-only per `NEXVELON_PRINCIPLES.md` §1, applied manually by Jay).
Each line is scoped to a single Claude Code paste.

### P0 — correctness / security (do first)

- **✅ CLEARED.** Both original P0 items shipped: **SEC-1 — server-strip
  field-gated data (PR #390)** and **AUD-4 — invoice audit trail (PR #391)**. No
  open P0 items. (SEC-2 #392 additionally shipped vendor-banking encryption + PO
  document-cost gates — the two field gates SEC-1 recorded for follow-up.)

- **✅ DATA-FIX-1 (2026-12-04, migration 0144): duplicate quote numbers.**
  - Cause: the new-quote screen rebuilt its quote (new id, same number) on every autosave
    revalidation, and the generator was an RLS-blind MAX+1 with no reservation.
  - Now there is an atomic SECURITY DEFINER counter and a business-wide taken check. The server
    owns the number after creation, and there is no "save with duplicate". PO numbers are UNIQUE.
  - Nothing was renumbered. Findings and the side-by-side: `docs/DATA_FIX_1_QUOTE_NUMBERS.md`.
  - ~~Open (Jay): choose which duplicate to renumber; build the old-number field; add UNIQUE~~
    **✅ closed by DATA-FIX-3 (2026-12-04, migration 0146):**
    - `q-0gahmivm` Q-260720 → Q-260723 and `q-plpmneen` Q-260722 → Q-260724, both audited;
    - `quotes.previous_numbers` is searchable;
    - `UNIQUE (number)` is on quotes.
    - Details: `docs/DATA_FIX_3_RENUMBER_AND_LOCK.md`.
  - **Follow-up:** move the work-order, RMA and inventory-count numbers (MAX+1 under row
    security) to counters. **(M)**

### P1 — designed, materially absent, commercially matters

- ~~RECUR-1 — recurring revenue~~ **✅ SHIPPED (PR #396).** `service_contracts` +
  recurring invoice generation (migration 0128): per-contract cadence
  (monthly/quarterly/semiannual/annual/custom), per-contract generation mode
  (manual/automatic/draft-for-approval, default draft-for-approval), idempotent
  daily generation on the SNAP-1 cron pattern with missed-day catch-up, per-invoice
  price snapshots (§2.2), per-opco separation, MRR, and the Service Contracts UI.
  **Follow-ups shipped in RECUR-2** (quote → contract conversion, late fees,
  cancellation credits); what remains is RECUR-3 (below).
- **TAXFILE-1 — tax-filing records** **[recovered]**. Durable `tax_filings`
  records + PST returns + CRA-confirmation tracking beyond the computed HST CSV +
  T5018 that shipped (`docs/INTENT_RECOVERY.md` §11 P1). **(M)**
- ~~FIN-TAX-1 — holdback HST treatment.~~ **✅ SHIPPED (PR #393)** — explicit +
  org-configurable treatment, per-invoice snapshot (migration 0127).
- ~~**REP-5 — Reports platform foundation**~~ **✅ SHIPPED (PR #405, migration
  0135).** Saved reports (a reference to one of the 13 existing reports + saved
  filters; relative date ranges resolved at run time; per-opco scoping), run on
  demand, and **scheduled email delivery** on the existing Vercel-cron pattern with
  catch-up, a per-run owner + per-recipient permission check at generation
  (owner ∩ recipient field gates), and visible failures (run + delivery history,
  self-pausing schedules). Staged per Jay's decision — the builder is REP-6.
- **REP-6 — Reports platform: the builder + the rest** *(remaining M13 scope after
  REP-5)*: (a) a **copy-modify custom builder** (choose columns / filters / grouping
  on top of an existing dataset — not a free query builder); (b) **immutable saved
  snapshots** (store each delivered file so "what did we send on Nov 1" is
  re-openable; today the run record + email log say what and to whom, not the
  bytes); (c) **subscriptions** (a user opting themselves into a published report
  rather than an owner adding them); (d) **external recipients** (accountant /
  bank) — deliberately refused in REP-5 because a raw email has no permission
  identity; needs an explicit, audited "external share" design; (e) **inline email
  body** rendering of small tables (REP-5 attaches the file); (f) the remaining
  ~25 designed reports; (g) a **user-chosen delivery hour** (REP-5 delivers in the
  single ~01:00 Toronto cron run). **(M)**
- ~~**INV-FIX-1 — inventory costing gaps (method-independent)**~~ **✅ SHIPPED (PR #406,
  no migration).** Oldest-first default lot selection drawn across multiple lots, with
  manual lot choice kept (specific identification unchanged); quote-line cost labels
  (from stock / partly estimated / estimate / manual) and estimate lines listed as not
  reducing stock; quantity-weighted billable-materials cost with exact per-lot costs;
  a lot adjusted to zero is retired with its receipt trail kept; stock commit gated on
  inventory:edit; lot costs redacted for cost-blind roles.
- **FIFO-1 — inventory costing decision** *(SUPERSEDED as originally written; PENDING
  Jay's accountant)*. The premise ("valued by a simpler method; FIFO never built")
  was wrong: costing is **specific identification**, locked in Session AB §3.4, which
  overrode the earlier Session I FIFO lock (REALITY-1 saw only the old lock). Open
  options: (A) FIFO for interchangeable bulk stock + specific identification for
  serialized equipment; (B) full FIFO everywhere; (C) keep specific identification.
  **Also open, same decision — do not build until Jay answers:** gap 3 — stock
  committed from a quote is consumed but its cost never reaches the job's materials /
  margin / WIP; gap 4 — job P&L counts materials from supplier bills, stock draws are
  a memo line only; gap 7 — stock has no opco (Integrated Solutions and Guardian share
  one pool). Questions with the accountant: ASPE 3031 acceptability of A; ASPE 1506
  cutover-forward vs restatement + disclosure; supplier bills vs stock drawn as a job's
  materials cost; shared stock pool vs per-company ownership. **(M?)**
- **QBO-1 — accounting export** (QuickBooks/Xero/Sage 50; §3's integration
  backbone; label-only today). Write-only QuickBooks first. **(M)**
- ~~QUOTE-PORTAL-1 — client quote portal `/q/[token]`~~ **✅ SHIPPED (PR #397).**
  Unauthenticated signed-URL e-acceptance (no login), rendering an **immutable send
  snapshot** captured at send time (§2.2) that carries no internal figure
  (cost/margin/notes/tech); **append-only** acceptance records (signature + identity
  + IP + timestamp + SHA-256 seal, §5); one token per send with 90-day expiry, prior
  links revoked on resend; fail-closed on invalid/expired/revoked; accept → Approved,
  decline → Revision; portal events logged to `quote_audit_log`; operator Client
  portal panel on the quote builder (migration 0129). **Kept separate (not built
  here):** quote→project conversion stays a deliberate operator action;
  approval-threshold routing not in scope.
- ~~QUOTE-PORTAL-2 — recipients, delivery modes, countersigned record~~ **✅ SHIPPED
  (PR #400).** Recipient picker (client/site contacts + employees + free-type, To/Cc);
  two delivery modes (link-only vs PDF-attachment, with the "Cc never gets a signing
  link" rule enforced server-side + a DB CHECK); the portal shows the **full PDF**
  with mandatory name/title/signature; on acceptance a **countersigned PDF** (signature
  page written onto the document) is emailed to both parties and filed in the quote's
  **Proposals**/**Signed** folders; **30-day** expiry; re-send revokes the prior link
  immediately; per-recipient tokens with one-acceptance-closes-the-others; in-app
  **notifications** to sender + Admins (new `notifications` table); and an **Admin-only
  hard delete** of an acceptance — a deliberate owner override of the §2.2 append-only
  stance, compensated by an audit row of the deletion (migrations 0131, 0132).
- ~~QUOTE-PORTAL-3 — portal presentation + mandatory attestation~~ **✅ SHIPPED
  (PR #402).** The attestation checkbox is now MANDATORY and enforced server-side
  (an acceptance can't be recorded without it), and the exact wording shown is
  stored on the record (migration 0133, `attestation_text`); the embedded quote is
  rendered page-by-page with pdf.js (one full page fitted, visible scrollbar,
  works on iOS Safari where native embedding fails) with the open-in-new-tab
  escape kept; the portal lays out to the window on desktop and phone; and a
  disabled Accept button now says why (§2.8). Resolved from the earlier QP-3 note:
  full client/site **address fidelity on the countersigned cover** already holds —
  the countersigned PDF renders from the frozen send payload, which carries the
  full client/site objects.
- **QUOTE-PORTAL-4 — remaining polish** *(carried from QP-2/3)*: **drag-and-drop**
  recipient assignment (the picker ships keyboard-accessible click-to-assign To/Cc;
  DnD is an enhancement) and rendering uploaded **drawing** pages into the
  server-generated sent/countersigned PDF (still omitted server-side; the live
  builder preview renders them client-side). **(S each)**
- **PAY-PORTAL-1 — invoice customer payment portal** *(designed §9, Stripe)*. **(M)**
- ~~TZ-1 — timezone correctness~~ **✅ SHIPPED (PR #403).** All date/time DISPLAYS
  now convert through the `lib/format` business helpers (`businessDateTime`,
  `businessDate`/`businessDateLong`, `businessClock`, and a new legal
  `businessDateTimeZoned` → "September 28, 2026 at 5:07 PM EDT") to
  America/Toronto, DST-correct via the IANA database — the countersigned PDF, all
  PDF documents (via one delegating `safeDate`), activity/audit timelines, emails,
  the portal, scheduling and user screens. No migration: every timestamp column is
  already `timestamptz` (UTC), so this was display-only — **no stored data was
  wrong or rewritten**. **Deferred (not wrong today):** the scheduling day/week
  GRID *positions* still use the viewer's browser zone (correct for Toronto-based
  operators; the labels are now Toronto-fixed); and genuine `date`-column
  displays (invoice/PO/quote dates) keep their bespoke date-fns formats since a
  date-only value is day-stable and forcing one helper would regress formatting.

### P2 — polish / designed-but-deferred

- **✅ PERM-FIX-1, the Users & Permissions page (fixed 2026-12-03).**
  - **What was broken:** role Edit did nothing; every role read 0 users (an emptied mock list); invite
    allowed only Admin and Sales Rep ("Coming in Session B"); Duplicate faked success; the header
    "Audit log" button was dead; the Roles and Matrix tabs showed a static, mostly unenforced
    78-permission catalog instead of the enforced matrix.
  - **Now:** one role list (`lib/permissions/roles.ts`), and all 8 real roles are invitable. Lead
    Technician, Dispatcher and Client Portal are listed honestly as names with no permissions of
    their own. Counts come from `profiles.role`; Edit opens the audited Role Baselines editor; both
    tabs read `role_permission_matrix`.
  - **Next is SCOPE-1, data scoping.** The unused `roles` / `user_role_assignments` tables from the
    earlier permissions design are still empty, and still to be adopted or retired.
- **✅ SCOPE-1, per-site data visibility (built 2026-12-03; migration 0141 applied by Jay).**
  - **The unit is the site.** `site_assignments` grants a site to a user or a role. One resolver,
    `nx_visible_site_ids()`, feeds row security on 51 tables plus `activity_log`. The app explains
    the scope via `lib/scope/visibility.ts`.
  - **Rules:** Admin sees all; a new user sees nothing; a client is visible through its sites;
    records with no site are Admin-only. Only Admins create clients and sites and approve quotes.
    Scheduled reports are Admin-only.
  - **Design and surface table:** `docs/SCOPE1_SITE_VISIBILITY.md`.
  - **Guard:** `__tests__/scope/scope1-guard.test.ts` fails if a new site-linked table isn't
    scoped or allowlisted.
  - **✅ SCOPE-1B (2026-12-04):** grant several people and roles to a site in one action. The batch is
    one INSERT, so it is all or nothing, with one audit row per grant. Already-granted entries are
    shown as granted, role rows show their reach, and a redundant person is flagged. Search covers
    both groups. It is built from the shared picker parts (`components/pickers/PickerParts.tsx`),
    which the quote recipient picker now uses too. No schema change.
  - **✅ DASH-1 (2026-12-04):** the dashboard shows each person their own figures. A figure counts
    records they own, inside SCOPE-1's site scope:
    - quotes by `owner_id`;
    - projects by `pm_user_id` or `created_by`;
    - activity by actor;
    - alerts by their own projects.
    One resolver (`lib/dashboard/breadth*.ts`) decides breadth from `dashboard:viewAll`, which only
    Admin holds by default and Jay sets per role or per person. Company-wide widgets are hidden at
    own breadth, never zeroed. No schema change.
    - **Follow-ups:**
      - service contracts and invoices record only a creator, not an owner;
      - widening breadth for a particular project isn't possible (role or person only);
      - technician utilization at own breadth (a tech's own bookings) isn't built; the widget is hidden.
  - **✅ NAV-1 (2026-12-04, migration 0142):**
    - The sidebar and every module's pages are governed by the permission matrix
      (`lib/nav/modules.ts` + `components/nav/ModuleGate.tsx`). Unpermitted modules are absent, and a
      direct URL shows a named "no access" page.
    - Devices, Vendors, Purchase Orders, RMAs and Activity got their own permission.
    - Sales Rep lost Reports and Subcontractors view.
    - **Follow-ups:**
      - Sites and Service Contracts still share `clients`, and Invoices shares `financials`, so they
        can't be hidden separately from Clients / Financials;
      - ~~the modules' server actions still check their old permission~~ **✅ closed by
        PERM-ENFORCE-1 (2026-12-04):** every server action checks its module's page permission
        (DB-resolved) plus its finer check; refusals are `{ ok: false, error }`, never an empty
        success. Inventory: `docs/PERM_ENFORCE_1_ENTRY_POINTS.md`.
  - **✅ SCOPE-2 (2026-12-04, migration 0143):**
    - Ownership is enforced in RLS on top of SCOPE-1's site scope.
    - The level is `records:viewAll`: own only by default, and "all on my sites" per role or per
      person.
    - The dashboard uses the same level.
    - The permission-override and grant tables are now Admin-write only.
    - Design and Tables A/B: `docs/SCOPE2_OWNERSHIP.md`.
    - **Follow-ups:**
      - ~~commissioning items have no owner~~ — **closed by SOLD-BY-1**: each check records who
        signed it off and when (visibility unchanged: the site);
      - ~~service contracts have no "sold by" owner~~ — **closed by SOLD-BY-1**: `sold_by` is the
        owner;
      - quotes keep no separate creator (a reassigned quote loses who drafted it);
      - an own-only rep can't hand a quote to another rep (an Admin can).
  - **✅ SCOPE-3 (2026-12-04, migration 0145):**
    - Sales Reps create their own clients and sites. `clients:create` was granted to Sales Rep, and
      `sites:create` is a new, separate permission; both are editable per role and audited.
    - A client is visible to "a site I hold OR a client I created", for reading and writing. The
      creator of a new site is given it in `site_assignments` by a trigger.
    - All 4 existing clients and 6 existing sites were left with **no creator** (Jay's decision):
      none can surface to a rep.
    - Design and proof: `docs/SCOPE3_CREATE_CLIENTS_SITES.md`.
    - **Follow-up:** client codes are unique but chosen by a MAX+1 with no reservation, so two
      creates in the same instant can collide (the second fails loudly). Use a counter if it
      ever happens.
  - **✅ SCOPE-4 (2026-12-04, migration 0147):**
    - A client is visible to "a site I hold OR a grant on this client". The SCOPE-3 "a client I
      created" rule is gone: `clients.created_by` is a record only and grants nothing.
    - New `client_assignments` table (same shape as `site_assignments`; Admin-only writes) and a
      "Who can see this client" control matching the site picker, with one audit row per grant
      and per removal.
    - Creating a client grants it to the creator via an AFTER INSERT trigger (audited), which an
      Admin can remove. Backfill: 0 clients (all 4 existing clients have no creator).
    - Each row says when the person still sees the client through its sites.
    - Design, findings and the quotes/projects extension: `docs/SCOPE4_CLIENT_GRANTS.md`.
    - **Follow-ups:**
      - the SCOPE-3 automatic *site* grant to a creator writes no audit row (the client one does);
      - per-record grants for quotes and projects (`quote_assignments` / `project_assignments`
        on the same mechanism), if Jay wants them.
  - **✅ SOLD-BY-1 (2026-12-05, migration 0148):**
    - Service contracts gain `sold_by` and it is the owner. It is set at creation (defaults to
      whoever enters it, editable; conversion defaults to the quote's owner), Admin-only to
      change, and audited.
    - Visibility is Admin, the seller, or an explicit share (`service_contract_assignments`).
      Holding the site, `records:viewAll` and having created it grant nothing. This is
      **deliberately tighter** than other records.
    - Writes also need `financials:edit`. Contract and lines are created in one call
      (`nx_create_service_contract`).
    - Sharing uses the SCOPE-4 picker, now `RecordAccessSection` + `lib/scope/record-grants.ts`:
      one mechanism in three places.
    - Commissioning items gain `completed_by` / `completed_at`, stamped by the database from the
      session and audited. Checks completed earlier show "Not recorded" and are never backfilled.
    - Rows at migration: 0 contracts, 0 commissioning items, so nothing was backfilled.
    - Design and proof: `docs/SOLD_BY_1_ATTRIBUTION.md`.
    - **Follow-ups:**
      - the seller's commission report (renewals, commission by `sold_by`) isn't built.
  - **✅ SCOPE-5 (2026-12-05, migration 0149):**
    - A third records level, **company-wide** (`records:viewCompany`): every record with no site
      requirement. It is resolved in the same place as SCOPE-2's level (`nx_record_level()`), and
      every site-bounded check now opens to it as it does to Admin.
    - A separate switch, **see all service contracts** (`records:viewAllContracts`), is the only
      thing besides Admin, the seller and a share that reveals a contract. Company-wide does not.
    - Both are settable per role and per person from a plain-words "Record visibility" panel, and
      every change is audited through the existing permission editors.
    - **No role's level was changed**, and no matrix row was written. Every non-Admin is still own
      only, and nobody holds either new cell.
    - Proof: `supabase/tests/scope5_company_wide_check.sql` (72/72). Design and before/after:
      `docs/SCOPE5_COMPANY_WIDE.md`.
    - **Follow-ups:**
      - "All on my sites" still shows records that have no site at all (POs with no site or
        project, and every RMA), as SCOPE-2 decided. Revisit if that's unwanted;
      - company-wide also opens row-level *writes* where the role's permissions allow them (e.g.
        an Accountant with `financials:edit` can edit any invoice), exactly as "all on my sites"
        did on their sites.
  - **⛔ PERM-GRANULAR-1 (2026-12-05) — STOPPED at Step 1; urgent holes fixed (migration 0150):**
    - The full permission-surface map is in `docs/PERM_GRANULAR_1_MAP.md`: every resource's
      actions, bundled pairs, missing actions (Jay's menu), per-user / per-record / per-field and
      scope; 42 of 200 grantable cells are enforced today.
    - **Stopped because 1a failed:** the database's read rules check scope only, never the module
      permission. Proven live (rolled back): a Warehouse user with `quotes:view` denied, at
      company-wide, read 11 of 11 quotes directly. Warehouse / Accountant to company-wide and the
      bundled-action splits wait on that.
    - **Fixed now:** `hard_delete_client` / `hard_delete_site` were executable by every signed-in
      user (0150 revokes them; service role only). The /quotes page sent unredacted cost, margin
      and internal notes to the browser (now `redactQuotesForCaller`).
    - **✅ 1a fixed (2026-12-05, migration 0151):** the module permission now gates before
      scope in the database. Each module's records and child tables require `<module>:view`
      on both the read and write rules. Clients, sites and contacts are not gated, on purpose.
      - Live re-check: Warehouse with quotes denied at company-wide reads 0 of 11 quotes.
      - Proof: `supabase/tests/perm_granular_1_module_gate_check.sql` (151 checks).
      - Every live user's visible rows were unchanged.
    - **✅ 1d fixed (2026-12-05, migration 0152):** project cost is gated in the database.
      - Jay (clarified, migration 0153): viewing and changing cost are two switches, both
        per role and per person, both audited.
      - `projects:viewCost` (Admin, Accountant) and a new grid column `editCost`
        (`projects:editCost`: Admin only; needs viewCost). PM gets neither by default.
      - Cost columns (`job_line_items.unit_cost` / `quoted_unit_cost`,
        `labour_entries.cost_rate` / `amount`, `techs.default_cost_rate`) are no longer
        granted to signed-in users. They are read only through `nx_line_item_costs` /
        `nx_labour_costs` / `nx_tech_cost_rates`.
      - Line-item cost writes are guarded by a trigger. Labour and margin-snapshot writes
        need editCost. `techs` writes are Admin-only (were `USING (true)`).
      - Matrix 306 → 327 → 325 (0153), audit 108 → 129 → 131.
      - Proof: `supabase/tests/perm_granular_1_project_cost_check.sql`, 140 checks over
        seven people, including PM granted only viewCost (reads, can't change), PM granted
        both, and a per-person deny.
      - That also gives the project-financials switch: `projects:viewCost` is it.
    - **Step 2 in progress — view and edit always separate (Jay, 2026-12-05):**
      - **2.1 (migration 0154):** financial reads moved off `financials:edit`, which is now
        for changes only:
        - P&L, margin, profitability, business snapshot, HST / ITC, T5018 and payment totals
          now need `financials:viewCost`;
        - project summaries, project P&L and WIP now need `projects:viewCost`.

        Accountant +financials:viewCost; matrix 325 → 326, audit 131 → 132. Nobody gains or
        loses anything.
      - **2.2 (migration 0155):** changing inventory / PO cost is `inventory:editCost`
        (+viewCost), split from inventory:edit / create / delete.
        - Restore-on-save in `lib/permissions/inventory-cost.ts`; this fixes the blank
          overwrite of a product's cost.
        - PM and Warehouse +editCost; matrix 326 → 328, audit 132 → 134.
        - The form fields aren't disabled yet for people without editCost; the server
          ignores what they send.
      - **2.3 (migration 0156):** changing quote line cost / margin is `quotes:editCost`
        (+viewMargin). It uses the SEC-1 restore-on-save for anyone without it.
        - PM +editCost; matrix 328 → 329, audit 134 → 135.
        - **Open, needs Jay's decision:** a brand-new non-product quote line from someone
          who can't see cost (Sales Rep) still keeps the cost the builder sent. Today that
          is a hidden default; there is no catalog cost to take instead.
      - **2.4 (migration 0157):** subcontractor labour rate is `subcontractors:viewCost` /
        `editCost`; vendor banking changes are `vendors:manage`. Each went to exactly the
        roles that held it before: matrix 329 → 337, audit 135 → 143.
      - **✅ Step 3 (migration 0158):**
        - `sites:view` split from `clients:view`.
        - Stock tasks split from `inventory:delete`: delete a part, add stock manually
          (`inventory:manage`), reverse a received PO (`purchaseOrders:delete`).
        - Warehouse and Accountant set to Jay's target.
        - Matrix 337 → 339 (+12, −10), audit 143 → 165.
        - Live check `supabase/tests/perm_granular_1_step3_roles_check.sql`: 21 checks.
        - Known gaps:
          - `clients` rows aren't module-gated in the database, so Clients is hidden from
            Warehouse in the app only.
          - PO receive is still `inventory:edit` (same as edit / issue).
          - Warehouse "own figures" dashboard vs company-wide: the dashboard follows the
            level.
      - **Step 3 addendum (migration 0159), Jay:**
        - Stock tasks are `inventory:delete` / `inventory:adjustStock` /
          `inventory:reverseReceipt`; the grid shows the last two for Inventory only.
        - Manual add, unit removal and receipt reversal record who, when and a mandatory
          reason in the append-only `stock_adjustments`. They show on the part page and in
          the Stock adjustments report.
        - Matrix 339 → 341, audit 165 → 169.
        - Every destructive action that records who but not why is listed in
          `docs/DESTRUCTIVE_ACTIONS_REASON_AUDIT.md` (99 actions, 2 with a mandatory
          reason, 28 with no record at all). Not fixed; that is Jay's next call.
      - **✅ PERM-DB-2 (migrations 0160–0162):** the write side.
        - All 36 unconditional write rules on 33 tables are gone (0 remain). Each write
          checks the permission the app already uses; child tables follow their parent.
        - Audit tables are append-only for signed-in users. Admin deletes them only
          through the app, choosing "with reason" (recorded in `audit_deletions` with a
          snapshot) or "no trace".
        - Report recipients: owner or Admin; outside-domain accounts need Admin.
        - Tech absences and certifications are readable only by the tech (new
          `techs.profile_id`), Admin, or `scheduling:viewInternal` (PM by default).
        - Matrix 341 → 342, audit 169 → 170.
        - Live check `supabase/tests/perm_db_2_write_check.sql`: 174 checks, 6 people.
        - The SCOPE-1 (80/125) and SCOPE-2 (125/165) harnesses are stale: their
          expectations predate 0143/0148/0149/0151. No table they touch changed in this
          chunk. Updating them is a follow-up.
        - Next: write rules that only check visibility (purchase_orders, vendor_bills,
          project child tables).
      - Still to split:
        subcontractor labour rate (no view cell today); vendor banking writes (via
        `inventory:edit`); and the database holes for inventory, PO lines, vendors, quote
        margin, deposits, holdback and bills.
    - **Next (needs Jay's go-ahead):**
      - Steps 2–3 of the brief: split the bundled actions, and set up Warehouse and
        Accountant.
      - Still open from 1c: `project_jobs` / `project_cost_centers.contract_value`, bonds and
        job invoices / POs on the job page are visible at `projects:view` (selling side, not
        cost).
    - **Also found (not fixed):**
      - ~25 tables let any signed-in user write (`USING (true)`), including every settings
        table, `bill_payments`, `purchase_order_lines` and saved reports;
      - most other write rules check visibility, never the permission;
      - `permission_audit` and `activity_log` accept forged inserts;
      - the dashboard's contract-value tile reads a column that doesn't exist;
      - `contacts` has no delete rule.
  - **Follow-ups (not built):**
    - a scoped "my sites" filter for scheduled reports, so non-Admins could receive them;
    - attaching a site to Jay's 7 site-less quotes so reps can be given them;
    - retiring the unused `roles` / `user_role_assignments` tables.
- **Permissions dimensions 2–10** *(the rest of `NEXVELON_PERMISSIONS_DESIGN.md`
  v0.11 — carried forward)*: data scopes, time-bounded grants (`expires_at`),
  request-admin-access workflow, approval delegation with value caps,
  audit-on-read, eight-layer print protection, encryption-at-rest (gate codes /
  bank numbers), and persistent effective-permissions caching. Sequence per the
  v0.11 six-phase plan when commercially triggered. **(M each)**
  - **[recovered]** Audit-capture commitments the shipped `permission_audit`
    (`0115`, 4 change-types) dropped from the 11 design passes: **denied/failed
    action-attempt logging**, **IP capture + 12-month IP-only nulling**, and
    **system-actor audit rows** (`docs/INTENT_RECOVERY.md` §7). Part of the
    audit-on-read / audit-visibility build-out above.
- **PERM-HYGIENE — drop dormant `0005`/`0006`** (~21 dead, unreferenced tables) and
  reconcile the `user_permission_overrides` schema collision (`0006` vs live
  `0115`). **(M)** — needs the §8 Q4 decision (drops tables).
- **GATES-1 — onboarding-gate framework + auto-composed T&C [recovered].** Per-party
  compliance gates (insurance/MSA/deposit/bond/NDA) that inject clause text, spanning
  **clients (M1), vendors (M8), and contractors (M10)** — flagged in the audit as a
  differentiator; only static boilerplate shipped (`docs/INTENT_RECOVERY.md` §11 P2).
  Merges the M1/M8/M10 onboarding-gate + T&C-versioning items. **(M)**
- **INV-WRITEOFF-1 — invoice write-off approval [recovered].** The
  `invoices:approveWriteOff` gate + an AR write-off workflow (reason + audit) — the
  clean roadmap-level silent casualty; a write-off is currently an untracked edit
  (`docs/INTENT_RECOVERY.md` §4). **(M)**
- ~~**RECUR-2 — service-contract follow-ups**~~ **✅ SHIPPED (PR #404, migration
  0134).** A service-contract quote type (the PROJ2-5 target-kind flag extended with
  `service_contract`; agreement terms on the quote, recurring prices from the Guardian
  monitoring schedule) converts — deliberately, gated on a signed portal acceptance,
  once only — into a `service_contract` built from the SIGNED snapshot, with a durable
  link to the quote/send/acceptance and frozen evidence; opt-in per-contract late fees
  (proposed daily, approved or waived by a person, charged on their own invoice, no
  compounding); and pro-rated mid-cycle cancellation credits (non-cash
  `credit_applied` settlement on open invoices, negative line on drafts, refund-due
  record when paid). Contract invoices now carry a due date.
- **RECUR-3 — service-contract follow-ups (deferred from RECUR-2)**: (a) **arrears
  cancellation** — a final pro-rated invoice for the unbilled partial period is not
  auto-issued (the cancel dialog says so); (b) **future-dated cancellation / notice
  periods** — cancellation must be recorded on/after the last day of service, and a
  contract `end_date` mid-period still bills that whole advance period (pre-existing
  RECUR-1 behaviour); (c) **refund payout** — a refund due is recorded on the credit
  but there is no money-out workflow to pay or mark it refunded (`refunded_at` exists,
  unused); (d) **offline / paper signatures** — conversion requires a portal acceptance,
  so a quote signed on paper can't convert (decide whether to allow an attested upload);
  (e) **contract amendments** — re-signing a rate change (the detail page only warns
  when current pricing drifts from the signed terms); (f) **late-fee HST + Ontario
  consumer disclosure** — fee invoices are treated as HST-exempt and rates are guarded
  only against the Criminal Code cap; both need accountant/legal confirmation; (g) the
  quotes-list **"Convert to Project"** row action is still the pre-PROJ cosmetic mock
  (stamps a fake project code, creates no project) — service-contract quotes are now
  routed to the real dialog, but project quotes still hit the mock. **(M?)**
- ~~**MAIL-2 — email addresses as Settings**~~ **✅ SHIPPED (PR #399).** Every
  operational address is now an Admin-editable Setting (Settings → Email
  Addresses; `company_settings` KV, audited), POs send from/print their per-opco
  order address (NISorders@ / NGorders@), the dead "Purchase Order Email" control
  is removed, and the hardcoded `SecurityServices@` is gone from all documents.
- **MAIL-3 — email sending follow-ups** *(deferred from MAIL-1/MAIL-2)*: **true
  per-rep mailbox sending via Google Workspace OAuth** (send as the rep's own
  mailbox rather than one authenticated address with the rep as display-name +
  reply-to — explicitly out of scope per Jay's decision); **bounce &
  spam-complaint handling** (consume Resend/SES webhooks to mark hard bounces and
  complaints); a **suppression list** (never re-send to a hard-bounced/
  complained/unsubscribed address); and a **per-PO operating-company selector** so
  a *standalone* PO (one not attached to a project) can be issued as Guardian
  rather than defaulting to Integrated Solutions — and, if wanted, per-opco order
  addresses for work orders / RMAs (today those send from the client-from
  address). `email_log` (migration 0130) is the foundation the webhook work builds
  on. A `List-Unsubscribe` header is intentionally omitted for now because all
  current sends are transactional; add it if any bulk/marketing mail is
  introduced. **(M)**
- **Clients — SLA engine + client-level holdback config**; the **Contracts tab**
  (placeholder at `ClientDetailView.tsx:406`); a dedicated `/contacts` detail
  route; **[recovered]** a native per-client **communication log** (email/call/SMS).
  **(M)**
- **Settings — Workflow Rules engine** (§6 Phase-2 commitment), **email/PDF
  template editors**, and real wiring for the Notifications / API-Webhooks stubs.
- **Users — employee HR surface** (certifications, territories) beyond techs.
- **Scheduling — SLA auto-enforcement, mobile geolocation clock-in**; **[recovered]**
  cross-resource scheduling (contractors/vehicles/equipment as resources), recurring
  appointment series, and an emergency-dispatch override workflow (reason + audit)
  (`docs/INTENT_RECOVERY.md` §11 P2). *(Cert-expiry auto-block on booking already
  shipped — DES-2.)*
- **Subcontractors — skill+territory matching; lien-deadline tracking**;
  **[recovered]** contractor-side parity with vendors: versioned labor-rate tables
  (effective-dated per-role base/OT/weekend/holiday/travel), a worker manifest with
  per-worker cert verification, and a contractor performance ledger + auto-degrade.
- **Vendors — performance auto-degrade + stored score**; **[recovered]** vendor
  insurance/WSIB expiry tracking + PO auto-block (exists for subs only today).
  *(Banking encryption-at-rest already shipped — SEC-2 #392; vendor onboarding gates
  merged into GATES-1.)*
- **AP-MATCH-1 — 3-way match / price-discrepancy auto-flag [recovered]** (PO ↔ receipt
  ↔ bill; only thin matching in `vendor-bills.ts` today).
- **INV-LOWSTOCK-CRON — scheduled low-stock cron email digest [recovered]** (cron
  infra exists — `api/cron/capture-balance-snapshots` — low-stock was never wired;
  also a handoff commitment). **(M-free)**
- **QUOTE-CATALOG-1 — pre-built assemblies library + master pricebook [recovered]**
  (quote-building productivity catalogs; simPRO parity). **(M)**
- **QUOTE-APPROVAL-1 — threshold-based multi-step quote approval routing [recovered]**
  (`quote_approvals`; today a single approve button, no thresholds —
  `docs/INTENT_RECOVERY.md` §5). Fits the Settings Workflow-Rules engine above. **(M)**
- **Projects — ULC verification in commissioning; handover-package flow.**
- **Dashboard — remaining role templates (4→6) + widget-catalogue breadth.**
- **Bug/polish batch** — QuoteHistoryPanel → shared `formatActivityValue`
  (`QuoteHistoryPanel.tsx:58`); activity UUID→human-label registry
  (`format-activity-value.ts:17`); BrandingThemes' 3 "preview only" controls;
  Clients Export (`ClientsView.tsx:353`); quote letterhead; ProjectEditForm PM
  picker (`ProjectEditForm.tsx:8`); hardcoded-hex cleanup (`po-status.tsx`,
  inline brand-gold); document the Turbopack-only build.
- **UI-arc deferred items** — tracked in the *UI/Dashboard/Gantt initiative*
  section below: base primitives (switch / slider / stepper / date-picker /
  calendar), exotic chart forms, presentation-timeline export, per-widget range
  override, per-opco balance trends, count trend lines, per-resource calendars,
  resource levelling / auto-assignment.

### P3 — catalogued only, no near-term intent

- **Deferred modules — Expenses / Receipt OCR / Payroll-HR** (see below).
- **Training package** (Jay-triggered; see below).
- **Permissions Phase-2 deferrals** — multi-tenant per-tenant rollout, SSO/SAML,
  API tokens, role hierarchy, crews.
- Dead entity-type cleanup (`inventory_product` never emitted).
- **[recovered] SCHED-AUTOSUGGEST — five-dimensional dispatch auto-suggest engine
  [catalogue].** Skill + cert + territory + availability + SLA ranked recommender.
  Aspirational parity scope, **not a commitment** (`docs/INTENT_RECOVERY.md` §11 P3);
  do not mistake for promised work.
- **[recovered]** Scheduling niceties: **travel-time estimates [catalogue]** (also
  collides with the no-paid-subscription constraint — needs a free distance source)
  and **external-calendar (iCS) one-way export**.
- **[recovered]** Permissions admin conveniences: **CSV grants round-trip**
  (export-edit-reimport of the role matrix) and a **self-service `/profile/permissions`
  page** (a user's own effective grants; admin-side computation already exists).
- **[recovered]** Users/HR niceties: **equipment assignments** (trucks/test-kits/
  devices), **sessions view + force sign-out**, **employee map + licence-matrix report**.
- **[recovered]** Settings niceties: **audit-retention / cold-storage config**,
  **operator-configurable sidebar badges**, **settings change-preview** ("affects N
  records; apply new/all" — only the theme `ApplyDefaultDialog` exists today).
- **[recovered]** Dashboard niceties: **per-widget CSV export**, **per-user custom
  landing page**.
- **[recovered]** Clients niceties: **misc-contacts directory** (inspectors/brokers/
  lawyers/ULC) + global search (the `/contacts` route is already tracked under P2),
  **client merge with dual-side audit**, **client-level encrypted banking**.
- **[recovered]** Invoices nicety: **multi-currency invoices + FX-rate snapshot**
  (CAD-only today).
- **[recovered]** Inventory nicety: **un-convert auto-return of committed stock**
  (commit is forward-only today; returns are manual).

### Decided out (recorded — NOT pending work)

- **Built-in General Ledger — DECIDED OUT (Jay, 2026-09-25).** No chart-of-accounts,
  no journal entries, no period close, no bank reconciliation, no FX revaluation, no
  recurring journals. **Reasoning:** Nexvelon uses **QuickBooks/Xero/Sage export
  (roadmap QBO-1) as the accounting system of record** — the ERP computes roll-ups
  (P&L, AR/AP, tax) and hands the GL to the accounting package rather than
  reimplementing one. This resolves `docs/INTENT_RECOVERY.md` §11 (M11 GL, UNCERTAIN)
  and `docs/BUILD_STATE_AUDIT.md` open decision **Q5** in the negative. If a customer
  ever requires a native GL, reopen this as a P1 initiative.

### Confirm-or-drop (UNCERTAIN — verify against the live system, then re-file)

These `docs/INTENT_RECOVERY.md` items could not be resolved from git history; each
needs a quick live-system check to either mark shipped, place at a tier, or drop:
- **`invoices:viewMargin`** — likely folded into `projects.viewFinancialsTab`; confirm invoice-surface margin is actually gated.
- **Admin-exception override audit** (SLA / insurance / WSIB / period-reopen, each with reason) — depends on override actions that don't exist yet; rides on the modules that would introduce them.
- **Commissioning GPS/photo evidence + RLS immutability**; **phase-completion progress-invoice auto-generation** (M6).
- **MFA enrollment** (M2); **Backups pane** (M3 — S3 inputs, no backing table); **photo-on-receive** (M7); **true turnover ratio** (M7 — table exists, ReportsTab still labels it a proxy).
- Handoff decision-forks: **project-vs-site allocation reconciliation**, **free-text `inventory_products.vendor` → vendors FK wiring**, **INV-1c per-vendor-tab metrics**, **Guardian letterhead / `default_opco` auto-select**, **permissions runtime cutover completeness** (static matrix not yet retired).

---

## Post-Build Deliverable — Training Materials (Jay-triggered)

**After the core ERP is functionally complete, Jay will request a
full training package.** It must cover **every user-facing task** in
the ERP — not just the headline features — at a step-by-step,
click-by-click level, written for a non-technical operator and future
employees who have never seen the system.

**Scope:**

- **A written step-by-step guide (per module, per task).** How to
  create a client, a site, a quote; convert a quote to a project; add
  a change order; record a payment, a deposit, a vendor bill; read the
  P&L; run the HST net position; manage attachments and folder trees;
  every permission and admin action; and so on — down to the smallest
  routine task. Nothing is "too obvious to document"; the audience is
  someone on their first day.
- **Learning videos / screen-capture walkthroughs** (or fully scripted
  storyboards + narration that Jay can record himself) mirroring the
  written guide task-for-task, so a user can watch or read.
- **Organized by role** (Admin, ProjectManager, SalesRep, Technician,
  Accountant, ViewOnly) so each user sees only the tasks their role
  actually performs.
- **Delivered as maintainable source** — a Markdown guide in the repo
  under `/docs/user-guide/`, plus a video-script index — so it updates
  alongside the product instead of rotting as a separate artifact.

**Trigger + discipline.** This is triggered **on Jay's signal**, not
automatically. **Do NOT start it early.** Keep it registered here, and
keep its source of truth — `docs/USER_FACING_CHANGELOG.md` — current
on every chunk that touches user-facing behavior (see
`NEXVELON_PRINCIPLES.md` §8, *Documentation currency*). When the
trigger comes, the package is generated from that changelog reconciled
against the live UI, then organized by role. Because this is a
post-build deliverable and not a module in the sequence above, it does
**not** move into a session handoff when "shipped" — it stays here
until Jay triggers it and the guide lands under `/docs/user-guide/`.

---

## Deferred modules (planning captured)

Full future vision documented so nothing is lost; **not built**, build
deferred to after current work.

- **Expenses · Receipt OCR · Payroll/HR** —
  [`docs/FUTURE_MODULES_EXPENSES_PAYROLL.md`](docs/FUTURE_MODULES_EXPENSES_PAYROLL.md).
  Employee/reimbursable expenses (manual-first, feeds job cost + HST +
  reimbursement), an optional pluggable receipt-OCR add-on (no zero-cost OCR
  exists — manual is the always-on baseline), and full Canadian payroll/paystubs
  /HR (serious CRA-compliance arc; tax-engine decision required first). See the
  doc for the consolidated open-decisions list.
- **DEVREG-1 — Device Register (Phase-2 foundation): BUILT** (migration 0136).
  Devices per site (`devices`), per-site floor geometry with an optional plan
  scale (`device_floors`), and the type vocabulary (`device_types`, keyed by
  Riser Studio type ids; **catalog of 62 types loaded by DEVREG-1B**, migration 0137,
  with door typicals marked as door groups; **completed by DEVREG-1C**, migration 0140:
  homes-to preference order, camera field of view, accessories and door-group members). List/detail at `/devices`; CSV/Excel
  import with a dry-run preview and update-in-place re-import. Next:
  **DEVREG-2** Riser Studio project import/export (stores the project JSON per
  site; the type catalog is already loaded); **DEVREG-3**
  BOM → ERP product/pricing map (the Riser catalog carries accessory quantities
  but no pricing). Not yet done: linking commissioning items to devices; plan
  image upload on a floor.
- **Phase-2 feature set (field, design-to-documents, client-facing)** —
  [`docs/PHASE2_FEATURES.md`](docs/PHASE2_FEATURES.md). 23 ideas Jay described
  (Riser Studio, Walk-and-Tap takeoff, handover, 3D Site Viewer, offline, …),
  consolidated into 10 active modules plus one platform decision. Item 17,
  Door Passport, was **dropped** by Jay on 2026-11-16 and is kept there
  recorded as dropped. Almost all of them
  need a **Device Register** that doesn't exist yet. **Not scheduled; core ERP
  work continues first.** **Decided:** AutoCAD output is DXF, not native DWG
  (Jay, 2026-11-15); client content (3D viewer, proof, handover) is delivered
  through a **Living Site Portal**, one durable, revocable, live link per site,
  deliberately *not* a frozen snapshot like the quote portal (Jay, 2026-11-16).
  Still open: offline-first (decide before any field tool),
  the three external tools' integration path, and indoor positioning.

---

## UI/Dashboard/Gantt initiative

Full vision + project handover captured in
[`docs/UI_DASHBOARD_GANTT_VISION.md`](docs/UI_DASHBOARD_GANTT_VISION.md);
**not built** — proceeds as its own multi-sprint arc **after** a read-only
audit of the theming / dashboard / chart infrastructure that already exists.

A market-leading **UI / theming / dashboard / Gantt** layer positioned as a
primary commercial differentiator (match *and* exceed Simpro / Q360 / every
admin template): a "Themes" settings category with many categorized presets +
full user color customization; a fully customizable drag-and-drop dashboard
(templates, every market widget/chart/pattern, per-widget controls); a
full-featured Gantt (dependencies, critical path, baselines, resource
assignment, style templates); and a broad chart + component library drawn from
51 reference screenshots. Honors the no-paid-subscription and honest-data
(§2.8) constraints. First chunk when triggered: **the read-only audit spec.**

**Progress (arc underway).** The theming pass, the dashboard arc (UIDG-5/6/6B →
8/9/10: chart + KPI layers, drag-and-drop layout, per-widget chrome + honest
range wiring, and the widget catalog + templates + quick actions) have shipped.
The **Gantt** now has its foundation: **UIDG-11 (migration 0123)** lands the
schema a real Gantt needs — task-level `start_date`/`end_date`/`percent_complete`/
`parent_id`, typed (`FS`/`SS`/`FF`/`SF`) + lagged dependencies at BOTH the job and
task level (new `task_dependencies` table), job `actual_*` dates, and immutable
baseline snapshots (`schedule_baselines` + `schedule_baseline_tasks`), plus the
typed read/write data layer (`lib/api/gantt.ts`) with cycle/lag/percent
validation. This UNBLOCKS **UIDG-12** (the Gantt UI — collapsible task bars under
jobs, dependency arrows, milestones, baseline overlay), **UIDG-13** (critical path
+ slack, which the typed deps + durations now make computable) and **UIDG-14**
(the resource lane). The existing read-first ProjectScheduleCard is untouched.

**UIDG-12 (delivered).** The interactive Gantt ships at `/projects/[id]/schedule`
— a hand-built themed SVG (no Gantt library): collapsible job rows with task
children, day/week/month/quarter zoom with an adapting two-tier axis, drag-to-move
and drag-to-resize (persisted through the gated task actions; view-only can't
drag) plus keyboard reschedule, typed dependency arrows with lag (violations
flagged), a toggleable baseline overlay (planned vs actual), progress fills,
milestones, a today line, and an honest empty state. All geometry is a pure,
unit-tested lib (`lib/gantt/geometry.ts`); all date/cycle validation stays in the
UIDG-11 data layer. Row virtualization keeps it smooth to a stated ~500-task
ceiling.

**UIDG-13 (delivered).** Critical path + float. A pure, exhaustively-tested
forward/backward pass (`lib/gantt/critical-path.ts`) computes earliest/latest
dates, total + free float, the critical set and the projected finish over the
dependency network — all four link types with lead/lag, job-level dependencies
lifted in via a hammock decomposition, calendar-day arithmetic (stated cost:
weekends aren't skipped), Kahn topo so a malformed cycle reports instead of
hanging, and an honest sparse-network path (no dependencies → nothing marked
critical). The Gantt surfaces it: critical tasks marked (◆ + bold outline, not
colour alone; coexisting with overdue-fill and violated-arrow), a float column +
hover, a critical-path dim toggle, at-risk flagging, and a projected-finish +
variance-against-target banner. Read-only (no rescheduling).

**UIDG-14 (delivered) — the resource lane closes the Gantt arc.** A collapsible
pane below the Gantt (sharing its time axis, scroll and zoom) shows per-person,
per-day allocation against capacity, with over-allocation flagged. Pure,
unit-tested computation (`lib/gantt/resource-load.ts`): PLANNED load from task
assignees (a concurrency count — tasks carry no hours, so none is fabricated) and
BOOKED load from dispatch assignments (real hours); capacity from
`tech_working_hours` minus approved `tech_absences` (a tech with no pattern reads
"no capacity set", never 0); subcontractors appear with capacity "not tracked".
Project-scoped and labelled as such; gated `scheduling:view`. Over-allocation is
conveyed by an icon + count + hatch (not colour alone) in themed status tokens.

**The Gantt arc (UIDG-11 → UIDG-14) is complete.** Deliberately still out of
scope: **resource levelling / auto-assignment** (audit §12 q6, decided out) and
**presentation-export templates** (a later item).

**GANTT-CAL (delivered) — working-day scheduling closes the calendar-days
follow-up.** The critical path, task durations, drag-to-reschedule and the
resource lane now respect an ORG working calendar (working weekdays + holidays,
stored in company_settings; seeded Mon–Fri + Ontario statutory holidays; Admin-
editable under Settings → Working Calendar). One implementation
(`lib/gantt/working-calendar.ts`, a working-day ordinal remap) is shared by all of
them. Existing task dates are never rewritten — only the derived schedule becomes
more accurate — and non-working days are shaded on the axis. The
**calendar-days-vs-working-days follow-up recorded in UIDG-13/14 is now CLOSED.**
(Lag is interpreted as working days; the per-resource calendar variant of 2a — the
assignee's own calendar driving a task — remains a possible future refinement, but
the org-calendar model is the intended long-term design.)

**SNAP-1 (delivered) — balance snapshots.** UIDG-6B could only apply deltas to
Revenue and Cash because AR/AP/WIP/deposits are live point-in-time balances with
no history to compare against. SNAP-1 captures each balance daily
(`balance_snapshots`, migration 0124 — immutable per §2.2, row-per-metric-per-opco-
per-day, America/Toronto boundary), so those four KPIs now carry period-over-period
deltas (with per-metric polarity) and, once ~a week of history exists, trend
sparklines. History begins at deploy (no back-fill); a sparse window reads "building
history" and a missed capture day is detected, not smoothed. Capture runs via a
secured cron endpoint (`/api/cron/capture-balance-snapshots`, Vercel Cron in
`vercel.json`) with a lazy first-dashboard-load fallback. **This is the canonical
home for point-in-time history** — future point-in-time metrics (per-opco balances,
counts, etc.) add a row to this table, never a new one. **Unblocks:** per-opco
balance trends (the `opco` dimension is already provisioned) and count trend lines,
both pure INSERTs with no migration.

---

## Open architectural decisions awaiting design

These decisions get resolved in the design passes for items 2 + 4
(permissions + quotes) — calling them out here so the design pass
has them as inputs.

### Custom-field implementation per entity

How `<entity>_custom_field_definitions` + `<entity>_custom_field_
values` are shaped exactly. Three options on the table:

1. **Two-table per entity** (`quote_custom_field_definitions` +
   `quote_custom_field_values`) — clean queries, but multiplies
   migrations by N entities.
2. **Generic two-table** (`custom_field_definitions` with `entity_
   type` column + `custom_field_values` with `entity_type` +
   `entity_id`) — single migration, but every query needs an
   `entity_type` filter and FK integrity is by-convention not
   enforced.
3. **JSONB column per entity** (a `custom_fields jsonb` column on
   each business table, definitions in a sibling table) — fastest
   reads, but harder to index and the definitions can drift from
   the actual stored shapes.

Decision goes in the permissions design pass (item 2) since
field-level permissions reference the chosen shape.

### Workflow rule format

Phase 2 commitment per `NEXVELON_PRINCIPLES.md` §6. v1 modules ship
with sensible defaults hard-coded; the data-driven workflow engine
gets designed once we have two modules' worth of rules to observe.
Likely shape: a `workflow_rules` table with `trigger_event` (typed
event from the bus) + `condition` (DSL or sandboxed JSON predicate)
+ `actions` (sequence of action specs). Decision deferred to after
Quotes v1 + Projects v1 are running with hard-coded rules.

### Field-level permission storage model

Three options:

1. **A `field_permissions` table** (resource + field_name + role +
   action). Simple, but every form has to query it per render.
2. **A `field_visibility` JSON blob on the permission row** —
   per-grant rather than per-field. Better for caching but harder
   to audit.
3. **Implicit denial via field_permission overrides only** — by
   default every field is visible per the resource-level grant;
   `field_overrides` table only stores the hidden ones. Saves rows
   in the common case but requires a careful "is this field in the
   override list" check.

Decision goes in the permissions design pass (item 2).

---

## Open product decisions deferred from earlier conversations

These were raised during Session B and parked because the
permissions module changes the answers. Revisit in the design
pass for item 4 (Quotes v1).

### `quote_shares` table necessity

Originally proposed for sharing a quote with a client via a
tokenised link. With the per-user permissions system, "share" might
decompose into either (a) a per-quote permission grant to a
`ClientPortal` user, or (b) a token-bound public-read view. The
right shape depends on whether ClientPortal users get accounts vs.
anonymous link clicks. Most likely outcome: the table is redundant
with the new permissions system and gets dropped. Defer the
decision until the permissions design pass.

### `unit_label` enum vs. freeform `text`

Quote line items have a unit ("ea", "ft", "hr", "license"). Enum
gives consistency for reporting; freeform gives integrator
flexibility for one-off units. Likely answer: short enum
(`ea` / `ft` / `m` / `hr` / `license` / `lot`) seeded into a
`unit_labels` lookup table per §6, plus a freeform
`unit_label_custom` text override gated by a permission. Lets the
default reporting roll up cleanly while the operator can express
"per cabinet" or "per cleanroom" when they need to.

### Currency at quote-level vs. client-level

A single client may have CA + US sites. Quote-level is more
flexible but creates aggregation friction in client-tier and
dashboard reporting. Likely answer: client default + per-quote
override, both surfaced in the UI. Decision goes in the Quotes
v1 design.

### Discount granularity

Line-item, section, total, or all three? Affects margin
calculation, audit log shape, and how the §3 reference floor
(Sedona Office, Wisetrack, simPRO all support all three) is met.
Likely answer: all three, with section-level being the default UI
surface and line/total being progressive disclosure.

### Company-profile data source (PDF letterhead)

`components/modules/quotes/builder/QuoteDocument.tsx` currently
renders a placeholder line "Configure address in Settings → Company
Profile" — the hardcoded fake contact info was removed in commit
`91677d6`. The proper wiring needs a `company_profile` table (single
row, Admin-managed) that the Settings → Company Profile pane
persists to and the PDF letterhead reads from. Likely shape: a
`settings_company_profile` table with one row + `singleton_id`
check constraint. Goes alongside Quotes v1 since the PDF needs it.
