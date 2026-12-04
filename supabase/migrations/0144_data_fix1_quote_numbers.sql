-- 0144_data_fix1_quote_numbers.sql
-- DATA-FIX-1 — close the quote-number collision hole. Findings and the side-by-side on the
-- duplicate quotes: docs/DATA_FIX_1_QUOTE_NUMBERS.md. NOTHING IS RENUMBERED, DELETED OR BACKFILLED.
--
-- WHY. next_sequential_quote_number() returned MAX(existing)+1:
--   • it was SECURITY INVOKER, so since SCOPE-1/2 the MAX only saw the caller's own quotes;
--   • nothing reserved the number, so two mints before either quote saved got the same one.
-- Now: an atomic counter (the invoice_counters pattern), SECURITY DEFINER, seeded from the
-- highest Q-<digits> in use across ALL quotes. Each call returns a number no other call gets.
--
-- WHAT THIS ADDS / CHANGES (no table with rows is modified):
--   • quote_number_counter (NEW, one row) and next_sequential_quote_number() rewritten on it;
--   • nx_quote_number_taken(number, exclude_id): is a number used by another quote, across the
--     whole business (row security would hide other people's quotes from a plain query);
--   • UNIQUE on purchase_orders.po_number (0 rows; it had a plain index only).
-- NOT ADDED: UNIQUE on quotes.number — two pairs share a number today (Q-260720, Q-260722).
-- It goes on in a follow-up after Jay resolves them; adding it now would fail.

BEGIN;

CREATE TABLE IF NOT EXISTS public.quote_number_counter (
  id        smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  last_num  integer  NOT NULL
);
-- §3 — no client access at all: only the SECURITY DEFINER function below touches it.
REVOKE ALL ON public.quote_number_counter FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.quote_number_counter TO service_role;
ALTER TABLE public.quote_number_counter ENABLE ROW LEVEL SECURITY;

-- Seed from the highest sequential number in use (Q-<digits> only; legacy timestamp numbers
-- with a second dash are excluded, as before). 9999 → first mint Q-10000 on an empty table.
INSERT INTO public.quote_number_counter (id, last_num)
SELECT 1, COALESCE(MAX(CAST(SUBSTRING(number FROM '^Q-(\d+)$') AS integer)), 9999)
FROM public.quotes WHERE number ~ '^Q-\d+$'
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.next_sequential_quote_number()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  -- One atomic statement: the row lock serialises concurrent callers, so no two get
  -- the same value. GREATEST also skips past any number added by another path since.
  UPDATE public.quote_number_counter c
     SET last_num = GREATEST(c.last_num,
           COALESCE((SELECT MAX(CAST(SUBSTRING(number FROM '^Q-(\d+)$') AS integer))
                       FROM public.quotes WHERE number ~ '^Q-\d+$'), 9999)) + 1
   WHERE c.id = 1
  RETURNING last_num INTO v;
  RETURN 'Q-' || v::text;
END $$;

CREATE OR REPLACE FUNCTION public.nx_quote_number_taken(p_number text, p_exclude_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.quotes q
    WHERE q.number = p_number AND q.id IS DISTINCT FROM p_exclude_id
  )
$$;

REVOKE ALL ON FUNCTION public.next_sequential_quote_number(), public.nx_quote_number_taken(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.next_sequential_quote_number(), public.nx_quote_number_taken(text, text)
  TO authenticated, service_role;

ALTER TABLE public.purchase_orders
  ADD CONSTRAINT purchase_orders_po_number_key UNIQUE (po_number);

-- ── Existence checks ──────────────────────────────────────────────────────────
DO $chk$
DECLARE v_n int; v_def boolean;
BEGIN
  IF to_regclass('public.quote_number_counter') IS NULL THEN RAISE EXCEPTION 'DATA-FIX-1: counter missing'; END IF;
  SELECT count(*) INTO v_n FROM public.quote_number_counter;
  IF v_n <> 1 THEN RAISE EXCEPTION 'DATA-FIX-1: counter should have 1 row, has %', v_n; END IF;
  SELECT p.prosecdef INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'next_sequential_quote_number';
  IF NOT v_def THEN RAISE EXCEPTION 'DATA-FIX-1: generator is not SECURITY DEFINER'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_po_number_key') THEN
    RAISE EXCEPTION 'DATA-FIX-1: PO number constraint missing';
  END IF;
END $chk$;

COMMIT;

-- ── Reverse (NOT run) ─────────────────────────────────────────────────────────
--   ALTER TABLE purchase_orders DROP CONSTRAINT purchase_orders_po_number_key;
--   DROP FUNCTION nx_quote_number_taken(text, text);
--   restore 0089's next_sequential_quote_number(); DROP TABLE quote_number_counter.
