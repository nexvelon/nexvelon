# SOLD-BY-1 — who sold a service contract, and who signed off each check

Migration `0148_sold_by_1_attribution.sql` · branch `feat/sold-by-1-attribution` · 2026-12-05

## Step 1 findings (before building)

### 1a — what service contracts carried

`created_by` and `updated_by` only, with no owner or seller. SCOPE-2 treated `created_by` as the
owner, which is the wrong person whenever one person sells a deal and another keys it in.

### 1b — existing contracts

**0 service contracts exist.** Nothing needs backfilling and nothing is ambiguous. (Had there
been any, `sold_by = created_by` would only have been applied if every one was Jay's.)

### 1c — visibility before and after

**Before (SCOPE-2, 0143):** you could see a contract if you held its site **and** either saw
everything on your sites (`records:viewAll`) or had created it.

**After:** you can see a contract only if you are an **Admin**, **the person in `sold_by`**, or
someone it is **explicitly shared with** (a person or a role).
- Holding the site, `records:viewAll`, and having entered the contract all grant nothing.
- Its lines, invoices, credits, late fees and activity all follow, because they go through
  `nx_can_see_contract`.

**Writes:** seeing a contract is not enough to change it. A non-Admin edit or delete also needs
`financials:edit`, which the app already required. This stops a seller rep repricing their
contract through the API.

### 1d — a contract with no site

`site_id` is nullable. Under SCOPE-2 a contract with no site was Admin-only, because the site
test failed. Under SOLD-BY-1 the site no longer matters: it is visible to Admin, its seller,
and its shares, the same as any contract.

### 1e — commissioning items

**0 commissioning items and 0 runs exist**, so **0 completed items have no signer**. Before this
change an item recorded no person at all.

## Why contracts are tighter than every other record

Every other record type is visible to whoever holds its site. A service contract isn't: it is
the recurring-revenue book that renewals and commission are paid from. Jay's decision is that
it belongs to the person who sold it, and that other reps and roles on the same site don't see
it. **This is deliberate, not a bug.**

To give someone else access, Jay uses "Who can see this contract" on the contract page.

**Consequence:** an Accountant who keys in a rep's sale no longer sees that contract afterwards,
unless it is shared with them or with the Accountant role. The form says so before saving, and
the confirmation says so after.

## What was built

### Service contracts

- **`sold_by`:**
  - On create, the form defaults it to the person entering it, but it is an explicit, editable
    choice; the server refuses a create without one.
  - On conversion from a quote, it defaults to the **quote's owner** (the rep who sold the
    quote), and is also editable.
  - Later, only an Admin can change it. Both the app and the database refuse anyone else.
  - Every set and every change writes an `activity_log` row (`changes.sold_by`).
- **`service_contract_assignments` + "Who can see this contract":** the same mechanism and
  picker as clients.
  - SCOPE-4's client control became `RecordAccessSection`, built on the SCOPE-1B site
    picker's parts. Clients and contracts both render it.
  - The grant/revoke logic is `lib/scope/record-grants.ts`, used by both.
  - That makes one mechanism in three places, with no fourth copy.
- **`nx_create_service_contract(contract, lines)`** creates a contract and its lines in one
  database call. It is needed because whoever enters a contract sold by someone else can't see
  it afterwards, so a second request to add the lines would be refused.
  - It checks: the caller is signed in; they hold `financials:edit` (or `quotes:convert`); they
    can see the client and site; and the seller is an active user.
  - `created_by` is always set to the caller.
- **Contract page:**
  - a "Sold by" fact;
  - the Admin panel;
  - "not found" now also explains "it belongs to someone else and hasn't been shared with you".

### Commissioning sign-off

- `completed_by` / `completed_at` are stamped **by the database** when a result is set to
  pass, fail or n/a. They come from the signed-in user and the clock; whatever the request sent
  is ignored.
- Setting an item back to pending clears them. Changing the result re-stamps them, so they
  always describe the current result. Every change is audited (`changes.signed_off`).
- Only an Admin can change them directly.
- They are shown under each item on the job's Commissioning tab, and in a new "Signed off"
  column on the commissioning certificate PDF (the only commissioning export).
- Items completed before this change show **"Not recorded"** and are never given a name. A
  fabricated sign-off on a fire system is worse than an absent one.
- Who can see commissioning items is **unchanged**: anyone holding the site sees the whole list.

## Proof

**Database check** (`supabase/tests/sold_by_1_check.sql`): **51/51** pass, run against the live
database with the migration body, in one transaction that is rolled back. It covers:
- two reps on the same site each see only what they sold;
- an Accountant who entered both sees neither, but sees their own sale;
- a Technician holding the same site sees none;
- `records:viewAll` granted to a rep reveals nothing, including the lines;
- sharing with a person or a role reveals the contract to exactly them, and revoking hides it;
- Admin sees all;
- moving `sold_by` moves visibility and writes an audit row with the Admin as actor;
- a rep can't change the seller or reprice their own contract;
- a direct insert of someone else's sale is refused;
- the create function refuses a missing seller and a caller without permission;
- a sign-off records the actor and time, a forged signer is ignored, and only an Admin can
  edit it;
- resetting to pending clears the sign-off;
- an old completed check stays "not recorded" after an edit;
- the whole list is visible to the site, and none of it to anyone else.

**App tests** (`__tests__/scope/sold-by-1.test.tsx`, plus the conversion tests). Each calls the
action directly and asserts the payload:
- the seller is required, and the Admin-only change is enforced;
- the payload sent to the create function is correct;
- a rep calling the share endpoints is refused and nothing is written;
- shares and revokes are audited;
- one picker is used for both clients and contracts;
- the sign-off text is correct, and "Not recorded" never gets a name;
- conversion defaults the seller to the quote's owner;
- the migration text guards hold.

## Needs a browser

- **As an Accountant:**
  1. create a contract with "Sold by" set to a rep;
  2. check the warning before saving and the confirmation after;
  3. check the contract is gone from the Accountant's list.
- **As Jay:**
  1. on the contract page, check the "Sold by" fact;
  2. share it with a person and a role, then revoke one;
  3. change "Sold by" in the edit drawer, and check the contract's activity.
- **Convert a quote:** check the dialog pre-selects the quote owner.
- **Commissioning:**
  1. set a check to pass and see "Signed off: <name> · <time>";
  2. sign off the run and open the certificate PDF's "Signed off" column.
