# USER_FACING_CHANGELOG.md

> **The running record of what a user can do in Nexvelon.** One line per
> user-visible task, written from the operator's point of view — what they
> can now do, can no longer do, or do differently — **not** how it was built.
>
> **This is a launch-gate rule, not a nicety** — see `NEXVELON_PRINCIPLES.md`
> §8 (*Documentation currency*). Every chunk that adds, removes, or alters a
> user-facing task appends a line here. Refactors, test-only PRs, and internal
> migrations add nothing — this log tracks the *product surface*, not commit
> volume.
>
> **Why it exists:** the end-of-build training package
> (`NEXVELON_ROADMAP.md` → *Post-Build Deliverable — Training Materials*) is
> generated from — and reconciled against — this changelog plus the live UI.
> A task that isn't recorded here is a task a new employee never gets trained
> on. Keep it current; never let it fall behind the product.
>
> **Format:** newest at the top of each module. Group by the module/surface a
> user would look under, not by PR. When a later chunk changes the same task,
> correct the line in place — but don't rewrite history to tidy it.

---

## ⚠️ Backfilled section (not logged live)

> The entries below were **reconstructed after the fact** from the merged PR
> history (roughly PRs #290–#323), because this log did not exist while that
> work shipped. They are high-level — one line per major capability, not the
> granular per-click record the rule asks for going forward. Treat them as a
> starting index for the training package, to be fleshed out against the live
> UI when training is triggered. **From the next user-facing chunk onward,
> entries are logged live and belong under the "Live entries" section below.**

### Quotes

- Users can create a multi-section quote with live per-line margin, pick the
  client and site, and see quote totals and margin math update as they edit.
- Each quote gets a sequential, per-entity quote number; users can edit the
  quote's date and number, and duplicate an existing quote as the basis for a
  new one.
- Users can export a professional multi-page quote PDF (cover, scope of work,
  4-page terms & conditions) with configurable text weights and font sizes.
- Users choose a quote's intended conversion target (job vs. project) and set
  billing to "Same as Site" via a radio option.

### Projects & Jobs

- Users can open a converted quote as a real project with a live status
  (lifecycle: active / on hold / substantially complete / closed / cancelled)
  and edit the project header.
- Every project has a Main Job plus any number of Change Order jobs; users can
  view a project's Jobs table, open a Job detail page, and create/edit/delete
  Jobs.
- Users can edit a Job's line items (parts and labour) and see a
  Quoted-vs-Estimated-vs-Actual variance panel with per-leg cost and margin,
  where "actual" cost derives from real inventory, labour, and invoices.
- Users can move a Change Order between projects, promote a Change Order into
  its own project, and move a project to a different site (reparenting).
- Users can organize project files in a folder tree with three lens views
  (project / site / job).

### Financials — Invoices & AR

- Users create invoices from a project's Financials tab, add manual lines,
  pull cost-center draws at a full or partial percentage, and bill project
  materials; then issue the invoice (which stamps a number) or void it.
- Users can record full or partial payments against an issued invoice (with
  method, date, and reference), see the running balance and paid-to-date, and
  the invoice status moves itself between sent / partially paid / paid.
- Users set an invoice due date, and overdue invoices are flagged wherever
  they appear.
- Users see a real Financials dashboard: invoiced vs. collected, outstanding
  and overdue AR, holdback retained, deposits held, open-project contract
  totals, and blended margin.
- Users see AR aging by client (current / 1–30 / 31–60 / 61–90 / 90+), open a
  printable client statement of account, and export AR aging to CSV for the
  bookkeeper.

### Financials — Deposits

- Users record a deposit/retainer collected on a project, hold it as available
  credit, and apply it against that project's invoices; applied deposits show
  as a distinct non-cash credit and can be un-applied.

### Financials — Vendor bills & AP

- Users record vendor bills (optionally against a purchase order, which
  inherits its project/job), pay them full or partial, and void unpaid bills;
  a bill's status moves itself between received / partially paid / paid.
- Users see AP aging by vendor, open a printable vendor statement, export AP
  aging to CSV, and see "ordered vs. billed vs. left to bill" on a purchase
  order.

### Financials — Tax (HST)

- Users see the net HST position per operating company (Integrated Solutions
  and Guardian filed separately): HST collected less input tax credits from
  vendor bills, shown as net owing or refund due, with an "export HST return
  (CSV)" for the bookkeeper.
- When recording a vendor bill, users can set the claimable HST (ITC) — it
  defaults to the full tax and can be reduced for partial-ITC items — and set
  the entity on a standalone (no-PO) bill.

### Attachments & files

- Users can upload and download attachments (quotes, products/parts, project
  folders) reliably in Safari.

---

## Live entries

> Append here from the next user-facing chunk onward, newest first, grouped by
> module. Keep each line user-POV and terse. Example:
> *"Users can now set a payment reminder cadence per client from the client
> detail page."*

### Security — deleting audit history is always recorded (no "no trace" option)

- **Admin's five history-delete buttons have one behaviour.** Deleting a quote history
  entry, a quote's whole history, a settings history entry, a stock movement, or a
  part's whole movement history now always asks for a reason (required) and records
  who, when and exactly what was erased under Settings → Deleted Audit Records. The
  "delete with no trace" choice is gone.
- **The record of deletions can't be edited or deleted** by anyone, Admin included.
- **A part with stock movement history can no longer be deleted.** Before, deleting a
  part (anyone with Inventory → delete, Warehouse included) silently erased its whole
  movement history. Now the delete is refused and the history is kept.

### Security — project cost no longer shows through other screens (cost-leak fix)

- A figure about a project now needs the **projects: see cost** switch on every
  screen, not just the project's own Financials. Without it (Project Manager,
  Warehouse, View-only by default), these show "—" in place of the money:
  - the project page's **Materials cost**, per project and per cost centre;
  - a job's **Materials spent** and the **totals of its purchase orders**;
  - **POs tagged to a project or job**: the total in the PO lists, and the line
    costs and tax when the PO is opened. The PO's **PDF** can't be built without
    the switch. Warehouse can still open and receive the PO;
  - Inventory → **Allocations** (stock sitting on projects): all values;
  - a part's page: the **cost of lots that are on a job**, and the cost on
    **purchase history rows from project POs**. The lot and its job location
    still show;
  - **vendor bills attributed to a project or job**: subtotal, tax, total, paid
    and balance, and the sums that include them. The bill itself still lists;
  - **billable materials** when building an invoice: the lot cost.
- Saving a project PO whose costs you can't see keeps the costs already on it.
  New lines take the part's default cost.
- **Activity log:** cost changes (part default cost, lot cost, subcontractor rate,
  tech cost rate, job-line cost) show "••••" for the values unless you hold the
  matching cost switch. Who changed it, and when, still show.
- Admin and Accountant see everything as before.

### Security — the database now enforces who can change what (PERM-DB-2)

- **Changes need the right permission everywhere.** Settings lists, parts, stock,
  vendors, subcontractors, purchase-order lines, bill payments, tech schedules and saved
  reports can only be changed by people the app already lets change them, even through a
  direct API call. Before, any signed-in account could write to them directly. Nobody
  can do less in the app than before.
- **History can't be rewritten.** Quote history, settings history, permission changes
  and stock movements can only be added to. Nobody can edit or delete them directly,
  Admin included.
- **Deleting history is always recorded.** When an Admin deletes history (a quote
  history entry or a whole quote's history, a settings history entry, a stock movement
  or a part's whole movement history), they must type a reason, and the deletion is
  recorded permanently with who, when and exactly what was erased, under Settings →
  Deleted Audit Records. *(Corrected by the entry above: the "delete with no trace"
  option that briefly shipped here has been removed.)*
- **Scheduled reports:** only the report's owner or an Admin can add recipients, and only
  an Admin can add someone whose account email is outside the company.
- **Technicians' personal records:** absences (including sick days) and certifications
  can now be seen only by that technician, Admin, and anyone with **Scheduling →
  viewInternal** ("see technicians' personal records"). Project Managers have it by
  default; you can give it to any role or person.
  - In Settings → Techs, link each tech to their login so they can see their own records.

### Inventory — manual stock changes need a reason; three named stock switches (PERM-GRANULAR-1, Step 3 addendum)

- Three separate switches, each settable per role and per person:
  - **Inventory → delete:** delete a part from the catalogue.
  - **Inventory → adjustStock:** add or remove stock manually (Add stock; Delete unit).
  - **Inventory → reverseReceipt:** reverse a received PO.

  In Users & Permissions the two new columns apply to Inventory only; other rows show
  "—". Warehouse holds all three.
- Adding stock manually, deleting a stock unit and reversing a received PO now require a
  **reason**. The system records it with who did it and when, and the record can't be
  edited or deleted afterwards.
- Every such change is listed under **Stock adjustments** on the part's page and in a
  new **Stock adjustments** report (Reports → Operational), with who, when and why.

### Roles — Warehouse and Accountant set up; Sites and stock tasks have their own switches (PERM-GRANULAR-1, Step 3)

- **Sites** has its own view switch (Sites → view), separate from Clients. Everyone who
  saw Sites still does. You can now give someone Sites without Clients.
- **Stock tasks:** deleting a part (Inventory → delete), adding stock manually (Inventory
  → manage) and reversing a received PO (Purchase Orders → delete) are three separate
  switches. Before, all three were Inventory → delete.
- **Warehouse role:**
  - Sees: Projects (never quotes, never a project's money), Sites, Inventory (full,
    including the three stock tasks), Purchase Orders, Returns, work orders, Scheduling,
    Vendors and Activity, company-wide.
  - Doesn't see: Clients, Service Contracts, Quotes, Invoices / payments, vendor banking,
    Reports, Devices, or subcontractor rates.
- **Accountant role:**
  - Sees: company-wide, plus every service contract whoever sold it; everything
    financial, Quotes with margin, project cost, Inventory, Purchase Orders, Returns,
    Reports and Vendors.
  - Doesn't see: Scheduling or Devices.
- Every "no" is a switch you can turn back on for the role or for one person.

### Permissions — subcontractor rates and vendor banking have their own switches (PERM-GRANULAR-1, Step 2.4)

- **Subcontractor labour rate:**
  - Seeing a subcontractor's default labour rate needs **Subcontractors → viewCost**;
    without it the rate shows as "—".
  - Changing the rate needs **Subcontractors → editCost**; without it a save keeps the
    stored rate.
  - Before, anyone who could see subcontractors saw the rate, and anyone who could edit
    one changed it.
- **Vendor banking:** changing a vendor's bank account number needs **Vendors → manage**.
  Before, it came with inventory create / edit. Seeing it still needs Financials → view.
- Everyone keeps what they had. The rate is visible to Accountant, Project Manager,
  Technician, View Only and Warehouse; Project Managers can change it; Project Managers
  and Warehouse can change vendor banking. Turn any of these off per role or per person.

### Permissions — changing quote cost has its own switch (PERM-GRANULAR-1, Step 2.3)

- Changing a quote line's cost or margin now needs **Quotes → editCost** (plus Quotes →
  viewMargin). Before, anyone who could edit a quote and see its margin could change it.
- Project Managers hold it, so nothing changes for them. Someone who can see margin but
  not change cost can still edit the quote: cost stays as stored, and margin
  recalculates from their selling price.
- Sales Reps are unchanged. They don't see cost, and existing costs are kept when they
  save.

### Permissions — changing inventory cost has its own switch (PERM-GRANULAR-1, Step 2.2)

- Changing a part's default cost, a stock lot's unit cost, the cost on a manual or
  received lot, or a purchase-order line's cost now needs **Inventory → editCost** (plus
  Inventory → viewCost). Before, it came with Inventory → edit / create.
- Admin, Project Managers and Warehouse hold it, the same people who could change these
  costs before. Turn it off for a role or one person to let them edit parts, stock and
  POs without changing what anything costs.
- Fixed: someone who could edit a part but not see its cost used to wipe the part's
  default cost on save. The stored cost is now kept. For people without editCost, PO
  lines keep their saved cost and new lines and lots take the part's default cost.

### Permissions — seeing financial figures is separate from changing them (PERM-GRANULAR-1, Step 2)

- Seeing company P&L, margin, profitability, the business snapshot, HST / ITC, T5018 and
  yearly subcontractor payment totals now needs **Financials → viewCost**. Before, it
  needed Financials → edit, the same switch that changes invoices and bills.
  Financials → edit is now for changes only.
- Seeing project-level money (the projects table on Financials, project P&L, WIP, and the
  WIP dashboard tile and its history) now needs **Projects → viewCost**, like the rest of
  project cost.
- The same people see the same things as before: Admin and Accountant hold both view
  switches. You can now let someone see these figures without letting them change
  anything.

### Security — project costs have their own switches (PERM-GRANULAR-1, 1d)

- Project cost now has two switches in Users & Permissions, settable per role and per
  person: **Projects → viewCost** (see cost) and the new **editCost** column (change cost).
  - Admin sees and changes project cost. Accountants see it but can't change it.
  - Everyone else, Project Managers included, sees no cost by default.
  - The two switches are independent. A person or role granted `viewCost` reads cost
    but still can't change it until `editCost` is also granted.
- "Project cost" means: line items' unit cost (and quoted cost), labour rates and
  amounts, techs' default cost rates, margin snapshots, and the cost side of the project
  cost rollup, WIP and the performance board.
- Without `viewCost` these show as "—" (never $0), and can't be read around the app
  either. Selling prices, contract values and labour hours are unchanged.
- Without `editCost` a line item's unit-cost field is read-only. Logging, editing or
  deleting labour, converting a completed booking to labour, and taking or deleting a
  margin snapshot also need it. By default only Admin can do these. Accountants could
  log labour before; grant them `editCost` if they should again.
- Converting a quote to a project still copies the quote's costs onto the job, whoever
  converts it. Cloning a line keeps its cost.
- Techs (Settings → Techs) can only be changed by Admin, as the screen already allowed.

### Security — switching a module off now really hides it (PERM-GRANULAR-1, module gate)

- When a role or one person has a module switched off (Quotes, Projects, Invoices &
  Financials, Purchase Orders, Returns, Devices, Scheduling, Service Contracts), that
  module's records can no longer be read or changed around the app either, even at
  company-wide visibility. Before, the module only disappeared from the menu and pages.
- Record visibility levels still decide *which* of a module's records someone sees; the
  module switch now decides *whether* they see any.
- Clients and sites are unchanged: other modules show them as context.
- Nothing anyone sees today changes. (Vendor bills not tied to a project now need
  Financials, as every other bill already did.)

### Security — two holes closed (PERM-GRANULAR-1, urgent part)

- A Sales Rep (or anyone without "see margin" / "see internal notes" on quotes) no longer
  receives quote line costs, margins or internal notes behind the Quotes list. They were
  hidden on screen but sent to the browser; now they are not sent at all. Nothing on screen
  changes.
- Permanently deleting a client or site can no longer be done by going around the app. It
  still works exactly as before for Admins from the client and site pages.

### Users & Permissions — company-wide visibility for back-office roles (SCOPE-5)

- **A new "Record visibility" panel** sits at the top of Role baselines and of each person's
  permissions. It replaces the bare `records` row of the grid and says, in words, what each
  choice shows.
- **Three levels:** *Own only* (the default), *All on their sites*, and the new
  **Company-wide**. Company-wide shows every client, site, quote, project, invoice, payment and
  purchase order with no sites assigned, for Accountants, Warehouse and dispatch work.
- **"See all service contracts" is a separate switch.** Company-wide does not include service
  contracts; turn the switch on as well for someone who bills recurring revenue. Without it, a
  contract is still seen only by Admins, its seller and the people it's shared with.
- **Both can be set for a whole role or for one person.** A person can be set above or below
  their role, or left on "Same as role". A reason is asked for each per-person change, and
  every change is listed in the permission history.
- **Nobody's visibility changed.** Every role is still at the level it had; Admins choose who
  gets Company-wide and the contract switch.
- **People at Company-wide see a line saying so** at the top of the app, including whether
  service contracts are in it.
- **"Who can see this contract" now lists the people who see every contract** through the
  switch, so they don't need a share.

### Service contracts & commissioning — who sold it, and who signed it off (SOLD-BY-1)

- **Every service contract now records who sold it.** "Sold by" is on the create form. It
  starts as you but you can pick the rep who closed the deal. Converting a quote starts it as
  the quote's owner.
- **A contract belongs to the person who sold it.** Only Admins, the seller, and people it's
  shared with can see it, not other reps or anyone else on the same site. If you enter a
  contract for someone else, you won't see it afterwards; the form tells you before you save.
- **Admins can share a contract** with specific people or roles from "Who can see this
  contract" on the contract page, and remove them again. It works like "Who can see this
  client".
- **Only an Admin can change who sold a contract.** Every change shows in the contract's
  history.
- **Each commissioning check now records who completed it and when**, captured when the result
  is set. It shows under the check and in a new "Signed off" column on the commissioning
  certificate. Checks completed before this change say "Not recorded".

### Clients — a client belongs to the company, not to whoever added it (SCOPE-4)

- **Admins now choose who can see each client** in a new "Who can see this client" panel on the
  client page. It works like "Who can see this site": pick several people and roles, see chips,
  and remove anyone's access with one click. Every grant and removal is in the client's history.
- **Adding a client still gives you access straight away**, through a grant an Admin can remove
  like any other. Removing it takes the client away, even from the person who added it.
- **Who added a client is still shown**, as a record. It no longer gives that person access.
- **The panel says when a removal won't hide the client.** Someone who still holds one of the
  client's sites keeps seeing it, and their row says so, e.g. "also sees this client through 2
  assigned sites". People who see the client only through its sites are listed under the panel.

### Quotes — no two quotes share a number, and an old number still finds its quote (DATA-FIX-3)

- **The two empty duplicate quotes were renumbered:** the blank Excelligent Care quote is now
  Q-260723 and the blank Trade name XYZ quote is now Q-260724. The real quotes keep Q-260720
  (Waterloo) and Q-260722.
- **Searching a quote's old number still finds it**, in the quotes list and in global search,
  which shows "Previously Q-…".
- **Changing a quote's number now keeps the old one** and records old → new in the quote's
  history.
- **The database now refuses a second quote with the same number.**

### Clients — Sales Reps can add their own clients and sites (SCOPE-3)

- **Sales Reps can now add a client, and see it straight away.** A client you add is visible to
  you even before it has a site.
- **Sales Reps can add a site to a client they can see, and are given that site automatically.**
  It shows up under "Who can see this site", where an Admin can remove it like any other.
- **Reps still see only their own work.** A rep sees the clients they added and the sites they
  hold, not other reps' clients, and none of the clients that already existed.
- **"Add client" and "Add site" are now two separate permissions** in Users & Permissions, so
  each can be turned on or off per role or per person.

### Quotes — two quotes can no longer share a number (DATA-FIX-1)

- **Every new quote gets its own number.** A new quote could save a second, empty copy of itself
  under the same number. That is how two Q-260720 quotes appeared.
- **You can't give a quote a number another quote already uses.** The "Save with duplicate"
  option is gone; you're asked to choose a different number.
- **Duplicating a quote from the list gives the copy the next quote number**, not a date-time
  number.
- **No existing quote was changed.** The two pairs that already share a number (Q-260720 and
  Q-260722) are waiting for Jay to choose which quote in each pair gets a new number.

### Security — a hidden module can't be reached another way either (PERM-ENFORCE-1)

- **If a module is hidden from your sidebar, the app now refuses it everywhere, not just on its
  page.** Before, someone without access could still get Vendors, Purchase Orders, Returns,
  Devices, Reports and Activity by calling the app's functions directly.
- **Project pages no longer show an Invoices section to people without Financials access.** It
  used to list the project's invoices to anyone who could open the project.
- **Permission changes you make in Users & Permissions now apply to everything the app does**, not
  only to which pages show.
- **Nothing changes for anyone's normal work:** every role keeps everything it could do before
  within the modules it has.

### Everywhere — you see your own records, not other people's (SCOPE-2)

- **Everyone except Admins now sees only their own records:**
  - quotes they own;
  - projects they manage or created;
  - service contracts, invoices, purchase orders, returns, devices and schedule jobs they created;
  - anything on their own projects.
  This applies on the sites assigned to them, and everywhere: lists, search, record pages,
  dashboard numbers, reports and exports. Two reps on the same site no longer see each other's
  work.
- **The line at the top of every page now says "Only your own records are shown."**, so a short or
  empty list explains itself.
- **Admins choose the level.** In Users & Permissions → Role Baselines, tick **records · viewAll**
  for a role so its people see every record on their sites, or grant it to one person from their
  permissions. It's audited and takes effect straight away. Admins always see everything.
- **Commissioning items are not yet limited this way.** They record no person at all, so for now
  they show to anyone holding the site.
- **Fixed:** a signed-in user could give themselves extra permissions behind the scenes. Only
  Admins can now change anyone's permissions.

### Sidebar — modules you can't use are gone, not greyed out (NAV-1)

- **The sidebar shows only the modules your role can use.** Modules you can't
  use are no longer listed in grey; they're simply not there.
- **Sales Reps no longer have** Devices, Vendors, Subcontractors, Purchase
  Orders, Returns/RMAs, Reports or Activity. Every other role keeps what it had.
- **Opening a module you can't use** (an old link or a typed address) shows "You
  don't have access to <module>. Ask your administrator." instead of the module.
- **Admins decide which modules each role sees,** in Users & Permissions → Role
  Baselines (each module's **view** box). Devices, Vendors, Purchase Orders,
  Returns/RMAs and Activity now each have their own box, so a role can have
  Inventory without Vendors, for example. The sidebar follows on the next page
  load. Admins always see every module.

### Dashboard — everyone except Admins sees their own numbers (DASH-1)

- **Your dashboard now shows your own figures**, not the company's:
  - Open quotes and Quotes by status count only quotes you own.
  - Active projects counts only projects you manage or created.
  - Recent activity shows only what you did.
  - Alerts cover only your own projects.
  All of it stays within the sites assigned to you. Two reps on the same site
  each see their own numbers.
- **Company-wide figures are removed from your dashboard**, not shown as 0:
  - revenue, cash, receivables, payables, deposits, WIP, HST and margin;
  - the revenue trend and top clients;
  - inventory health and technician utilization;
  - subcontractor compliance, today's dispatch and certification alerts.
  A note at the top explains what you're seeing, and that a 0 means you have
  none yet.
- **Admins see the whole business, as before.**
- **Admins choose who sees company-wide figures.** In Users & Permissions →
  Role Baselines, tick **Dashboard → View all** for a role, or set it for one
  person from their permissions. It takes effect on their next page load.

### Sites — give several people and roles access in one go (SCOPE-1B)

- **"Who can see this site" now takes several picks at once.** Choose any mix of
  people and roles, check them as chips (remove any you picked by mistake), then
  press **Grant access** once. Either everyone you picked gets access or, if
  something goes wrong, nobody does. Each grant still shows on the site's
  activity.
- **One search box finds people and roles together.**
- **Anyone who can already see the site is marked "Already granted"** instead of
  disappearing from the list.
- **A role shows how many people hold it today**, e.g. "Everyone with the Sales
  Rep role · 2 people". A role grant also covers anyone given that role later.
- **Picking someone whose role already has access is allowed,** with a note that
  it's already covered by that role.
- Removing access is unchanged: one row at a time.

### Clients, sites and everything on them — people see only the sites assigned to them (SCOPE-1)

- **Everyone except Admins now sees only the sites assigned to them**, and only the
  records on those sites: quotes, projects, jobs, invoices, contracts, devices,
  schedule, files and activity. A client shows up only if you hold at least one of
  its sites, and on that client you see only your sites. Search, dashboard counts,
  report runs and exports follow the same rule. Admins still see everything.
- **A new user sees nothing until an Admin assigns them sites**, and every page says
  so: "No sites are assigned to you yet…". Anyone with sites sees "Showing records
  for the N sites assigned to you." at the top.
- **Admins assign sites from the site's page**, under "Who can see this site": to one
  person, or to everyone with a role. Removing access is one click. Each change is
  recorded on the site's activity.
- **Only Admins can add clients and sites.** Where the "Add client" / "Add site"
  buttons were, others see "Only an Admin can add clients and sites."
- **Only Admins can approve a quote.** Project Managers could before; they can't now.
- **Sales Reps create quotes on their own sites only.** A quote must have one of
  your sites before it saves; a quote with no site is visible only to Admins.
- **Scheduled report emails go to Admins only.** A scheduled report runs over the
  whole business, so it can't be limited to one person's sites. A schedule owned by
  anyone else is paused with that reason; anyone can still run the report themselves
  from Reports, scoped to their sites.

### Users & Permissions — roles can be edited and every real role can be invited (PERM-FIX-1)

- **Edit on a role card now opens that role's permissions** (the Role Baselines
  editor, already open on the right role). Changes save straight away, apply to
  everyone with that role, and are recorded in the permission audit.
- **Each role shows how many people actually hold it.** It used to say 0 for every
  role. Someone with Lead Technician is counted under Technician, and Dispatcher
  under Project Manager, because those are the permissions they get, and the card
  says so.
- **You can invite any of the 8 roles:** Admin, Sales Rep, Project Manager,
  Technician, Subcontractor, Accountant, View Only and Warehouse. "Coming in
  Session B" is gone. Lead Technician, Dispatcher and Client Portal aren't offered,
  because they don't have permissions of their own yet; the Roles tab lists them
  and explains what each would get.
- **The Roles and Permissions Matrix tabs now show the permissions the app
  actually enforces** (e.g. Project Manager: 26 of 121), not a longer list that
  was mostly for display. The matrix has an Edit link per role.
- **Removed: the "Duplicate" button on role cards.** It said "Cloned" but never
  created anything; custom roles aren't supported.
- **The "Audit log" button at the top now opens the Activity Log tab**, the
  Users tab can filter to Terminated users, and the header's "active" count no
  longer includes people who haven't accepted their invitation yet.

### Devices — each type now shows what it connects to and what it needs (DEVREG-1C)

- A device's page now shows, from Riser Studio's catalog:
  - **what its type homes to**, in order of preference (e.g. a camera: a PoE
    switch, then a rack), or that it is itself a head-end;
  - a camera's default **field of view and range**;
  - its **accessories** with quantities (e.g. a dome camera: a mount / backbox,
    2 RJ45 connectors, a 1 m patch cord). "None" is shown where a type genuinely
    has none, and "not given" where the catalog doesn't say.
- A **door group** (typicals A–D) lists its member devices and where each sits
  relative to the door.
- Still no prices; those come with the product mapping.

### Quote links and scheduled jobs work again (fix)

- **Clients can open the quote link you send them again** without an account. Until
  now, a client who wasn't signed in to Nexvelon was sent to the staff sign-in page
  instead of seeing their quote and its PDF.
- **Scheduled jobs run again:** the daily balance snapshots, recurring-contract
  invoices and scheduled report emails. They were being turned away at the sign-in
  page instead of running. Missed recurring-contract invoices and missed scheduled
  reports are caught up on the next run (a late report says so);
  missed balance-snapshot days stay missing (the gaps show on the trend, nothing
  is filled in).

### Devices — Riser Studio's device types are now loaded (DEVREG-1B)

- The device type list now holds all **62 Riser Studio types** (cameras, readers,
  door hardware, intercom, intrusion, fire, network and electrical), in the same
  order and with the same ids as Riser Studio. Devices of these types no longer
  show as "unmatched", and the Type filter and the type box when adding a device
  list them all.
- **Door typicals (A, B, C, D) and Door** are shown as **door groups**, not single
  devices: a door group is the door plus its reader, strike, contact and so on.
  Importing one gives a note saying so.
- Each type carries Riser's label prefix, default mount height and default cable.
  Types still have no prices.

### Devices — a register of every device installed at a site (DEVREG-1)

- A new **Devices** page lists every device recorded at your sites: cameras,
  readers, door contacts, panels and so on. Filter by site, project, building,
  floor, type or system, and search by label, model or IP address.
- **Add a device by hand**: label (e.g. CAM-01), type, model, which floor it's on
  and where, mount height, cable, what it homes to and, for network devices, IP,
  switch, port, VLAN, recorders and PoE injector. A door contact simply has no
  network details; nothing is filled in for you.
- **Import a device schedule** from a CSV or Excel file. You get a preview first
  showing, row by row, which devices will be added, which updated and which have
  problems, and nothing is saved until you press Import. Importing the same
  schedule again **updates** the devices already there instead of adding them
  twice. A blank cell never clears a value, and a bad row is skipped and
  reported without stopping the rest. A "Download template" button gives you the
  column layout.
- A device whose type isn't in the type list is kept **exactly as written** and
  marked **unmatched**; it is never swapped for a similar-looking type.
- Two buildings on one site can each have their own CAM-01; within one building
  a label is used once.
- Each device page shows everything recorded about it, which project and
  operating company it belongs to (or "Opco not determined" when that can't be
  known for certain), and **where the record came from**: added by hand,
  imported, or (later) from Riser Studio or the as-built viewer.
- **Floors**: pick a site on the Devices page to set up its floors. If you enter
  a floor plan's real-world size and position, a device's location can be shown
  both in metres and on the plan. If you don't, the app says the scale is unknown
  rather than guessing.
- Adding, editing, removing and importing devices all appear in the activity
  history. Removing a device keeps its history.
- Who can do what: anyone who can view projects can view devices; editing and
  importing need project edit rights; removing a device needs project delete
  rights.

### Everywhere — dates and times now show in Toronto time (TZ-1)

- Dates and times across the app — the signed-quote PDF, activity and audit
  timelines, the client portal, emails, schedules, invoices and more — now display
  in **Eastern (America/Toronto)** time, not the server's UTC. Previously a quote
  signed at 5:00 PM Toronto showed 9:00 PM.
- The **countersigned quote PDF** — the legal record of when a client accepted —
  now states the correct local time **with the zone named**, e.g. *"September 28,
  2026 at 5:07 PM EDT"*. Daylight saving is handled automatically (EDT in summer,
  EST in winter).
- Nothing you signed before was stored wrongly — the times were always recorded
  correctly; only their on-screen display was off, and that's now fixed.

### Email — you can now set the addresses the system sends from (MAIL-2)

- A new **Settings → Email Addresses** screen (Admin only) lets you change every
  address the system uses — the address client quotes are sent from, the address
  that keeps a copy of every client email, the per-company purchase-order
  addresses, the inquiries address, and the system/sign-in address — **without a
  developer or a deploy.** Each field explains in plain words what it does, an
  invalid address is refused, and you're warned if an address isn't on
  nexvelonglobal.com (which would stop mail from being delivered).
- **Purchase orders now use the right company's address.** An Integrated
  Solutions PO sends from and prints `NISorders@`; a Guardian PO uses `NGorders@`
  — decided by the project the PO belongs to. A PO not tied to a project uses
  Integrated Solutions.
- **Commissioning certificates and pickup slips no longer print a contact
  email**, and the old `SecurityServices@` address (which was never in use) has
  been removed from every document.
- The old **Settings → Purchase Order Email** control has been removed. After the
  previous email change it no longer affected anything — it reported "saved" but
  did nothing — so it's gone; the per-company order addresses above replace it.
- Every change to an email address is recorded in the settings audit log (who
  changed what, from what, to what).

### Email — quotes and documents now come from the company address, as you, with a copy kept (MAIL-1)

- Every email the app sends to a client, vendor or subcontractor — quotes,
  purchase orders, work orders, RMAs, invitations, onboarding notices — now goes
  out **from a single company address** (`quotes@nexvelonglobal.com`) with **your
  name as the sender** ("Jane Rep via Nexvelon"), and **replies come back to you**
  (your own email), so a client who hits reply reaches the person who sent it.
- **You automatically keep a copy of every client email**, BCC'd to
  `quotes@nexvelonglobal.com` — nothing you send to a client is invisible to the
  company.
- **If an email fails to send, you'll know.** On the quote's Client portal panel,
  a failed send now shows a clear warning (the link is still created — copy it and
  send it another way), and every send attempt (success or failure) is recorded,
  so "did the client ever get it?" can be answered from the system.
- Behind the scenes this also improves the odds your mail reaches the inbox
  rather than junk (plain-text alongside the styled version, real links on the
  company domain, no shorteners). Inbox placement also depends on your domain's
  DNS and reputation — see `docs/EMAIL_SETUP.md` for the one-time setup and how to
  verify it.

### Quotes — the client sign page reads better and requires the authorisation tick (QUOTE-PORTAL-3)

- When a client opens their quote link, they now see **one full page of the quote,
  fitted to their window, with a scrollbar** to move through the rest — instead of a
  cropped sliver of the top. It reads well on a computer and on a phone (it renders
  the pages as images, so it works reliably in mobile Safari), and the "open the full
  PDF in a new tab" link is still there.
- **The authorisation checkbox is now required.** "Accept & sign" stays disabled — and
  now tells the client exactly what's still needed (name, title, signature, or ticking
  the statement) — until the client confirms *"I am authorised to accept this quote on
  behalf of [client], and I agree to the pricing and terms shown above."* This is
  enforced on our side too, so an acceptance can't be recorded without it, and the exact
  wording the client agreed to is saved on the acceptance record.

### Quotes — choose who receives a quote, send it two ways, and get the signed copy back (QUOTE-PORTAL-2)

- When you send a quote, you now **pick the recipients** from the client's and site's
  real contacts and from your employees (searchable), sorting them into **To** and
  **Cc** — or type an address for someone not yet in the system. It's the Client
  portal panel on the quote.
- **Two ways to send:**
  - **Link only** — the secure signing link goes to your **To** recipients.
  - **PDF + link** — the full quote PDF is emailed to **To and Cc**, and the signing
    link goes **separately to To only**. A Cc recipient never receives a link they
    could sign with.
- The portal now shows the client the **full quote PDF**. To accept, they must enter
  their **name, title and a signature** (all required), then submit.
- **On acceptance, both you and the client get the signed quote** — a countersigned
  PDF with the signature, name, title and timestamp written onto the document — and
  it's filed on the quote: the unsigned version in a **Proposals** folder, the signed
  version in a **Signed** folder, each named with the date and time.
- **You're notified when a quote is signed** — the sender and every Admin get an
  in-app notification (the bell), and the quote moves to Approved (or Revision if
  declined).
- **Links expire after 30 days.** **Re-sending** a revised quote creates a new link
  and a new snapshot and **immediately disables the old link** — a client can never
  accept old pricing. Earlier sends and acceptances stay visible as history.
- **Admins can permanently delete an acceptance record.** It asks you to confirm and
  warns it can't be undone; the deletion itself is recorded in the audit log (who
  deleted it, when, which quote, which signer, and when it had been signed).

### Quotes — send a quote to the client for online acceptance (QUOTE-PORTAL-1)

- You can now **send a quote to your client as a secure web link** they open on any
  device — no login, no account. Open a saved quote, use the new **Client portal**
  panel, enter the client's email (prefilled from the client contact) and click
  **Send to client**. They get an email with a link to a clean, Nexvelon-branded
  page showing exactly what you sent, where they can **accept and sign** or
  **decline**.
- What the client sees is a **frozen copy taken at the moment you send** — line
  items, quantities, prices, totals, tax and terms. Editing the quote afterwards
  never changes what they were shown or what they agreed to. **None of your internal
  figures** (cost, margin, internal notes, technician names) are ever on that page.
- To **accept**, the client types their name (their signature), can optionally draw
  a signature, confirms they're authorised, and submits. Their name, title, email,
  the time, and their IP are recorded as a permanent, tamper-evident acceptance
  record you can see in the Client portal panel. Accepting moves the quote to
  **Approved**; declining (with an optional reason) moves it to **Revision**.
  Turning an accepted quote into a project stays a deliberate step you take.
- The panel shows honest status the whole way through — **not viewed yet**, when and
  how many times it was viewed, and the full signed record once they respond.
- **Resending** a quote issues a **fresh link and a fresh snapshot** and
  **invalidates the previous link**, so an old copy can never be accepted after
  you've revised the offer. Links **expire after 90 days**. An expired, replaced, or
  invalid link shows the client a clear, safe message (and reveals nothing about the
  quote) rather than an error page.

### Inventory & quotes — stock costs on quote lines are real, or say they're estimates (INV-FIX-1)

- When you add a part to a quote, its cost now comes from **real stock, oldest
  receipt first** — and a line can draw across several lots. Example: 10 readers
  bought at $80 and 10 more at $95; a line of 15 costs 10 × $80 + 5 × $95 = $1,275.
  (Before, you had to pin a single lot, the picker suggested the cheapest lot first,
  and a line bigger than one lot couldn't be committed.)
- **Choose stock yourself** with **Stock…** on the line: every lot is listed oldest
  first with its receipt date, PO, location and serial, and you can take amounts from
  particular lots (for example the exact serialized camera you're installing). **Use
  oldest first** puts it back to the default; **Don't use stock** leaves the line on
  the catalog cost.
- Every part line now **says what its cost is**: *From stock*, *Partly estimated*
  (not enough stock — the rest is the catalog cost), *Estimate — not from stock*, or
  *Manual cost* (you typed it). Changing the quantity of an oldest-first line re-plans
  it; a cost plan changes the line's margin, never the price you're charging, once the
  line is priced.
- **Commit stock** now commits lines that draw from several lots, shows exactly which
  lots each line takes, and lists the estimate-only lines that **won't** reduce
  inventory. If a lot was used up elsewhere since you planned, that line stops and asks
  you to re-plan — it never quietly switches to different stock at a different cost.
  Committing stock now requires inventory edit permission.
- **Stock can reach zero.** Adjusting a lot (or a counted lot) to 0 no longer fails:
  the lot is marked retired — written off — and keeps its receipt details and cost on
  record.
- The **billable materials** cost on an invoice now weights by quantity (2 units at
  $80 and 1 at $95 is $85.00 each, not $87.50), and stock costs are hidden from people
  who aren't allowed to see them.
- Existing quotes, jobs and invoices keep exactly the figures they had.

### Reports — save a report with its filters, and have it emailed on a schedule (REP-5)

- On any report (WIP, P&L by company, margin, profitability, AR/AP aging, HST,
  T5018, sales pipeline, technician utilization, vendor spend, inventory valuation,
  business snapshot), click **Save** to keep it with its filters and a file format
  (PDF, Excel or CSV). Saved reports are listed under **Reports → Saved & scheduled
  reports**, where **Run now** downloads it again with the same filters.
- A period can be **relative** — "Last month", "Last quarter", "Last 7 complete
  days", "This year to date"… — which is worked out fresh every time it runs, or
  **fixed dates**, which never change (the screen says so). Reports that show
  balances "as of now" (AR aging, WIP…) say they have no period. Reports with a
  row per company (P&L by company, margin, profitability, HST) can be saved for
  **one company only**; both companies are never blended.
- Give a saved report an **email schedule** — daily, weekly (pick the day),
  monthly or quarterly (pick the day of the month, 1–28) — and choose **who gets
  it** from Nexvelon users. It's sent early in the morning (about 1 AM Toronto
  time) on the scheduled day, and "Last month" means the month that just ended — a
  monthly report on the 1st covers the previous month. **Send now** emails it
  immediately.
- **Each person gets their own copy, made with their own permissions.** You can't
  add someone who couldn't open that report themselves, and anyone who later loses
  access (or whose account is deactivated) is simply skipped — the history shows
  why. Cost figures someone isn't allowed to see are blank in their copy. Sending
  reports to people other than yourself needs permission to distribute reports
  (Admins by default). Outside email addresses can't be added.
- If the person who set up a schedule loses access to the report or leaves, the
  schedule **pauses itself** and says why; someone allowed to run it can resume it
  and becomes its owner.
- Nothing fails quietly: each saved report has a **delivery history** (every run,
  who received it, who was skipped and why, and any error), and failed or paused
  schedules are flagged at the top of the Reports page. A run that was missed (for
  example during an outage) is sent on the next run, still covering the period it
  was meant to; an email for a period with no data says **"no data"** rather than
  showing a page of zeros.

### Service Contracts — quote a monitoring agreement, get a billing contract (RECUR-2)

- **Quoting a monitoring agreement.** On a quote, set **This quote is for** to **A
  service contract (recurring billing)**. A **Service agreement terms** card
  appears where you choose the **billing cadence** (monthly, quarterly,
  semi-annual or annual — there's no default, so you always choose), whether it's
  billed **in advance** or **in arrears**, an optional **initial term** in months,
  the **intended start date**, and an optional **late-payment charge**. The
  monthly prices come from the Guardian **Monitoring Services** schedule, as
  before. The card tells you exactly what's still missing until the quote is
  ready to send, and a quote that isn't ready can't be sent for signature.
- **Install + monitoring on one quote.** The one-time items (installation,
  equipment, any setup fee) and the recurring monitoring fees appear **separately**
  — on the PDF, in the builder summary, and on the client's portal page — so the
  client sees "one-time total" and "$X per month, billed quarterly" side by side,
  never one blended number. Service-contract quotes are issued and billed by
  **Nexvelon Guardian**; the card says so if the quote is on another letterhead.
- **The client signs it** on the portal as usual. Their portal page now shows a
  **Recurring monitoring agreement** box listing each service's monthly fee, what
  each invoice will be, the term, the payment terms, and the late-payment terms
  (a monthly rate is always shown with its yearly equivalent).
- **Turning it into a live contract** is a deliberate step: on the accepted quote,
  click **Convert to Contract**. The dialog shows who signed and when, everything
  the contract will inherit from the **signed** version, and asks you for the real
  **service start date**, how invoices are generated (draft for approval is
  recommended), and whether to **raise a draft invoice for the one-time items**
  right away. If the quote can't be converted yet — not accepted, reopened since
  it was accepted, signed before its terms were set, or already converted — the
  dialog tells you why instead of the button doing nothing.
- The new contract **links back to the signed quote** permanently: its page shows
  a **Signed agreement** panel with the quote number, who accepted it and when,
  and the terms exactly as signed — and warns you if the contract's current
  pricing has since changed from what was signed. Editing the quote afterwards
  never changes the contract (the quote is locked once converted), and a signed
  acceptance that a contract was built from can't be deleted.
- **Late fees.** A contract can carry late-payment terms — **interest at a % per
  month** or a **flat fee once per invoice**, after a number of grace days — and
  **payment terms** (days until an invoice is due). Contract invoices now get a
  **due date** when they're issued. Each day, overdue contract invoices get a
  late fee **proposed**; nothing is charged until someone clicks **Charge** (which
  issues the fee on its own invoice) or **Waive** (with a reason) on the
  contract's **Late fees** card. Proposals awaiting a decision are listed at the
  top of the Service Contracts page.
- **Cancelling mid-cycle.** **Cancel contract** now asks for the **last day of
  service**, then shows the credit owed for every billed period that runs past
  it — day by day, with the arithmetic — before you confirm. On an unpaid invoice
  the credit reduces what the client owes; on a draft it comes off the draft; on
  an invoice already paid it's recorded as a **refund due** to the client (the
  refund itself is paid outside Nexvelon). Credits are listed on the contract.
  Contracts billed in arrears get a note that any final partial-period invoice
  must be raised by hand.

### Service Contracts — recurring billing (RECUR-1)

- You can now set up a **service contract** — a recurring agreement (e.g. "$85 a
  month for fire monitoring") attached to a client and, optionally, a specific
  site. Contracts live under the new **Service Contracts** area in the sidebar and
  also appear on the client's **Contracts** tab and the site detail page.
- Choose **how often** it bills — monthly, quarterly, semi-annual, annual, or a
  custom number of days — and whether you bill **in advance** (the default, typical
  for monitoring) or in arrears. Pricing is entered as lines ("Fire monitoring $45",
  "Elevator monitoring $40") that appear on each invoice.
- Choose **how invoices are generated**, per contract:
  - **Draft for approval (default)** — on each billing date a draft invoice is
    created and waits for you to review and issue it.
  - **Automatic** — the invoice is created and issued immediately, no review.
  - **Manual** — nothing generates on a schedule; you click **Generate now**.
- Generated **drafts awaiting approval** are surfaced prominently at the top of the
  Service Contracts page so they're never forgotten, and each can be issued in one
  click. Invoices generate on a daily schedule and a period can never be billed
  twice, even if the schedule catches up after a missed day.
- **Monthly recurring revenue (MRR)** is shown at the top of the Service Contracts
  page — total and per operating company — computed only from active contracts.
- A contract can be activated, suspended, cancelled (see RECUR-2 above — cancelling
  now records the last day of service and credits unused days), or edited; changing
  a contract's price only affects future invoices — invoices already generated keep
  the price they were issued with.

### Financials — Holdback HST treatment is now stated and configurable (FIN-TAX-1)

- How HST is handled on Ontario construction **holdback** (the 10% a client
  retains) is now an explicit, Admin-chosen setting under **Settings → Tax &
  Currency**, with two options: **HST charged up front** (HST on the full invoice
  at issue; the release invoice is tax-exempt — this is the existing behaviour and
  the default, so nothing changes on its own) or **HST deferred to release** (HST
  on the payable portion now; the holdback's HST is charged on the release
  invoice).
- The treatment in effect is now shown where you'd check it: on the **holdback
  panel** (how the release will be taxed), on the **release invoice** line, and on
  the **HST return** tab. The return's HST figures come from what each invoice
  actually charged, so the return and the invoices can't disagree.
- Changing the setting affects **future invoices only** — an invoice already
  issued keeps the tax it was issued with. This is a tax-policy choice; confirm it
  with your bookkeeper.

### Security — Encrypted vendor banking & gated PO costs (SEC-2)

- A vendor's **account number** is now **encrypted at rest** and hidden by default.
  Lists and the vendor form show **"••••••••"** instead of the number; someone who
  needs it clicks **Reveal** on that one vendor, and only users with financials
  access can. Each reveal is recorded in the vendor's activity history (who and
  when — never the number itself). The encryption key lives outside the database,
  so a database backup no longer exposes any account number.
- **Purchase-order costs** are now consistently restricted: the PO detail view and
  the PO PDF require the "view cost" permission, matching the cost columns already
  hidden in the lists. A user who can't see costs on screen can no longer pull
  them by opening a PO or generating its PDF.
- Under the hood this adds a reusable credential-encryption mechanism, so any
  future access secret (e.g. a site gate or alarm code, none of which exist in the
  system yet) is encrypted from the day it's added.

### Invoices — Full history & audit trail (AUD-4)

- Every invoice now keeps a running history, shown as an **Activity** timeline on
  the invoice page: who created it, edited a line, changed the tax/holdback rate
  or due date, **issued** it (the moment it gets its number), **voided** it, and
  **recorded or reversed a payment** — each entry names the person, the time, and
  for money events the **amount**. Deposits applied to an invoice and holdback
  releases appear too, and all of it also rolls up onto the project's timeline.
- Issuing and voiding are called out distinctly, and a removed line or reversed
  payment keeps a readable description in the log even after it's gone — so a
  disputed balance can be reconstructed from the record.
- Invoice history is visible only to people who can view financials — the same
  access the invoice itself requires. It is **not** back-filled: history starts
  the day this ships; edits made to invoices before now were never captured and
  can't be reconstructed.

### Security — Cost, margin & internal notes are now server-enforced (SEC-1)

- Cost, margin, and internal-notes visibility is now enforced by the server, not
  just hidden in the screen. A user without the relevant permission
  (**View cost** for inventory, **View margin** or **View internal notes** for
  quotes) no longer receives those figures at all — they’re absent from the data,
  the reports, and every CSV/Excel/PDF export, not merely blanked in the UI.
- Concretely: per-unit and average cost, total stock value, PO totals, the
  inventory-valuation report and its exports, the dashboard’s inventory-value
  donut, and — on quotes — per-line cost/margin, the margin summary, internal
  notes, and technician names are all withheld from users who lack the matching
  permission. Where a figure is withheld it shows a clean “—”, never a fake $0.
- Nobody’s permissions changed: anyone who could see these figures before still
  sees them, and anyone who could edit a quote still can. A quote editor who
  can’t see margin can still change prices — their save preserves the real cost
  behind the scenes rather than wiping it.

### Dashboard — Balance history & deltas (SNAP-1)

- The balance tiles — **AR**, **AP**, **deposits held**, and **WIP** — now show how
  they’ve **changed** since the comparison period (e.g. “+8% vs same days last
  month”), coloured for whether that change is good or bad for your cash position.
  Rising receivables and payables read as a caution; more deposits on hand and a
  healthier WIP position read as good.
- History starts the day this ships — the app takes a daily snapshot of each
  balance from now on. Until there’s a prior period to compare against, a tile
  shows **“Building history…”** rather than a misleading number, and trend
  sparklines appear once about a week of history exists.
- Nothing is back-filled (past balances can’t be reconstructed), and a day the
  snapshot didn’t run is recorded as a gap rather than smoothed over — the trend
  never silently lies.
- You only see history for balances you can already see: the same access rules as
  the live figures apply.

### Projects — Working-day scheduling (GANTT-CAL)

- Project schedules now **skip weekends and holidays**. A task’s duration, the
  critical path, the projected finish date, and each person’s capacity all count
  only working days — so a three-day task starting Friday finishes Wednesday, not
  Sunday, and the projected-finish date no longer lands on a weekend.
- Weekends and holidays are **shaded** on the timeline (at day and week zoom), and
  the Gantt shows the calendar in effect (e.g. “Mon–Fri · 9 holidays”) so the
  weekend-skipping is never a mystery.
- **Dragging** a task now lands it on a working day — drag across a weekend and it
  snaps to the next working day rather than parking on a Sunday.
- Admins can set the company’s working days and holidays under **Settings →
  Working Calendar**. Until it’s set, the schedule uses a sensible default (Mon–Fri
  plus Ontario statutory holidays), stated plainly on the calendar page.
- Your existing task dates don’t move — only the computed schedule (critical path,
  projected finish, float) becomes more accurate.

### Projects — Resource lane (UIDG-14)

- The project schedule now has a collapsible **Resources** pane beneath the Gantt
  that lines up with the same timeline: one row per person assigned to the work,
  with a per-day strip showing how loaded they are.
- It shows both what’s **planned** (from task assignees) and what’s **booked**
  (from the dispatch board), labelled plainly, and counts **this project only**
  against each person’s full working hours — so a day where someone is booked
  beyond their capacity, or given two overlapping tasks at once, is flagged as
  **over-allocated** (with an icon and a day count, not just a colour).
- Each person shows their overall utilisation for the window. A technician with no
  working hours set up reads as **“no capacity set”** rather than a misleading 0%,
  and subcontractors show their task load with **“capacity not tracked.”** Hover
  any day to see exactly which tasks and hours are driving it.
- The pane only appears for people with scheduling access, and only lists people
  who actually have work in view — an empty window says **“nothing assigned”**
  instead of a wall of zeroes.

### Projects — Critical path & float (UIDG-13)

- The schedule now shows the **critical path**: the tasks that, if they slip, push
  out the whole project. They’re marked with a ◆ and a bold outline, and a
  **Critical path** button dims everything else so you can see the driving chain at
  a glance.
- Every task shows its **float** — how many days of room it has before it starts
  delaying the finish — in a new column and on hover. Tasks with only a day or two
  of float are flagged as at-risk, the early warning before they turn critical.
- The toolbar shows the **projected finish date** computed from the dependencies,
  and — where the project has a target — whether you’re finishing early, on target,
  or *N days late*.
- If the schedule has no dependencies yet, it says so honestly rather than
  pretending everything is critical; and if the dependencies form a loop, it tells
  you instead of guessing.

### Projects — Interactive schedule (UIDG-12)

- Every project now has a full **interactive Gantt** at *Project → Schedule →
  Open full schedule*. Tasks are the bars, grouped under collapsible job rows;
  expand a job to see its tasks (and subtasks) or collapse it to a single summary
  bar.
- **Zoom** between day, week, month and quarter — long projects open at a zoom
  that shows the whole plan, and a **Today** button jumps you back to now.
- **Drag a task** to reschedule it: drag the middle to move it, or an edge to
  make it longer or shorter. Changes save immediately. Prefer the keyboard? Focus
  a task and use the arrow keys (Shift+arrow to resize).
- **Dependencies** are drawn as arrows between tasks, with the four link types
  (finish-to-start and the rest) and any lead/lag shown on the line; a link that’s
  currently broken by the dates is flagged in red.
- **Baselines**: if a baseline has been captured, toggle **Baseline** to see the
  original plan as a thin bar against the live schedule — planned versus actual at
  a glance.
- Progress shows as a fill inside each bar; overdue work is highlighted; a task
  with only a due date shows as a diamond marker. A project with no scheduled work
  shows a clear empty state rather than a blank grid.
- Read-only if you don’t have edit access to the project (you can still browse,
  zoom and scroll); the compact schedule card on the project page is unchanged.

### Dashboard (UIDG-10)

- Browse and add widgets: in **Customise**, **Add widget** opens a catalogue of
  everything available to you, grouped and searchable, each with a short
  description. Widgets already on your dashboard show as “Added”, and you only
  ever see widgets you have access to.
- Arrange individual metrics: each KPI (Revenue, Cash collected, Accounts
  receivable, …) is now its own tile you can place, resize or remove on its own —
  Revenue no longer has to sit next to Cash.
- **Quick actions**: add the quick-actions bar for one-click shortcuts to the
  create flows you can use — Create quote, Add client, Add site, Add product. You
  only see the ones you’re allowed to perform.
- Start from a template: **Templates** offers ready-made dashboards — Executive,
  Sales, Operations and Finance. Applying one replaces your current arrangement
  (you’re asked to confirm first) and automatically leaves out anything you can’t
  see. Admins can set a template as the company default.
- Existing dashboards are unaffected: if you never customised, your dashboard
  looks exactly as before; if you did, your saved arrangement carries over.

### Dashboard (UIDG-9)

- The date range at the top of the dashboard now drives more than the KPI tiles:
  the **Top clients** table re-queries for whichever window you pick, and its
  heading names that window so the numbers are never ambiguous.
- Picked **Custom**? You now get two date fields to set your own start and end;
  the dashboard waits until both are filled and only accepts a start on or before
  the end.
- Panels that intentionally don't follow the range now say what period they show
  — "trailing 12 months", "open now", "as of today", "this week", "latest events"
  — so nothing silently shows a different window than you expect.
- Every panel has its own controls: **refresh** it on its own (without reloading
  the whole dashboard), **expand** it to a full-screen view (Escape or the close
  button to leave), and an **⋯** menu to refresh, expand, or remove it. Each panel
  also shows when it was last updated.
- A narrower range with nothing in it now says "No data in this range" instead of
  showing a misleading zero, and refreshing a panel re-checks your access — a
  panel you're not allowed to see never leaks through a refresh.

### Dashboard (UIDG-8)

- Your dashboard is now yours: click **Customise** to drag its panels into the
  order you want, make them wider or narrower, and remove ones you don't need.
  Your arrangement is saved and follows you across devices — reload and it's still
  there.
- Removed a panel and want it back? **Add widget** lists everything you've taken
  off, ready to drop back in. **Reset to company layout** returns you to the
  standard arrangement at any time.
- You only ever see the panels you have access to — the rest simply aren't there,
  with no empty gaps where they'd be.
- Admins can arrange the dashboard and **Save as company default** — with a clear
  choice to apply it to everyone (resetting personal arrangements) or set it only
  for people who haven't customised their own.
- Rearranging works with the keyboard, not just the mouse. On phones and small
  screens the dashboard shows as a single readable column.

### Dashboard (UIDG-6B)

- The Revenue and Cash-collected tiles now show how they compare to the previous
  period — "+12% vs same days last month" — and the comparison follows the date
  range you pick (today vs yesterday, MTD vs the same days last month, YTD vs the
  same stretch last year, and so on).
- The comparison is always like-for-like: 16 days into this month is compared
  against the first 16 days of last month, never against the whole month. When
  there's no prior figure to compare against (a brand-new period), the tile shows
  no change rather than a misleading "+100%".

### Dashboard (UIDG-6)

- The dashboard KPI tiles are richer and easier to read at a glance: Revenue and
  Cash collected now carry an inline 12-month trend line; Accounts receivable,
  Accounts payable, Active projects and Open quotes show their two related figures
  side by side; WIP shows net / overbilled / underbilled as a small list; and
  Blended margin is a progress ring. Every tile is now clickable through to its
  detail area.
- No tile shows a number the data can't back — a metric with no history stays a
  plain figure, and a metric with no data reads "Not enough data yet" instead of a
  fake zero. Tiles you're not permitted to see remain clearly marked restricted.

### Dashboard (UIDG-5)

- The "Quotes by status" panel now leads with a donut of the live quote-count
  distribution (the exact counts and values stay listed below it). Every chart in
  the app now shares one look — legible grid lines and tooltips in both light and
  dark — and shows an honest "Not enough data yet" instead of an empty grid.

### Activity (AUD-3)

- There is now a central **Activity** page (in the nav, by Reports) showing
  everything that has happened across the system, newest first. Filter it by
  who did it, the kind of record, a date range, created/updated/deleted, and a
  free-text search — the filters are saved in the URL, so a filtered view can be
  shared or bookmarked and survives a reload.
- Each row links straight to the record it's about; a record that has since been
  deleted still shows — readable, with a "deleted" marker — instead of a broken
  link. This means a deleted client's history is still viewable even though its
  own page is gone.
- You only ever see activity for records you already have permission to view, and
  the current filtered view exports to CSV.
- You can open **any person's activity** to see what they've been doing, with a
  summary of how many actions, of what kinds, and their most recent — reachable
  from Users & Permissions or by clicking a name in the feed. Viewing a
  colleague's activity needs Users access; **everyone can always see their own**
  ("My activity" in the account menu).

### Activity history (AUD-2B)

- Jobs now have their own **Activity** tab, and subcontractors have an Activity
  section — every detail record in the app now shows who changed what and when.
- Changes that previously went unrecorded are now captured: editing, moving, or
  deleting a task, deficiency, or commissioning item; adding, editing, or
  removing a subcontractor and its compliance documents; and every stock move,
  custody change (delivered / installed / lost / returned / consumed), quantity
  adjustment, or batch edit.
- Task, deficiency, and commissioning-item changes appear on the parent
  **Project** Activity tab, each naming the specific item; a job's own edits and
  status changes appear on both the Job and the Project tabs.
- A stock operation records **one** readable line naming the product (e.g.
  "Adjusted quantity · Acme Widget"), not one line per unit — the feed stays
  legible even for bulk moves.
- Compliance documents appear on their subcontractor's timeline with the
  document type, and stay readable after the document is removed.

### Activity history (AUD-2)

- Every record with a detail page now has an **Activity** section as its last
  panel — clients, sites, projects, vendors, and inventory items — showing who
  changed what and when, newest first. It loads a page at a time with a
  "Load more" button instead of dumping the whole history at once.
- Each Activity section also folds in its children's events: a client's tab now
  shows sites and contacts being added, renamed, or removed (with the site or
  person's name), alongside its documents.
- Empty records read "No activity recorded yet." rather than showing a blank
  panel — the history is never faked.
- Activity is only shown to people who can already view that record.

### Activity history (AUD-1)

- Documents added to or removed from a client now appear on that client's
  Activity tab, with the file name shown.
- Activity history is kept even after a record is deleted, and stays readable
  (it remembers the name of what changed, not just an internal id).

### Settings — Themes (AUD-1)

- Admins are now warned before setting a company-wide default theme when
  employees have picked their own — with a choice to apply it to everyone (which
  only resets their preference, never deletes a saved theme) or keep their
  choices.

### Settings — Themes (UIDG-4B)

- You can now switch the whole app between light and dark, independently of which
  colour theme you've picked — every palette works in both. Your choice follows
  you across devices.
- Admins can set the company-wide default mode (light or dark) alongside the
  default theme; each person can still choose their own.
- Printed and emailed documents (quotes, invoices, POs, reports, etc.) always
  render light, regardless of your dark-mode choice.

### Settings — Themes (UIDG-4)

- You can now build your own theme: duplicate any existing theme, then edit every
  colour and the fonts with a live preview that retints the whole app as you go —
  leaving without saving discards it.
- A theme whose text wouldn't be legible on its background (failing accessibility
  contrast) can't be saved, so you can't accidentally lock yourself out.
- Custom themes are private to you by default; an Admin can publish one so it
  appears as a company theme everyone can pick, and can set it as the company
  default.

### Activity history (AUDIT-FIX-2)

- Activity history now shows the actual values that changed (e.g. "Tags: (empty) →
  VIP") instead of just how many items changed. This applies to existing history
  too — the real values were already stored, only the display was summarising them.

### Activity history (AUDIT-FIX-1)

- Activity history now records changes that were previously being missed — edits
  across clients, projects, inventory, purchase orders, vendors, attachments and
  more now reliably appear in the log. (History is not backfilled: only actions
  taken after this change are captured.)

### Settings — Themes (UIDG-3)

- Your theme choice now follows you across devices instead of being saved to one
  browser.
- Admins can set a company-wide default theme; each user can choose their own on
  top of it, and reset back to the company default at any time.

### Settings — Themes (UIDG-2)

- Theme colours now match exactly between the app and its charts (the default
  theme previously showed a slightly different navy and gold in charts than in
  the sidebar and buttons), and the Settings → Branding & Themes description no
  longer mis-states how many theme presets exist.

### Projects, Subcontractors & Data cleanup (CLEAN-1)

- Users can now edit a saved subcontractor compliance document, correct a
  site-log crew line's hours in place (instead of removing and re-adding it), and
  drag commissioning checklist items into the order they want.
- Project pages now show the assigned PM and lead technician in the header.
- Removed leftover placeholder data and fixed breadcrumb names, which had shown a
  raw id instead of the project or quote name on detail pages.

### Projects — Unified performance board (PERF-1)

- The job and project performance view now shows Budgeted, Actual, Earned and a
  Projected (forecast-at-completion) side by side — with the original quote
  available as an extra baseline — plus percent complete, over/under-billing and
  labour hours in one board.

### Scheduling — Technician certification expiry (DES-2)

- Technician certifications now track expiry dates with clear valid / expiring /
  expired status, and an expired certification correctly prevents dispatching a
  technician to a job that requires it.

### Permissions — Editable role baselines + Warehouse role (DES-1)

- Admins can now edit what each role can do — changes apply to every user with
  that role — in addition to per-user overrides. The permissions that let admins
  manage permissions are protected from accidental removal.
- Added a Warehouse role (view everything, manage inventory) with consistent
  access across the app; admins can extend or restrict any individual on top of
  it.

### Permissions — Admin UI (PERM-4)

- Admins can now view each role's permissions, grant or deny specific
  permissions for individual users with a required reason, see each user's
  effective permissions, and review a full history of permission changes.

### Permissions — Per-user overrides + audit (PERM-3)

- Admins can now grant or revoke individual permissions for a specific user on
  top of their role, with a deny always winning over a grant, and every change
  recorded in an append-only audit log.

### Permissions — DB-resolved with fail-safe (PERM-2)

- Permissions are now resolved from the database (identical to the previous
  rules), with an automatic fall back to the built-in rules if the database is
  unavailable — no change to what any role can do.

### Permissions — DB mirror groundwork (PERM-1)

- Groundwork: role permissions are now mirrored into the database (identical to
  the existing rules) ahead of configurable permissions — no change to what any
  role can do.

### Reports — Operational reports + business snapshot (REP-3 / REP-4)

- Added operational reports — sales pipeline, technician utilization, vendor
  spend and inventory valuation — plus a business snapshot of real operating
  metrics, each downloadable as CSV, Excel or PDF and gated by role.
- Fixed: the quotes list action now requires quotes permission.

### Reports — Financial reports (REP-2)

- Added financial reports — per-company P&L, margin analysis, project
  profitability, AR and AP aging, HST position and T5018 — each downloadable as
  CSV, Excel or PDF, gated by role.

### Reports — Export foundation + hub (REP-1)

- Added a Reports hub with a shared export engine — reports can be downloaded as
  CSV, Excel, or PDF. The work-in-progress report is the first available; more
  arrive next.

### Dashboard — Final panels, fully real (DASH-3)

- The dashboard's revenue trend, top clients and inventory health panels now show
  real data; the entire dashboard is now driven by live data with no fabricated
  figures.

### Dashboard — Alerts, worklists & real panels (DASH-2)

- The dashboard now surfaces real alerts and worklists — subcontractor compliance
  at risk, expiring bonds and warranties, overdue tasks, open deficiencies,
  upcoming milestones, and today's dispatch — each gated by role.
- Technician utilization and the activity feed are now real, and fabricated
  pipeline figures were removed (replaced with a real quotes-by-status breakdown).
- Fixed: inventory report actions now require inventory permission.

### Dashboard — Real KPI row (DASH-1)

- The dashboard's key metrics now show real data — revenue, cash collected,
  outstanding receivables and payables, deposits held, work-in-progress, HST
  position, blended margin, active projects and open quotes — gated by role, with
  fabricated figures removed.

### Inventory — Pickup slips on product pages (INV-9-3)

- Product pages now list the pickup slips involving that item, showing who
  received it, whether the slip is signed, and a link to the signed PDF.

### Inventory — Cycle counts (INV-9-2)

- Users can run cycle counts — snapshot expected stock at a location (and/or
  category), enter blind counts, review variances, and apply the adjustments to
  inventory in one step. Uncounted lines are left untouched (never treated as
  zero), and every applied correction is recorded on the stock movement ledger.

### Projects & Jobs — Material reconciliation (INV-9-2)

- Users can reconcile planned vs actual material cost on a job to spot over- or
  under-consumption, on the job's Financials tab (dollar-level).

### Scheduling — Field view, audit & the cost seam (SCHED-4)

- Technician schedules can be viewed read-only, and every booking change is
  recorded in an append-only schedule history.
- A completed booking can be explicitly converted into a labour cost entry on its
  job — once only, with full traceability; bookings never become cost
  automatically.

### Scheduling — Working hours & availability (SCHED-3)

- Users can set technician working hours and record time off with an approval
  workflow; the dispatch board shades non-working hours and blocks booking a
  technician who is on approved leave (off-hours booking still works, with a
  warning).
- The board's utilization and technicians-out stats are back, computed from real
  working hours and absences (shown as "—" when a tech's hours aren't set).

### Scheduling — Live dispatch board (SCHED-2)

- The dispatch board now shows real technician schedules — drag an unscheduled
  job onto a technician's time slot to book it, or drag a booking to reschedule,
  with double-booking and missing-certification assignments blocked live. A
  view-only role sees the board without drag or actions.

### Scheduling — Dispatch model + certifications (SCHED-1)

- Users can create dispatchable jobs (project work or standalone service calls)
  with required technician certifications, and book a technician to a time window.
- The system prevents double-booking a technician and blocks assigning a
  technician who lacks a required, valid certification.
- Users can record technician certifications with expiry dates (on each tech in
  Settings → Techs).

### Vendors — Performance metrics (INV-9-1)

- Vendor pages now show a performance summary — year-to-date spend, on-time
  delivery, average lead time, fill rate, price variance and top parts — with
  delivery metrics based on purchase orders received going forward. Spend figures
  are shown only to users with financials access; when there aren't enough dated
  receipts yet, a metric reads "Not enough data yet" rather than a misleading 0%.

### Inventory — Job cost accuracy (INV-9-0)

- Fixed: inventory consumed on a job now stays counted in that job's actual
  material cost and margin (previously, marking a part consumed removed its cost,
  overstating margin). Consumption is now recorded in the part's movement history
  against the job it was used on. Note: affected jobs will show higher cost and
  lower — corrected — margin after this change.

### Projects & Jobs — Schedule & timeline (PROJ2-20)

- Users can set planned start and end dates on jobs, add schedule milestones and
  simple job dependencies, and view a project timeline (Gantt) with milestone
  markers, a today line and overdue highlighting.

### Projects & Jobs — WIP accounting (PROJ2-18)

- Users can see work-in-progress accounting per job and project — percent
  complete, earned revenue, and whether each job is over- or under-billed — with
  a portfolio view of total over/under-billing across active projects.

### Projects & Jobs — Cost codes & margin snapshots (PROJ2-17/21)

- Users can categorise job line items with cost codes and see an
  estimate-vs-actual cost breakdown by code on each job.
- Users can take point-in-time margin snapshots of a job or project (at
  approval, 50%, completion or manually) and view how the forecast margin has
  moved over the job's life.

### Projects & Jobs — Site log (PROJ2-16)

- Users can keep a daily site log per job — weather, crew and hours, work
  performed, delays, deliveries, visitors and photos — and submit it as the
  day's field report.
- Each project shows recent field activity across its jobs.

### Projects & Jobs — Team assignment (PROJ2-15)

- Users can assign in-house technicians to a job alongside subcontractors,
  designate a lead, and see the full project team with each person's role and
  jobs.

### Projects & Jobs — Warranty & Bonds (PROJ2-14/19)

- Users can record warranty periods on a project or job with scope, provider and
  duration (or an explicit end date), log the client handover, and see which
  warranties are approaching expiry — including a cross-project list of
  warranties nearing expiry as renewal opportunities.
- Users can track performance bonds and project insurance with coverage amounts,
  policy numbers, certificates and expiry dates, and are alerted when a bond
  that's still marked active has expired.

### Projects & Jobs — Deficiencies & Commissioning (PROJ2-12/13)

- Users can log deficiencies (punch-list items) against a job with severity,
  location, assignee, due date and photos, and track them through to closure
  (list or kanban). Each project shows an open/safety deficiency summary, and a
  warning appears when a project is marked substantially complete with open
  safety deficiencies.
- Users can run commissioning checklists on a job, record pass/fail results per
  item, raise a deficiency from a failed item, and capture a witnessed signature
  that produces a commissioning certificate PDF.

### Projects & Jobs — Tasks (PROJ2-11)

- Users can create tasks on a job or project with a title, description,
  priority, due date and an assignee (technician or subcontractor), and track
  them in a list or drag-and-drop kanban board.
- Overdue tasks are highlighted, and each project shows a summary of task counts
  by status.

### Subcontractors — T5018 reporting (SUB-7)

- Users can produce a T5018 contract-payment report for any calendar year,
  listing total payments per subcontractor with business numbers and addresses,
  and export it to CSV for filing. Rows under CRA's $500 threshold and rows
  missing a business number are flagged (never silently dropped), and each
  subcontractor's page shows its this-year / last-year payment totals with an
  amber hint when a paid subcontractor has no business number on file.

### Subcontractors — Job assignment (SUB-6)

- Users can assign subcontractors to a job or project with a role and dates, and
  see who is assigned from the job, project and subcontractor pages.
- Subcontractors with missing or expired WSIB clearance or liability insurance
  cannot be assigned to work; if compliance lapses during a job, the assignment
  is flagged rather than silently removed.

### Subcontractors — Work orders (SUB-5)

- Users can create and issue work orders to subcontractors for a specific
  project or job, with scope, agreed value and dates, delivered as a PDF and
  optionally emailed to the subcontractor.
- Work orders cannot be issued to a subcontractor whose WSIB clearance or
  liability insurance is missing or expired — the Issue action is blocked and
  the reasons are shown. (A draft can still be prepared while documents are
  obtained.)

### Subcontractors — Bills & job cost (SUB-4)

- Users can record a bill against a subcontractor; subcontractor costs now count
  toward a job's actual cost and reduce its margin, shown as their own line
  alongside materials and labour (in the project P&L, per-opco P&L, and the job
  financial summary / performance panel). Ordinary supplier-material bills are
  unchanged — they stay a supplementary "supplier bills" line, out of margin.
- Subcontractor detail pages list that subcontractor's bills with total billed,
  paid and outstanding.

### Subcontractors — Compliance alerting (SUB-3)

- Users see a compliance-at-risk panel on the subcontractors page listing every
  active subcontractor with expired, expiring, or missing required documents —
  each with the specific problem in plain language ("WSIB clearance expired 12
  days ago", "Missing: WSIB clearance") — so problems surface without opening
  each subcontractor. A count badge on the Subcontractors sidebar item (red for
  expired/missing, amber for expiring) makes the risk visible from anywhere.

### Subcontractors — Compliance (SUB-2)

- Users can attach compliance documents (WSIB clearance, insurance
  certificates, licences, qualifications) to a subcontractor with issue and
  expiry dates, coverage amounts, and an uploaded file, and see at a glance
  which subcontractors have expired, expiring-soon, or missing required
  documents — on the subcontractor's detail page and as a compliance column on
  the roster. A red banner warns when a subcontractor has expired or missing
  required documents (WSIB clearance and liability insurance).

### Subcontractors (SUB-1)

- Users can create, view, edit and search subcontractors (trade, contact
  details, business number, default labour rate) and optionally link a
  subcontractor to a vendor record so their bills flow into project costs.

### Financials — Holdback (FIN-9)

- Users can track statutory holdback retained on a project, see when it becomes
  eligible for release (60 days after substantial completion) with a live
  countdown, and generate a tax-exempt holdback-release invoice once eligible —
  from the project page or a "holdback release worklist" on the Receivables tab.

### Financials — P&L (FIN-8)

- Users can view a per-project profit & loss statement (revenue, costs, gross
  profit and margin, with contract variance, deposits, holdback, and AR/AP
  context) on the project page.
- Users can view a per-company (opco) P&L and a project portfolio ranked by
  margin under Financials → P&L, and export P&L to CSV.
- Each Job's Financial summary now shows a "Job gross profit" line on the same
  cost basis as the project P&L.
