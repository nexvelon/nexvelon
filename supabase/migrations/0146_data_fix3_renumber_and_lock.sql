-- 0146_data_fix3_renumber_and_lock.sql
-- DATA-FIX-3 — renumber the two empty duplicates, keep their old numbers, lock quote numbers.
-- Background and the side-by-side: docs/DATA_FIX_1_QUOTE_NUMBERS.md (DATA-FIX-1) and
-- docs/DATA_FIX_3_RENUMBER_AND_LOCK.md.
--
-- JAY'S DECISION (2026-12-04): renumber, don't delete. Exactly these two rows change:
--   q-0gahmivm  Q-260720  Excelligent Care  $0, no name, 1 history row  → next number
--   q-plpmneen  Q-260722  Trade name XYZ    $0, no name, 1 history row  → next number
-- The real quotes keep their numbers: q-dk574gr4 (Waterloo) stays Q-260720, q-1q4z25q2 stays
-- Q-260722. No other quote is touched. No PDF is regenerated.
--
-- WHAT THIS CHANGES:
--   • quotes.previous_numbers (text[], NULL, no default): numbers a quote had before a renumber.
--     NULL on every row except the two renumbered here. The app searches it.
--   • The two rows above: number (column and data blob) → the next number from the live
--     generator (next_sequential_quote_number, 0144), previous_numbers → {old number}.
--   • quote_audit_log: one 'renumbered' row per quote (old → new, who, when, reason).
--   • UNIQUE (number) on quotes.
-- Tables with rows touched: quotes (2 rows updated, 1 column added), quote_audit_log (+2 rows).

BEGIN;

ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS previous_numbers text[];

DO $fix$
DECLARE
  v_jay constant uuid := 'e38d38d4-428e-4112-bd5a-76d2bf7b67bb';
  v_reason constant text := 'empty duplicate created by the pre-DATA-FIX-1 save bug';
  r record;
  v_new text;
  v_n int;
BEGIN
  -- Refuse to run unless the rows are exactly what Jay decided on.
  FOR r IN SELECT * FROM (VALUES
      ('q-0gahmivm', 'Q-260720', 'q-dk574gr4'),
      ('q-plpmneen', 'Q-260722', 'q-1q4z25q2')) t(dup_id, num, real_id) LOOP
    SELECT count(*) INTO v_n FROM public.quotes q
     WHERE q.id = r.dup_id AND q.number = r.num AND q.total = 0
       AND coalesce(q.data->>'name', '') = '' AND q.previous_numbers IS NULL
       AND (SELECT count(*) FROM public.quote_audit_log a WHERE a.quote_id = q.id) = 1;
    IF v_n <> 1 THEN RAISE EXCEPTION 'DATA-FIX-3: % is not the empty duplicate of % it was decided on', r.dup_id, r.num; END IF;
    SELECT count(*) INTO v_n FROM public.quotes WHERE number = r.num;
    IF v_n <> 2 THEN RAISE EXCEPTION 'DATA-FIX-3: expected 2 quotes numbered %, found %', r.num, v_n; END IF;
    SELECT count(*) INTO v_n FROM public.quotes WHERE id = r.real_id AND number = r.num;
    IF v_n <> 1 THEN RAISE EXCEPTION 'DATA-FIX-3: real quote % is not numbered %', r.real_id, r.num; END IF;
  END LOOP;

  -- Renumber, in creation order, from the live generator.
  FOR r IN SELECT * FROM (VALUES (1, 'q-0gahmivm', 'Q-260720'), (2, 'q-plpmneen', 'Q-260722')) t(ord, dup_id, num)
           ORDER BY ord LOOP
    v_new := public.next_sequential_quote_number();
    UPDATE public.quotes
       SET number = v_new,
           data = jsonb_set(data, '{number}', to_jsonb(v_new)),
           previous_numbers = ARRAY[r.num]
     WHERE id = r.dup_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN RAISE EXCEPTION 'DATA-FIX-3: renumber of % touched % rows', r.dup_id, v_n; END IF;
    INSERT INTO public.quote_audit_log (quote_id, actor_id, actor_name, event_type, changes)
    VALUES (r.dup_id, v_jay, 'Jay Shah (DATA-FIX-3, migration 0146)', 'renumbered',
            jsonb_build_object('number', jsonb_build_object('from', r.num, 'to', v_new), 'reason', v_reason));
  END LOOP;
END $fix$;

ALTER TABLE public.quotes ADD CONSTRAINT quotes_number_key UNIQUE (number);

-- ── Existence checks ──────────────────────────────────────────────────────────
DO $chk$
DECLARE v_n int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotes_number_key' AND contype = 'u') THEN
    RAISE EXCEPTION 'DATA-FIX-3 check: quotes_number_key missing';
  END IF;
  SELECT count(*) INTO v_n FROM (SELECT number FROM public.quotes GROUP BY number HAVING count(*) > 1) d;
  IF v_n <> 0 THEN RAISE EXCEPTION 'DATA-FIX-3 check: % numbers still shared', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.quotes WHERE previous_numbers IS NOT NULL;
  IF v_n <> 2 THEN RAISE EXCEPTION 'DATA-FIX-3 check: expected 2 quotes with a previous number, found %', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.quotes WHERE number <> data->>'number';
  IF v_n <> 0 THEN RAISE EXCEPTION 'DATA-FIX-3 check: % quotes whose column and blob numbers differ', v_n; END IF;
  SELECT count(*) INTO v_n FROM public.quote_audit_log
   WHERE event_type = 'renumbered' AND changes->>'reason' = 'empty duplicate created by the pre-DATA-FIX-1 save bug';
  IF v_n <> 2 THEN RAISE EXCEPTION 'DATA-FIX-3 check: expected 2 audit rows, found %', v_n; END IF;
END $chk$;

COMMIT;

-- ── Reverse (NOT run) ─────────────────────────────────────────────────────────
--   ALTER TABLE quotes DROP CONSTRAINT quotes_number_key;
--   UPDATE quotes SET number = previous_numbers[1], data = jsonb_set(data,'{number}',to_jsonb(previous_numbers[1])),
--     previous_numbers = NULL WHERE id IN ('q-0gahmivm','q-plpmneen');   -- re-creates the duplicates
--   (keep the audit rows; add 'renumbered back' rows instead of deleting them)
