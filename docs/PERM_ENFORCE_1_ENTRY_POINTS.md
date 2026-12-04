# PERM-ENFORCE-1 — every server entry point checks the same permission as its page

NAV-1 hid modules a role can't use and put a gate on their **pages**. A page gate is not an access
control: the server actions behind a page can be called directly (they're POST endpoints), so a
module hidden from the sidebar still answered a crafted request. This closes that.

## How it works now
- **One rule, one source.** `lib/permissions/module-access.ts` → `requireModule(resource)` is the server
  side of the page gate. It uses the same rule as `lib/nav/modules.ts`: an Active Admin always passes,
  anyone else needs `<module>:view`, read DB-resolved (role matrix plus per-user overrides) through
  `can()`. Jay's changes in Users & Permissions therefore reach the server exactly as they reach the
  sidebar.
- **Module first, then the finer check.** An action keeps its existing finer check (e.g.
  `inventory:create` to create a vendor's PO) *and* now requires its module's view permission. Nobody
  loses an ability they had. A role without the module is refused even if it holds the finer
  permission.
- **Every remaining static check is now DB-resolved.** That was 50 `hasPermission(adaptRole(role), …)`
  calls in 22 action files, which read the code's role table, not what Jay edits. The parity test
  proves the two agree today, so no behaviour changes now; future edits now apply on the server too.
- **Rows are still the database's job.** Every action that returns records reads through the caller's
  session, so SCOPE-1 (sites) and SCOPE-2 (ownership) RLS bound the rows. The service-role uses are
  listed in the table, and each runs only after a session read or an Admin gate.
- **A refusal is a refusal.** `{ ok: false, error }`, never a thrown error and never an empty success:
  - 15 actions that returned a bare list or value now return `T | Refusal`, and every caller handles
    it (`lib/permissions/refusal.ts`);
  - the project, quote, invoice and P&L reads that answered a denial or a hidden record with `[]` /
    `null` now refuse.

## Route handlers
| Route | Check | Why |
|---|---|---|
| `/api/cron/capture-balance-snapshots`, `/api/cron/deliver-scheduled-reports`, `/api/cron/generate-recurring-invoices` | `Authorization: Bearer $CRON_SECRET`; refuses to run if the secret is unset (500), 401 otherwise | Machine-to-machine; no user session |
| `/q/[token]/pdf` | Validates the portal token; 404 "Not available" otherwise | External client's quote link |
| `/auth/confirm` | Verifies the one-time `token_hash` | Email confirmation / recovery link |
| `/auth/signout` | — | Signs the caller out; returns nothing |

## Entry points that are public on purpose
| File | Why it needs no permission |
|---|---|
| `(auth)/login/actions.ts` | Signing in (and out) is how you get a session |
| `auth/forgot-password`, `auth/reset-password`, `auth/set-password`, `auth/verify-otp` | One-time email, link or code flows; each acts only on the one-time session or code it's given |
| `invite/[token]/actions.ts` | Client onboarding portal: authorised by the unguessable invitation token. Three actions return only the public terms and tier text an invitee reads before signing |
| `q/[token]/actions.ts` | Quote portal accept/decline: authorised by the unguessable portal token |

## Sign-in only, on purpose
- **Shared reference lists that every module's forms read**, not records: categories, classifications,
  manufacturers, inventory vocabulary, stock locations, techs, margin tiers, numeric app settings, and
  the company-settings getters (PO sender, email addresses, default terms, tier texts, working calendar,
  holdback HST treatment).
- **The caller's own things:** theme preference and personal themes, their dashboard layout,
  notifications, and changing their own password.

## Every entry point that checked NOTHING before
Not even a sign-in check, excluding the public files above: **51 actions.** All now check the
module or record permission (or sign-in, for reference and own data).

- `(app)/attachments/actions.ts`: `listAttachments`
- `(app)/breadcrumb-actions.ts`: `resolveProjectCrumbAction`, `resolveQuoteCrumbAction`
- `(app)/clients/actions.ts`: `getPrimaryContactAction`, `listClientsAction`, `listSitesAction`
- `(app)/global-search-actions.ts`: `searchClientsAction`
- `(app)/inventory/actions.ts`: `listProductsAction`, `listStockForProductAction`, `createProductAction`, `updateProductAction`, `importProductsAction`, `receiveStockAction`, `updateStockUnitAction`, `deleteStockUnitAction`, `returnUnitAction`
- `(app)/inventory/movement-actions.ts`: `listMovementsByProductAction`, `getStockProjectAction`
- `(app)/invoices/actions.ts`: `listInvoicesAction`, `getInvoiceByIdAction`, `listInvoicesForProjectAction`, `listInvoicesForProductAction`, `listBillableMaterialsForProjectAction`, `listInvoicePaymentsAction`
- `(app)/notifications/actions.ts`: `getMyNotificationsAction`, `markAllNotificationsReadAction`, `markNotificationReadAction`
- `(app)/purchase-orders/actions.ts`: `getLastVendorIdForProductAction`
- `(app)/quotes/actions.ts`: `getQuoteByIdAction`, `getQuotePickerDataAction`, `getQuoteAuditEventsAction`
- `(app)/rmas/actions.ts`: `listVendorsForRmaAction`, `listRmasAction`
- `(app)/settings/app-settings-actions.ts`: `getNumericSettingAction`
- `(app)/settings/category-actions.ts`: `listCategoriesAction`
- `(app)/settings/classifications-actions.ts`: `listClassificationsAction`
- `(app)/settings/company-settings-actions.ts`: `getPoSenderAction`, `getEmailAddressesAction`, `getDefaultTermsAction`, `getHoldbackHstTreatmentAction`, `getDefaultTermsGuardianAction`, `getTierTextsAction`, `getTierDisclaimerAction`, `getWorkingCalendarAction`
- `(app)/settings/inventory-vocab-actions.ts`: `listInventoryVocabAction`, `listSubcategoriesAction`
- `(app)/settings/manufacturers-actions.ts`: `listManufacturersAction`
- `(app)/settings/margin-tiers-actions.ts`: `listMarginTiersAction`
- `(app)/settings/stock-locations-actions.ts`: `listStockLocationsAction`
- `(app)/settings/techs-actions.ts`: `listTechsAction`
- `(app)/vendors/actions.ts`: `listVendorsAction`

## Actions that checked a different permission from their page (before)
| File | Page needs | Actions that didn't check it before |
|---|---|---|
| `(app)/activity/actions.ts` | `activity:view` | 2 of 2 |
| `(app)/clients/actions.ts` | `clients:view` | 3 of 16 |
| `(app)/contracts/actions.ts` | `clients:view` | 14 of 20 |
| `(app)/dashboard/actions.ts` | `dashboard:view` | 4 of 8 |
| `(app)/dashboard/layout-actions.ts` | `dashboard:view` | 3 of 4 |
| `(app)/devices/actions.ts` | `devices:view` | 9 of 9 |
| `(app)/inventory/actions.ts` | `inventory:view` | 9 of 23 |
| `(app)/inventory/movement-actions.ts` | `inventory:view` | 2 of 13 |
| `(app)/invoices/actions.ts` | `financials:view` | 6 of 24 |
| `(app)/projects/cost-analysis-actions.ts` | `projects:view` | 10 of 11 |
| `(app)/projects/labour-actions.ts` | `projects:view` | 3 of 5 |
| `(app)/projects/schedule-actions.ts` | `projects:view` | 1 of 16 |
| `(app)/projects/wip-actions.ts` | `projects:view` | 2 of 4 |
| `(app)/purchase-orders/actions.ts` | `purchaseOrders:view` | 9 of 12 |
| `(app)/quotes/actions.ts` | `quotes:view` | 3 of 16 |
| `(app)/reports/actions.ts` | `reports:view` | 2 of 2 |
| `(app)/reports/financial-actions.ts` | `reports:view` | 2 of 2 |
| `(app)/reports/operational-actions.ts` | `reports:view` | 2 of 2 |
| `(app)/rmas/actions.ts` | `rmas:view` | 10 of 10 |
| `(app)/scheduling/actions.ts` | `scheduling:view` | 0 of 27 — they checked `scheduling:*` through a helper's default argument (static role table, not the DB) |
| `(app)/settings/app-settings-actions.ts` | `settings:view` | 1 of 2 |
| `(app)/settings/category-actions.ts` | `settings:view` | 1 of 4 |
| `(app)/settings/classifications-actions.ts` | `settings:view` | 1 of 6 |
| `(app)/settings/company-settings-actions.ts` | `settings:view` | 8 of 16 |
| `(app)/settings/inventory-vocab-actions.ts` | `settings:view` | 2 of 6 |
| `(app)/settings/manufacturers-actions.ts` | `settings:view` | 1 of 4 |
| `(app)/settings/margin-tiers-actions.ts` | `settings:view` | 1 of 6 |
| `(app)/settings/security/change-password/actions.ts` | `settings:view` | 1 of 1 |
| `(app)/settings/stock-locations-actions.ts` | `settings:view` | 1 of 4 |
| `(app)/settings/techs-actions.ts` | `settings:view` | 1 of 7 |
| `(app)/settings/theme-actions.ts` | `settings:view` | 4 of 12 |
| `(app)/vendors/actions.ts` | `vendors:view` | 6 of 6 |


## The full table (every "use server" file; counts in brackets)
"Checked before / now" lists the checks the actions make, with how many actions make each. In the
"before" column, "signed in only" means a sign-in check and nothing else.

| File (actions) | Module | Page needs | Checked before | Checked now | Checked NOTHING before | Rows limited by |
|---|---|---|---|---|---|---|
| `(app)/activity-actions.ts` (1) | Activity (per-record tabs) | its record's module | *:view | *:view | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/activity/actions.ts` (2) | Activity | `activity:view` | signed in only ×2 | activity:view (module) ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/attachments/actions.ts` (8) | Attachments (any record) | its record's module | record type → its module ×7, record type → its resource ×7, **nothing** | record type → its module ×8 | `listAttachments` | session read, then service-role storage signing (download: the row is read through the session first; drawings: own upload, or a quote the session can see) |
| `(app)/attachments/folder-actions.ts` (9) | Attachments (any record) | its record's module | projects:edit ×8, projects:view | projects:edit ×8, projects:view | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/breadcrumb-actions.ts` (2) | Breadcrumbs | its record's module | **nothing** ×2 | projects:view (module), quotes:view (module) | `resolveProjectCrumbAction`, `resolveQuoteCrumbAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/clients/actions.ts` (16) | Clients | `clients:view` | Admin only ×6, **nothing** ×3, clients:delete ×3, clients:edit ×3, clients:create | Admin only ×6, clients:delete ×3, clients:edit ×3, clients:view (module) ×3, clients:create | `getPrimaryContactAction`, `listClientsAction`, `listSitesAction` | session; service role only for invitation-file cleanup, after the Admin gate |
| `(app)/clients/invite-actions.ts` (8) | Clients (invites) | `clients:view` | Admin only ×8 | Admin only ×8 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/contracts/actions.ts` (20) | Service Contracts | `clients:view` | financials:edit ×11, clients:view ×6, financials:view ×4, quotes:convert ×2 | clients:view (module) ×20, financials:edit ×11, clients:view ×6, financials:view ×4, quotes:convert ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/dashboard/actions.ts` (8) | Dashboard | `dashboard:view` | dashboard:view ×4, financials:view ×3, projects:view ×2, quotes:view ×2, financials:edit, inventory:view, scheduling:view, subcontractors:view | dashboard:view (module) ×8, dashboard:view ×4, financials:view ×3, projects:view ×2, quotes:view ×2, financials:edit, inventory:view, scheduling:view, subcontractors:view | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/dashboard/layout-actions.ts` (4) | Dashboard | `dashboard:view` | settings:manage ×2, dashboard:view, signed in only | dashboard:view (module) ×3, settings:manage ×2, dashboard:view, signed in only | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/devices/actions.ts` (9) | Devices | `devices:view` | projects:edit ×5, projects:view ×3, projects:delete | devices:view (module) ×9, projects:edit ×5, projects:view ×3, projects:delete | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/financials/actions.ts` (48) | Financials | `financials:view` | financials:edit ×25, financials:view ×25 | financials:edit ×25, financials:view ×25 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/global-search-actions.ts` (1) | Global search | its record's module | **nothing** | clients:view (module) | `searchClientsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/inventory/actions.ts` (23) | Inventory | `inventory:view` | **nothing** ×9, inventory:view ×7, inventory:edit ×4, inventory:delete ×3 | inventory:view (module) ×8, inventory:view ×7, *:edit ×4, inventory:edit ×4, inventory:delete ×3, *:create ×2, *:delete, any of inventory,quotes (module) | `listProductsAction`, `listStockForProductAction`, `createProductAction`, `updateProductAction`, `importProductsAction`, `receiveStockAction`, `updateStockUnitAction`, `deleteStockUnitAction`, `returnUnitAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/inventory/count-actions.ts` (8) | Inventory | `inventory:view` | inventory:edit ×5, inventory:view ×3 | inventory:edit ×5, inventory:view ×3 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/inventory/movement-actions.ts` (13) | Inventory | `inventory:view` | inventory:edit ×9, **nothing** ×2, Admin only ×2 | inventory:edit ×9, Admin only ×2, inventory:view (module) ×2 | `listMovementsByProductAction`, `getStockProjectAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/invoices/actions.ts` (24) | Invoices | `financials:view` | financials:edit ×18, **nothing** ×6 | financials:edit ×18, financials:view (module) ×6 | `listInvoicesAction`, `getInvoiceByIdAction`, `listInvoicesForProjectAction`, `listInvoicesForProductAction`, `listBillableMaterialsForProjectAction`, `listInvoicePaymentsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/notifications/actions.ts` (3) | Notifications (own) | signed in (own rows) | **nothing** ×3 | signed in only ×3 | `getMyNotificationsAction`, `markAllNotificationsReadAction`, `markNotificationReadAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/actions.ts` (27) | Projects | `projects:view` | projects:edit ×17, projects:view ×8, projects:create ×2 | projects:edit ×17, projects:view ×8, projects:create ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/assignment-actions.ts` (13) | Projects | `projects:view` | projects:view ×9, projects:edit ×4 | projects:view ×9, projects:edit ×4 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/commissioning-actions.ts` (11) | Projects | `projects:view` | projects:edit ×8, projects:view ×3 | projects:edit ×8, projects:view ×3 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/cost-analysis-actions.ts` (11) | Projects | `projects:view` | financials:edit ×10, projects:view | projects:view (module) ×11, financials:edit ×10, projects:view | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/deficiency-actions.ts` (9) | Projects | `projects:view` | projects:edit ×5, projects:view ×4 | projects:edit ×5, projects:view ×4 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/labour-actions.ts` (5) | Projects | `projects:view` | financials:edit ×3, projects:view ×2 | projects:view (module) ×5, financials:edit ×3, projects:view ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/performance-actions.ts` (2) | Projects | `projects:view` | financials:edit ×2, projects:view ×2 | financials:edit ×2, projects:view ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/rollup-actions.ts` (2) | Projects | `projects:view` | financials:edit ×2, projects:view ×2 | financials:edit ×2, projects:view ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/schedule-actions.ts` (16) | Projects | `projects:view` | projects:edit ×10, projects:view ×5, scheduling:view | projects:view (module) ×16, projects:edit ×10, projects:view ×5, scheduling:view | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/site-log-actions.ts` (10) | Projects | `projects:view` | projects:edit ×7, projects:view ×3 | projects:edit ×7, projects:view ×3 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/task-actions.ts` (9) | Projects | `projects:view` | projects:edit ×5, projects:view ×4 | projects:edit ×5, projects:view ×4 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/warranty-bond-actions.ts` (13) | Projects | `projects:view` | projects:edit ×8, projects:view ×5 | projects:edit ×8, projects:view ×5 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/projects/wip-actions.ts` (4) | Projects | `projects:view` | financials:edit ×4, projects:view ×2 | financials:edit ×4, projects:view (module) ×4, projects:view ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/purchase-orders/actions.ts` (12) | Purchase Orders | `purchaseOrders:view` | Admin only ×3, inventory:edit ×3, inventory:viewCost ×3, **nothing**, inventory:create, inventory:delete | purchaseOrders:view (module) ×9, Admin only ×3, inventory:edit ×3, inventory:viewCost ×3, inventory:create, inventory:delete | `getLastVendorIdForProductAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/quotes/actions.ts` (16) | Quotes | `quotes:view` | Admin only ×7, **nothing** ×3, quotes:view ×3, quotes:edit ×2, quotes:create | Admin only ×7, quotes:view ×3, quotes:view (module) ×3, quotes:edit ×2, quotes:create | `getQuoteByIdAction`, `getQuotePickerDataAction`, `getQuoteAuditEventsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/reports/actions.ts` (2) | Reports | `reports:view` | financials:edit ×2 | financials:edit ×2, reports:view (module) ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/reports/financial-actions.ts` (2) | Reports | `reports:view` | financials:tier ×2 | financials:tier ×2, reports:view (module) ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/reports/operational-actions.ts` (2) | Reports | `reports:view` | *:* ×2 | *:* ×2, reports:view (module) ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/reports/saved-actions.ts` (12) | Reports | `reports:view` | Admin only ×10, reports:view ×2 | Admin only ×10, reports:view ×2, reports:view (module) ×2 | — | session; service role only for scheduled delivery (Admin-only, SCOPE-1) |
| `(app)/rmas/actions.ts` (10) | Returns / RMAs | `rmas:view` | inventory:edit ×6, **nothing** ×2, inventory:view ×2 | rmas:view (module) ×10, inventory:edit ×6, inventory:view ×2 | `listVendorsForRmaAction`, `listRmasAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/scheduling/actions.ts` (27) | Scheduling | `scheduling:view` | *:edit ×15, *:view ×10, edit:financials ×2 | scheduling:view (module) ×27, *:edit ×15, *:view ×10, edit:financials ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/app-settings-actions.ts` (2) | Settings | `settings:view` | **nothing**, Admin only | Admin only, signed in only | `getNumericSettingAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/category-actions.ts` (4) | Settings | `settings:view` | Admin only ×3, **nothing** | Admin only ×3, signed in only | `listCategoriesAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/classifications-actions.ts` (6) | Settings | `settings:view` | Admin only ×5, **nothing** | Admin only ×5, signed in only | `listClassificationsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/company-settings-actions.ts` (16) | Settings | `settings:view` | **nothing** ×8, Admin only ×8 | Admin only ×8, signed in only ×8 | `getPoSenderAction`, `getEmailAddressesAction`, `getDefaultTermsAction`, `getHoldbackHstTreatmentAction`, `getDefaultTermsGuardianAction`, `getTierTextsAction`, `getTierDisclaimerAction`, `getWorkingCalendarAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/inventory-vocab-actions.ts` (6) | Settings | `settings:view` | Admin only ×4, **nothing** ×2 | Admin only ×4, signed in only ×2 | `listInventoryVocabAction`, `listSubcategoriesAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/manufacturers-actions.ts` (4) | Settings | `settings:view` | Admin only ×3, **nothing** | Admin only ×3, signed in only | `listManufacturersAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/margin-tiers-actions.ts` (6) | Settings | `settings:view` | Admin only ×5, **nothing** | Admin only ×5, signed in only | `listMarginTiersAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/security/change-password/actions.ts` (1) | Settings | `settings:view` | signed in only | signed in only | — | own account only |
| `(app)/settings/settings-audit-actions.ts` (4) | Settings | `settings:view` | Admin only ×4 | Admin only ×4 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/stock-locations-actions.ts` (4) | Settings | `settings:view` | Admin only ×3, **nothing** | Admin only ×3, signed in only | `listStockLocationsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/techs-actions.ts` (7) | Settings | `settings:view` | Admin only ×6, **nothing** | Admin only ×6, signed in only | `listTechsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/settings/theme-actions.ts` (12) | Settings | `settings:view` | settings:manage ×8, signed in only ×4 | settings:manage ×8, signed in only ×4 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/sites/[id]/access-actions.ts` (4) | Sites | `clients:view` | Admin only ×4 | Admin only ×4 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/subcontractors/actions.ts` (23) | Subcontractors | `subcontractors:view` | subcontractors:view ×12, subcontractors:edit ×9, subcontractors:create, subcontractors:delete | subcontractors:view ×12, subcontractors:edit ×9, subcontractors:create, subcontractors:delete | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/users/actions.ts` (5) | Users & Permissions | `users:view` | Admin only ×5 | Admin only ×5 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/users/permission-override-actions.ts` (5) | Users & Permissions | `users:view` | Admin only ×5 | Admin only ×5 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/users/role-permission-actions.ts` (2) | Users & Permissions | `users:view` | Admin only ×2 | Admin only ×2 | — | session → RLS (SCOPE-1 + SCOPE-2) |
| `(app)/vendors/actions.ts` (6) | Vendors | `vendors:view` | financials:view ×2, **nothing**, inventory:create, inventory:delete, inventory:edit, inventory:view | vendors:view (module) ×6, financials:view ×2, inventory:create, inventory:delete, inventory:edit, inventory:view | `listVendorsAction` | session → RLS (SCOPE-1 + SCOPE-2) |
| `(auth)/login/actions.ts` (2) | Login (public) | none (public) | **nothing**, signed in only | **nothing**, signed in only | `signOutAction` | no records |
| `auth/forgot-password/actions.ts` (1) | Auth flows (public) | none (public) | **nothing** | **nothing** | `requestPasswordResetAction` | no records |
| `auth/reset-password/actions.ts` (1) | Auth flows (public) | none (public) | signed in only | signed in only | — | no records |
| `auth/set-password/actions.ts` (1) | Auth flows (public) | none (public) | signed in only | signed in only | — | no records |
| `auth/verify-otp/actions.ts` (2) | Auth flows (public) | none (public) | signed in only ×2 | signed in only ×2 | — | no records |
| `invite/[token]/actions.ts` (8) | Client invite portal (token) | none (token) | **nothing** ×8 | **nothing** ×8 | `getInvitationAction`, `getTierDescriptionsAction`, `getTierDisclaimersAction`, `getInviteTermsAction`, `saveClientFormAction`, `saveSiteFormAction`, `signTcAction`, `submitInvitationAction` | token-scoped |
| `q/[token]/actions.ts` (2) | Quote portal (token) | none (token) | **nothing** ×2 | **nothing** ×2 | `acceptQuoteAction`, `declineQuoteAction` | token-scoped |

## Verification
- `__tests__/security/perm-enforce-1-direct.test.ts` calls every exported server action **directly**:
  - **Signed out:** every non-public action in all 64 files refuses with `{ ok: false, error }` and
    never reaches the service role.
  - **As a Sales Rep:** every endpoint in Vendors, Purchase Orders, RMAs, Devices, Subcontractors,
    Reports (4 files) and Activity refuses and touches no data at all. Invoices and inventory writes are
    refused too.
  - **Records:** a quote the session can't see (another site, or not theirs at own-only) is refused, not
    `null`. A drawing is not signed for another user's path. Unknown attachment types are refused rather
    than checked against Inventory. Exports run through the session, never the service role.
  - **Admin:** passes every module gate.
- Row-level scope (which rows a permitted caller gets) is proven against the real database by the SCOPE-1
  and SCOPE-2 harnesses (`supabase/tests/`), which every session read goes through.
- The table above was generated from the code with a TypeScript-AST analyser: before = `main` at 0143,
  after = this branch.
