# AUDIT-DEL-2 — deleting audit history is always recorded

**Decision (Jay, 2026-12-06):** this revises the PERM-DB-2 addendum. There is no "delete
with no trace". Admin keeps the five history-delete tools, and they have one behaviour:
every delete is written to the append-only `audit_deletions` log. The record holds who
deleted, when, a snapshot of exactly what was erased, and a mandatory typed reason.

## Jay's reasoning (recorded as given)

Every audit and history table is now append-only in the database: no signed-in role has a
DELETE or UPDATE policy on them. That left Admin's buttons, running through the service
role, as the only way to erase history, and so the single weak point in an otherwise
tamper-proof trail.

The audit is what proves what was quoted, sent and commissioned if a client, an insurer or
a ULC inspector disputes it. A record that could have been erased invisibly is worth nothing
in a dispute. And once anyone besides Jay holds Admin, a no-trace delete becomes a tool for
erasing evidence of their own actions. It would leave not even the fact that something was
erased.

## What changed

| Layer | Before | After |
|---|---|---|
| UI (5 buttons) | Choose "with reason" or "no trace" | A reason is always required, and the prompt says the delete is recorded |
| Server actions | Accepted `{ mode: "no_trace" }` | Accept only `{ reason }` (≥ 3 chars). Any other input is refused |
| Service-role helpers | 5 direct `.delete()` calls on audit tables | Removed. The only path is `deleteAuditRowsWithRecord` → `admin_delete_audit_rows` |
| Database (0163) | Service role could delete audit rows freely | `admin_delete_audit_rows` snapshots, records and deletes in one transaction, and only `service_role` can run it. A `BEFORE DELETE` trigger on `quote_audit_log`, `settings_audit_log` and `stock_movements` refuses every other delete, service role included. `TRUNCATE` is refused |
| `audit_deletions` | Append-only for signed-in users only | Refuses UPDATE, DELETE and TRUNCATE from everyone, service role included |
| Deleting a part | `stock_movements` ON DELETE CASCADE silently erased the part's movement history | ON DELETE RESTRICT: a part with movement history can't be deleted |

**Live check (run inside a transaction, then rolled back), as `service_role`:**

| Attempt | Result |
|---|---|
| Direct delete | Refused |
| Blank reason | Refused |
| A table outside the three | Refused |
| Recorded delete | Erased 1 row and wrote 1 record |
| Update the record | Refused |
| Delete the record | Refused |

## Was "no trace" ever used?

**No.**

- The option shipped with 0162, applied 2026-12-06 06:57 UTC.
- From then until 0163 there were **zero** HTTP DELETE requests of any kind in the Supabase API logs. All app data access goes through those logs, service role included.
- `audit_deletions` had 0 rows.

So nothing was erased through it, and nothing is unrecoverable because of it.

The tables' lifetime delete counters run from 2026-04-26:

| Table | Deletes |
|---|---|
| `quote_audit_log` | 311 |
| `stock_movements` | 27 |
| `settings_audit_log` | 10 |

All of those predate 0162. They came from the earlier AUDIT-1 and POLISH-30 hard deletes, which never recorded anything, and from any part deletions that cascaded. Those rows are already gone and the database keeps no copy of them. Supabase's daily backups are the only possible source, if any of them matter.

## Is there a sixth way to erase history?

Swept every `createAdminClient` user (35 files) and every FK, policy, grant and function touching a history table:

- **Found one, now closed:** deleting a part cascaded away its `stock_movements`. It did not even need the service role: anyone with `inventory:delete` could trigger it, Warehouse included. 0163 makes this RESTRICT.
- **No other service-role path deletes history.** No code anywhere deletes from `quote_audit_log`, `settings_audit_log`, `stock_movements`, `permission_audit`, `activity_log`, `schedule_audit`, `email_log` or `audit_deletions` except through the recorded function. No database function deletes from them.
- **Not erasure, noted:**
  - FKs with `ON DELETE SET NULL` from the history tables to users, techs and schedule rows blank a pointer, never the row. Examples: `activity_log` → user and `schedule_audit` → job.
  - `quote_audit_log` has no FK to quotes, so deleting a quote leaves its history intact.
  - `permission_audit` is NO ACTION, so it blocks deleting a user who has history.
- **Outside these five tools:**
  - `authenticated` held TRUNCATE on `activity_log`, `email_log` and `schedule_audit`. The app couldn't issue it (PostgREST has no TRUNCATE), so it wasn't reachable. **Revoked in 0164.**
  - The same 0163 delete guard could extend to `activity_log`, `permission_audit` and `schedule_audit`. Today only RLS protects them (no DELETE policy), which the service role bypasses, though no code path uses that.

## Test data before go-live

This is a one-off server-side cleanup, run as the database owner (migration or SQL editor) when Jay asks for it. There is no user-facing tool for it, and the app has no way to reach one.
