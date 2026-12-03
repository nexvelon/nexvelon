-- 0140_devreg1c_catalog_details.sql
-- DEVREG-1C — complete Riser Studio's type catalog on the existing 62
-- device_types rows: what each type homes to, camera field of view, accessories,
-- and door-group composition, extracted from Riser Studio by Jay. Not invented,
-- renamed or re-ordered. The same values live in lib/devices/riser-catalog-details.ts;
-- a test asserts the two agree for every type.
--
-- SCHEMA (additive, §1):
--   • homes_to_order text[]: what the type homes to, as an ORDERED preference list
--     (first available wins). '{}' = a head-end / panel that homes to nothing.
--     The existing `homes_to text` column (0136) held one value and was never
--     filled; it's left in place, empty, and superseded by homes_to_order. Changing
--     its type would not be additive.
--   • door_members jsonb: door groups only, [[member type, dx m, dz m, rotation °],…]
--     from the door's origin. doorleaf = [] (no members). NULL for other types.
--   • default_fov (jsonb, 0136): [horizontal degrees, range m], cameras only.
--   • accessories (jsonb, 0136): [[name, qty],…], names verbatim (DEVREG-3's key).
--     [] = genuinely none (rex, siren, xfmr, doorleaf). NULL = not given (typA-typD),
--     which is NOT the same as none (§2.8).
--   No CHECK on any of these (§1). No pricing anywhere (DEVREG-3).
--
-- DATA: one UPDATE that only FILLS empty fields (each SET keeps an existing value),
-- so it can never overwrite anything and re-running it changes nothing. When this
-- was written all 62 rows had these fields empty and the register had 0 devices.

BEGIN;

ALTER TABLE public.device_types ADD COLUMN IF NOT EXISTS homes_to_order text[];
ALTER TABLE public.device_types ADD COLUMN IF NOT EXISTS door_members jsonb;

UPDATE public.device_types t SET
  homes_to_order = coalesce(t.homes_to_order, v.homes_to_order),
  default_fov    = coalesce(t.default_fov, v.default_fov),
  accessories    = coalesce(t.accessories, v.accessories),
  door_members   = coalesce(t.door_members, v.door_members)
FROM (VALUES
  ('dome', ARRAY['sw', 'rack']::text[], '[95,9]'::jsonb, '[["Camera mount / backbox",1],["RJ45 connector",2],["Patch cord 1 m",1]]'::jsonb, NULL::jsonb),
  ('bullet', ARRAY['sw', 'rack']::text[], '[70,16]'::jsonb, '[["Wall mount + junction box",1],["RJ45 connector",2],["Patch cord 1 m",1]]'::jsonb, NULL::jsonb),
  ('turret', ARRAY['sw', 'rack']::text[], '[85,12]'::jsonb, '[["Junction box",1],["RJ45 connector",2],["Patch cord 1 m",1]]'::jsonb, NULL::jsonb),
  ('ptz', ARRAY['sw', 'rack']::text[], '[60,30]'::jsonb, '[["PTZ wall/pole mount",1],["PoE++ injector",1],["RJ45 connector",2]]'::jsonb, NULL::jsonb),
  ('fish', ARRAY['sw', 'rack']::text[], '[360,7]'::jsonb, '[["Ceiling mount",1],["RJ45 connector",2]]'::jsonb, NULL::jsonb),
  ('multi', ARRAY['sw', 'rack']::text[], '[180,18]'::jsonb, '[["Pendant / corner mount",1],["RJ45 connector",2]]'::jsonb, NULL::jsonb),
  ('lpr', ARRAY['sw', 'rack']::text[], '[30,20]'::jsonb, '[["Pole mount",1],["IR illuminator",1],["RJ45 connector",2]]'::jsonb, NULL::jsonb),
  ('nvr', ARRAY[]::text[], NULL::jsonb, '[["Surveillance HDD",4],["Rack ears",1]]'::jsonb, NULL::jsonb),
  ('mon', ARRAY['sw', 'rack']::text[], NULL::jsonb, '[["Wall mount",1],["HDMI cable",1]]'::jsonb, NULL::jsonb),
  ('reader', ARRAY['dgp']::text[], NULL::jsonb, '[["Single-gang backbox",1]]'::jsonb, NULL::jsonb),
  ('kpreader', ARRAY['dgp']::text[], NULL::jsonb, '[["Single-gang backbox",1]]'::jsonb, NULL::jsonb),
  ('mobreader', ARRAY['dgp']::text[], NULL::jsonb, '[["Single-gang backbox",1]]'::jsonb, NULL::jsonb),
  ('strike', ARRAY['dgp']::text[], NULL::jsonb, '[["Strike faceplate",1],["Door loop / transfer hinge",1]]'::jsonb, NULL::jsonb),
  ('mag', ARRAY['dgp']::text[], NULL::jsonb, '[["Z/L bracket",1],["Door loop",1]]'::jsonb, NULL::jsonb),
  ('dc', ARRAY['dgp']::text[], NULL::jsonb, '[["Recessed contact",1]]'::jsonb, NULL::jsonb),
  ('rex', ARRAY['dgp']::text[], NULL::jsonb, '[]'::jsonb, NULL::jsonb),
  ('pte', ARRAY['dgp']::text[], NULL::jsonb, '[["Single-gang backbox",1]]'::jsonb, NULL::jsonb),
  ('ado', ARRAY['dgp']::text[], NULL::jsonb, '[["ADO relay interface",1]]'::jsonb, NULL::jsonb),
  ('pb', ARRAY['dgp']::text[], NULL::jsonb, '[["Bollard / wall mount",1]]'::jsonb, NULL::jsonb),
  ('elevrdr', ARRAY['dgp']::text[], NULL::jsonb, '[["Traveling cable pair allocation",1]]'::jsonb, NULL::jsonb),
  ('elevio', ARRAY['dgp']::text[], NULL::jsonb, '[["Relay output board",1],["Enclosure",1]]'::jsonb, NULL::jsonb),
  ('rim', ARRAY['dgp']::text[], NULL::jsonb, '[["Enclosure",1]]'::jsonb, NULL::jsonb),
  ('psu', ARRAY['epanel']::text[], NULL::jsonb, '[["Battery 12V 7Ah",2],["Fire alarm relay input",1]]'::jsonb, NULL::jsonb),
  ('gate', ARRAY['dgp']::text[], NULL::jsonb, '[["Loop detector",2]]'::jsonb, NULL::jsonb),
  ('turnstile', ARRAY['dgp']::text[], NULL::jsonb, '[["Anchor kit",1]]'::jsonb, NULL::jsonb),
  ('dgp', ARRAY['sw', 'rack']::text[], NULL::jsonb, '[["Controller enclosure",1],["Battery 12V 7Ah",2],["Tamper switch",1]]'::jsonb, NULL::jsonb),
  ('typA', NULL::text[], NULL::jsonb, NULL::jsonb, '[["reader",0.75,0,-90],["strike",-0.45,0,0],["dc",0,0,0],["rex",0,0.25,90]]'::jsonb),
  ('typB', NULL::text[], NULL::jsonb, NULL::jsonb, '[["reader",0.75,0,-90],["mag",0,0,0],["dc",-0.3,0,0],["rex",0,0.25,90],["pte",-0.75,0.2,90]]'::jsonb),
  ('typC', NULL::text[], NULL::jsonb, NULL::jsonb, '[["reader",0.8,0,-90],["strike",-0.45,0,0],["dc",0,0,0],["rex",0,0.25,90],["ado",0,0.15,0],["pb",1.2,-0.4,0],["pb",-1.2,0.6,0]]'::jsonb),
  ('doorleaf', NULL::text[], NULL::jsonb, '[]'::jsonb, '[]'::jsonb),
  ('entry', ARRAY['icm']::text[], NULL::jsonb, '[["Flush backbox",1],["Rain hood",1]]'::jsonb, NULL::jsonb),
  ('suite', ARRAY['icm']::text[], NULL::jsonb, '[["Backbox",1]]'::jsonb, NULL::jsonb),
  ('ipds', ARRAY['sw', 'rack']::text[], NULL::jsonb, '[["Flush backbox",1],["RJ45 connector",2]]'::jsonb, NULL::jsonb),
  ('guard', ARRAY['sw', 'rack']::text[], NULL::jsonb, '[["Desk stand",1]]'::jsonb, NULL::jsonb),
  ('icm', ARRAY['sw', 'rack']::text[], NULL::jsonb, '[["Enclosure",1],["Power supply 24V",1]]'::jsonb, NULL::jsonb),
  ('kp', ARRAY['ipanel']::text[], NULL::jsonb, '[["Backbox",1]]'::jsonb, NULL::jsonb),
  ('pir', ARRAY['ipanel']::text[], NULL::jsonb, '[["EOL resistor",1],["Swivel bracket",1]]'::jsonb, NULL::jsonb),
  ('gb', ARRAY['ipanel']::text[], NULL::jsonb, '[["EOL resistor",1]]'::jsonb, NULL::jsonb),
  ('idc', ARRAY['ipanel']::text[], NULL::jsonb, '[["EOL resistor",1]]'::jsonb, NULL::jsonb),
  ('duress', ARRAY['ipanel']::text[], NULL::jsonb, '[["EOL resistor",1]]'::jsonb, NULL::jsonb),
  ('siren', ARRAY['ipanel']::text[], NULL::jsonb, '[]'::jsonb, NULL::jsonb),
  ('zexp', ARRAY['ipanel']::text[], NULL::jsonb, '[["Enclosure",1],["EOL resistor",8]]'::jsonb, NULL::jsonb),
  ('ipanel', ARRAY[]::text[], NULL::jsonb, '[["Battery 12V 7Ah",1],["Transformer 16.5VAC",1],["IP / LTE communicator",1]]'::jsonb, NULL::jsonb),
  ('typD', NULL::text[], NULL::jsonb, NULL::jsonb, '[["idc",0,0,0],["pir",0,0.8,90]]'::jsonb),
  ('facp', ARRAY[]::text[], NULL::jsonb, '[["Batteries 12V 18Ah",2],["Dedicated circuit breaker lock",1]]'::jsonb, NULL::jsonb),
  ('stu', ARRAY['facp']::text[], NULL::jsonb, '[["Enclosure",1],["Battery 12V 4Ah",1],["Cellular antenna",1]]'::jsonb, NULL::jsonb),
  ('smoke', ARRAY['facp']::text[], NULL::jsonb, '[["Detector base",1]]'::jsonb, NULL::jsonb),
  ('heat', ARRAY['facp']::text[], NULL::jsonb, '[["Detector base",1]]'::jsonb, NULL::jsonb),
  ('pull', ARRAY['facp']::text[], NULL::jsonb, '[["Backbox",1]]'::jsonb, NULL::jsonb),
  ('hs', ARRAY['facp']::text[], NULL::jsonb, '[["Backbox",1]]'::jsonb, NULL::jsonb),
  ('mm', ARRAY['facp']::text[], NULL::jsonb, '[["Module plate",1]]'::jsonb, NULL::jsonb),
  ('ann', ARRAY['facp']::text[], NULL::jsonb, '[["Backbox",1]]'::jsonb, NULL::jsonb),
  ('rack', ARRAY[]::text[], NULL::jsonb, '[["Patch panel 48-port",1],["Cable manager",2],["Shelf",1],["Grounding kit",1]]'::jsonb, NULL::jsonb),
  ('wrack', ARRAY['rack']::text[], NULL::jsonb, '[["Patch panel 24-port",1],["Fibre patch panel",1]]'::jsonb, NULL::jsonb),
  ('sw', ARRAY['rack']::text[], NULL::jsonb, '[["SFP module",2],["Rack ears",1]]'::jsonb, NULL::jsonb),
  ('ws', ARRAY['sw', 'rack']::text[], NULL::jsonb, '[["Patch cord 2 m",1]]'::jsonb, NULL::jsonb),
  ('ups', ARRAY['epanel']::text[], NULL::jsonb, '[["Battery module",1]]'::jsonb, NULL::jsonb),
  ('mc', ARRAY['rack']::text[], NULL::jsonb, '[["SFP module",1]]'::jsonb, NULL::jsonb),
  ('epanel', ARRAY[]::text[], NULL::jsonb, '[["Breaker 15A",4],["Panel directory label",1]]'::jsonb, NULL::jsonb),
  ('rcpt', ARRAY['epanel']::text[], NULL::jsonb, '[["Device box",1],["Cover plate",1]]'::jsonb, NULL::jsonb),
  ('jb', ARRAY[]::text[], NULL::jsonb, '[["Cover",1]]'::jsonb, NULL::jsonb),
  ('xfmr', ARRAY['epanel']::text[], NULL::jsonb, '[]'::jsonb, NULL::jsonb)
) AS v(id, homes_to_order, default_fov, accessories, door_members)
WHERE t.id = v.id;

COMMIT;

-- ── Checks (run after applying) ───────────────────────────────────────────────
--   -- columns present (expect 2)
--   SELECT column_name FROM information_schema.columns WHERE table_schema='public'
--     AND table_name='device_types' AND column_name IN ('homes_to_order','door_members');
--   -- coverage (expect 57 / 7 / 58 / 5 / 6 / 4)
--   SELECT count(*) FILTER (WHERE homes_to_order IS NOT NULL)               AS homes_to_given,
--          count(*) FILTER (WHERE default_fov IS NOT NULL)                  AS cameras_with_fov,
--          count(*) FILTER (WHERE accessories IS NOT NULL)                  AS accessories_given,
--          count(*) FILTER (WHERE door_members IS NOT NULL)                 AS door_groups,
--          count(*) FILTER (WHERE homes_to_order = '{}')                  AS head_ends,
--          count(*) FILTER (WHERE accessories = '[]'::jsonb)                AS no_accessories
--     FROM public.device_types;

-- ── Reverse migration ─────────────────────────────────────────────────────────
-- BEGIN;
-- UPDATE public.device_types SET default_fov = NULL, accessories = NULL;
-- ALTER TABLE public.device_types DROP COLUMN IF EXISTS door_members;
-- ALTER TABLE public.device_types DROP COLUMN IF EXISTS homes_to_order;
-- COMMIT;
