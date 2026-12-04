# DATA-FIX-1 — duplicate quote numbers

**Status:** generator fixed and migration 0144 applied (2026-12-04).
**Nothing was renumbered, deleted or backfilled.** Both duplicate pairs are exactly as they were.
The quote-number UNIQUE constraint waits until Jay decides which quote in each pair gets a new
number.

## 1a. Every duplicate number

Fresh fetch on 2026-12-04, before and after the migration (same both times):

| Number | Quote ids |
|---|---|
| Q-260720 | `q-0gahmivm`, `q-dk574gr4` |
| Q-260722 | `q-plpmneen`, `q-1q4z25q2` |

No other quote number is shared.

## 1b. The two Q-260720 quotes, side by side

| | `q-0gahmivm` | `q-dk574gr4` |
|---|---|---|
| Client | Excelligent Care | Waterloo Restaurant |
| Site | none | none |
| Created | 2026-09-12 06:34:04 | 2026-09-12 06:34:09 (5 s later) |
| Total | $0.00 | $4,501.60 |
| Status | Draft | Draft |
| Owner | Jay | Jay |
| Edit history | "created" only, never edited | 172 updates, 06:35 to 07:36 |
| Emailed | no record | no record |
| Portal link sent / opened | none | none |
| Signed / accepted | no | no |
| PO / invoice / project / contract | none | none |
| Documents / activity | none | none |

Nothing in the app shows either quote being sent. If one went to a customer, it was sent outside
the app (for example, a downloaded PDF emailed by hand). **Please check your sent mail for
"Q-260720" before choosing.**

The Q-260722 pair are two blank $0 Drafts on "Trade name XYZ / Test Site ABC", created 4 s apart
(2026-12-04 16:24:13 and 16:24:17) by SalesTeam 6. Each has only a "created" event.

## 1c. How two quotes got the same number

There were two separate causes. The code is quoted from main as of `0d34bd0`.

**Cause 1: the ghost twin (this is what produced both pairs).**
1. `/quotes/new/page.tsx` (a server component) called `mintQuoteNumber()` on every render and
   passed the result to `NewQuotePageClient` as `initialNumber`.
2. `NewQuotePageClient` built the new quote in a `useMemo` keyed on `[owner.id, quotesLoaded,
   initialNumber]`, with `id: newId("q")`.
3. The first autosave calls `upsertQuoteAction`, which runs `revalidatePath("/quotes")`. That
   re-renders `/quotes/new`, which mints a new number and passes it as a new `initialNumber`.
4. `useMemo` therefore rebuilds `initial` with a **new id**. `QuoteBuilder` keeps the **old
   number** in state (`useState(initial.number)`), but `persist()` writes `id: initial.id`.
5. The next autosave inserts a second row: a new id with the old number.

The same pattern shows elsewhere: every real quote has a $0, "created"-only twin about 4.5 s
earlier (Q-260711 next to Q-260715; Q-260716 next to Q-260719). Most twins got their own number
because the re-render minted one first. Q-260720 and Q-260722 are the cases where the numbers
coincided.

**Cause 2: the generator could hand out the same number twice.**
`next_sequential_quote_number()` (migration 0089) returned `MAX(existing)+1`:
- It was SECURITY INVOKER, so since SCOPE-1/2 the MAX only saw the caller's own quotes. A rep who
  sees none got Q-10000, a number already in use.
- Nothing reserved the number, so two mints before either quote saved returned the same value.

There were also two app-side ways to write a duplicate:
- `updateQuoteNumberAction` had a `force` flag ("Save with duplicate").
- The list page's Duplicate button used a client-side timestamp number.

## 1d. The other numbered records

| Number | Constraint | Duplicates | How it's generated |
|---|---|---|---|
| invoices.invoice_number | UNIQUE | none (0 rows) | `next_invoice_seq`, an atomic SECURITY DEFINER counter (safe) |
| projects.project_number | UNIQUE | none (0 rows) | timestamp |
| rmas.rma_number | UNIQUE | none (0 rows) | MAX+1 from the session (the RLS risk, but the constraint makes it fail loudly) |
| sub_agreements.agreement_number (work orders) | UNIQUE | none (0 rows) | `next_sub_agreement_number`, MAX+1 SECURITY INVOKER (same: fails loudly) |
| schedule_jobs.reference | UNIQUE | none | — |
| project_jobs (project_id, co_number) | UNIQUE | none | — |
| purchase_orders.po_number | **plain index only, now UNIQUE** | none (0 rows) | timestamp to the second |
| quotes.number | **none, still none** | 2 pairs | fixed here |

## 2–3. What changed

**Migration 0144** (applied; it modifies no table that has rows):
- `quote_number_counter` is a new one-row table with no client access. It was seeded from the
  highest Q-number in use (260722).
- `next_sequential_quote_number()` is now SECURITY DEFINER. It takes the next value from the
  counter in one atomic statement, so no two calls ever get the same number, and it skips past
  any higher number that already exists.
- `nx_quote_number_taken(number, exclude_id)` checks for a clash across the whole business. It
  answers yes or no, never with another quote's id.
- `purchase_orders.po_number` is now UNIQUE.
- quotes.number is **not** UNIQUE yet; adding it now would fail on the two pairs.

**App:**
- `/quotes/new` no longer mints on the server render. The screen mints once, through
  `mintQuoteNumberAction`, and builds the new quote once (in a ref), so a revalidation can't
  change its id.
- `upsertQuoteAction`:
  - once a quote exists, the server owns its number, and an ordinary save keeps the stored
    number;
  - on create, a number already in use (or a blank one) is replaced by a freshly minted number.
- `updateQuoteNumberAction` refuses a number in use. There is no override, and it doesn't return
  the other quote's id. The builder's "Save with duplicate" dialog is gone; the user now sees "Quote
  number X is already used by another quote."
- The list page's Duplicate leaves the number blank, and the server mints it.

**Proof:**
- `__tests__/data-fix/`:
  - a render test shows the new-quote screen keeps one id and one number across server
    re-renders (it fails on the old code);
  - save-path tests cover the twin case, two creates with the same number, and update keeping
    the stored number;
  - migration guards.
- The live database, in a rolled-back run after applying: two mints returned Q-260723 and
  Q-260724, `taken('Q-260720')` = true, and the PO constraint is type `u`.
- The pre-apply dry run, also rolled back: a rep who sees 0 quotes minted Q-260723; the rep
  can't read the counter; a duplicate PO was refused.

**Row counts before and after:**

| quotes | invoices | purchase_orders | rmas | projects | activity_log |
|---|---|---|---|---|---|
| 11 | 0 | 0 | 0 | 0 | 98 |

## 4. Recommendation (not done; needs Jay)

- **Q-260720: give `q-0gahmivm` (Excelligent Care, $0) a new number.** It was never edited, has
  no lines and nothing links to it. It's the ghost twin. The Waterloo quote (`q-dk574gr4`) is the
  real one and keeps Q-260720. Do this unless your sent mail shows Excelligent received a
  "Q-260720".
- **Q-260722:** both rows are the rep's untouched blanks. Renumber either, or delete both if
  SalesTeam 6 confirms they're unused. (Deleting is Jay's call; nothing here deletes.)
- **When a quote is renumbered, keep its old number findable.** Store the old number on the quote
  and include it in quote search, so someone searching the number a customer quotes back still
  finds it. Neither the renumbering nor the old-number field is built in this chunk.
- After both pairs are resolved: add `UNIQUE (number)` on quotes.

## Follow-ups

- The quote-number UNIQUE constraint, after Jay resolves both pairs.
- Work-order (`next_sub_agreement_number`), RMA and inventory-count (`next_count_reference`)
  numbers are MAX+1 under the caller's row security. Their UNIQUE constraints make a clash fail
  loudly rather than duplicate, but under SCOPE-1/2 a rep can hit that failure. Move them to
  counters like this one.
- If minting fails, the new-quote screen falls back to the legacy timestamp number
  (`Q-YYMMDDHHMMSS-NN`). The first save keeps it unless it is taken.
- If a never-saved new quote is given a number that is already in use, the save replaces it with
  a fresh number. The builder header shows the old number until the page reloads; the list shows
  the stored one.
