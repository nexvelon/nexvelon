# Destructive actions: who is recorded, and why

Jay asked on 2026-12-06 (PERM-GRANULAR-1, Step 3 addendum) whether any other destructive action records who did it but not why. This file is the list he asked for.

**Nothing here is fixed in this chunk.** The three stock actions Jay named are fixed in migration 0159:
- manual stock add;
- manual unit removal;
- received-PO reversal.

All three now record who, when and a mandatory reason, in `stock_adjustments`.

Sources:
- Read from the code at `dadec2a`, plus the work on this branch.
- Line numbers are approximate. "AL" means an `activity_log` row, whose actor comes from the session.
- "updated_by only" means the only trace is a column that the next edit overwrites.

## Summary

| | Count |
|---|---|
| Destructive actions found (the three above excluded) | 99 |
| Mandatory reason | **2**: `waiveLateFeeAction` and `adjustStockQuantityAction` |
| Optional reason | **5**: `updateProjectStatusAction`, `updateJobStatusAction`, quote → Revision (required in the UI, not on the server), quote → Closed, portal `declineQuoteAction` |
| No reason | **92** |
| Neither who **nor** why | **28** (listed below) |
| Who only in an overwritable column | **9** |

The database has no generic audit trigger covering these tables.

### Three more ways to make stock disappear

These sit outside the three stock actions Jay named.
- **`adjustStockQuantityAction`** (`movement-actions.ts`) changes a quantity by hand. It already requires a reason, but it uses its own switch, not `inventory:adjustStock`.
- **`markLostAction`** writes off a unit as lost. It records who (AL) but no reason.
- **`deleteReceivedBatchRowsAction`** hard-deletes received rows. It records who (AL) but no reason.

Moving these under `inventory:adjustStock` would change who can do them, so that is Jay's call.

## Records neither who nor why (28)

| Area | Actions |
|---|---|
| Bills | `deleteBillPaymentAction` |
| Quotes | `deleteQuoteAuditByIdAction`, `deleteAllQuoteAuditForQuoteAction` (both erase the audit history itself) |
| Projects | `deleteLogAction` (site logs, submitted ones included), `removeCrewAction`, **`deleteLabourEntryAction`** (removes cost with no trace), `deleteMilestoneAction`, `removeDependencyAction`, `removeTaskDependencyAction`, `deleteWarrantyAction`, `deleteBondAction` (the bond row), `deleteAssignmentAction`, `deleteCostCodeAction`, `deleteSnapshotAction` |
| Scheduling | `deleteScheduleJobAction`, `deleteTechCertificationAction` |
| Clients | `deletePendingApplicationAction` (deletes a client, its sites and the invitation) |
| Attachments | `deleteAttachmentsForEntity`, `deleteFolderAttachmentAction` |
| Users | `setUserGrantAction` (disabling one deletes the grant row) |
| Settings | `deleteTechAction`, `deleteCategoryAction`, `deleteManufacturerAction`, `deleteStockLocationAction`, `hardDeleteClassificationAction`, `hardDeleteMarginTierAction`, **`deleteAuditEntryAction`** (erases a `settings_audit_log` row) |
| Dashboard | `resetUserLayoutAction` (affects only your own layout) |

`voidBillAction` also leaves no trace when the bill has no project.

## Records who, but not why: the money-moving ones

| Action | What it negates | Who |
|---|---|---|
| `setInvoiceStatusAction` → void | an invoice | AL status from/to; the code notes "no void-reason field captured today" |
| `deleteInvoicePaymentAction` | a payment | AL `payment_reversed` |
| `deleteDepositAction`, `unapplyDepositAction` | a deposit / its application | AL |
| `voidBillAction` | a vendor bill | AL only if the bill has a project |
| `voidHoldbackReleaseAction` | a holdback release and its invoice | AL ×2 |
| `cancelContractAction` | a service contract (issues credits) | AL, `updated_by`, credit `created_by` |
| `markRmaCreditedAction`, `cancelRmaAction` | RMA credit / cancel | AL |
| `applyCountAction` | stock quantities (cycle count) | `applied_by` + AL; the reason is filled in by the system |
| `hardDeleteClientAction`, `hardDeleteSiteAction` | a client or site, permanently | AL; the typed-name confirmation isn't a reason |
| `suspendUserAction`, `terminateUserAction` | a user's access | `auth_audit_log` |
| `revokeUserOverrideAction` | a permission override | `permission_audit`, with the reason hard-coded to null |

## Who only in a column the next edit overwrites (9)

`cancelRunAction`, `setAssignmentStatusAction`, `setScheduleJobStatusAction`, `setAbsenceStatusAction`, `cancelCountAction`, `setAgreementStatusAction`, `softDeleteClassificationAction`, `softDeleteMarginTierAction`, `deleteInventoryVocabAction`.

## Everything else

The remaining actions record who through `activity_log` and give no reason. Examples:
- deletes of tasks, deficiencies, commissioning items, cost centers, change orders, job line items, POs, contacts, subcontractors, compliance docs, vendors, devices, saved reports and schedules;
- PO cancel, close and reopen;
- quote delete;
- booking cancel and unconvert.
