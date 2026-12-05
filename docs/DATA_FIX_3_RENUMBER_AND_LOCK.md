# DATA-FIX-3 — renumber the two empty duplicates and lock quote numbers

**Status:** migration 0146 applied (2026-12-04 / 2026-12-05 UTC). Jay chose to renumber, not delete.

## What changed in the data — exactly two quotes

| Quote | Client | Before | After | Previous numbers |
|---|---|---|---|---|
| `q-0gahmivm` | Excelligent Care | Q-260720 | **Q-260723** | Q-260720 |
| `q-plpmneen` | Trade name XYZ | Q-260722 | **Q-260724** | Q-260722 |

Both are $0 with no name and one history row: the empty duplicates the pre-DATA-FIX-1 save bug
produced. The new numbers came from the live generator (`next_sequential_quote_number`, 0144),
whose counter is now 260724. The number in the column and the number in the stored quote data
were changed together. Nothing else on either row changed except `updated_at`, which the existing
trigger sets.

The real quotes keep their numbers: `q-dk574gr4` (Waterloo, $4,501.60) is still Q-260720 and
`q-1q4z25q2` is still Q-260722. **No PDF was regenerated.**

**The other nine rows are byte-identical.** I compared the md5 of each row taken before the
migration with the same row afterwards (leaving out the new column, which is NULL on them):
every row except the two above is unchanged, both real quotes included. There are 11 quotes
before and after.

## Audit rows written (quote_audit_log, event `renumbered`)

| Quote | From → to | Who | When (UTC) | Reason |
|---|---|---|---|---|
| `q-0gahmivm` | Q-260720 → Q-260723 | Jay Shah (DATA-FIX-3, migration 0146) | 2026-12-05 00:00:07 | empty duplicate created by the pre-DATA-FIX-1 save bug |
| `q-plpmneen` | Q-260722 → Q-260724 | Jay Shah (DATA-FIX-3, migration 0146) | 2026-12-05 00:00:07 | empty duplicate created by the pre-DATA-FIX-1 save bug |

The quote's History panel shows these as "Renumbered Q-260720 → Q-260723 — empty duplicate …".

## Quote numbers are now unique in the database

`quotes_number_key UNIQUE (number)` is on. Checked on the live database: no number is shared,
and inserting a second Q-260720 is refused with
`duplicate key value violates unique constraint "quotes_number_key"` (that check was rolled back).

## The mechanism for future renumbers

- **The field:** `quotes.previous_numbers` (text[], NULL unless the quote was renumbered) holds
  the numbers a quote had before, oldest first. The app reads it as `Quote.previousNumbers`. It
  lives only in its own column, never in the stored quote data.
- **Search:** the quotes list, the global search and its command palette all match a quote by
  any previous number (`quoteMatchesSearch`). The palette shows "Previously Q-…".
- **Renumbering from the app:** the number edit in the quote builder (`updateQuoteNumberAction`)
  now adds the old number to `previous_numbers` and writes a `renumbered` audit row with the real
  old → new numbers. Before this change it wrote `from: null`.

## Counts

| | before | after |
|---|---|---|
| quotes | 11 | 11 |
| quotes sharing a number | 2 pairs | 0 |
| quotes with a previous number | — (no column) | 2 |
| quote_audit_log | 1,948 | 1,950 |
| quote_number_counter | 260722 | 260724 |
