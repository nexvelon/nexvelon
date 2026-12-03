// DEVREG-1C — the rest of the Riser Studio catalog (homes-to preference, camera
// field of view, accessories, door-group composition): loaded exactly as given,
// the migration and the code agree for every type, and every value round-trips
// unchanged through the register.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { RISER_TYPE_CATALOG, RISER_TYPE_IDS } from "@/lib/devices/riser-catalog";
import { RISER_TYPE_DETAILS } from "@/lib/devices/riser-catalog-details";
import { fieldsFromRiser, toRiserDevice, type RiserDevice } from "@/lib/devices/model";

const sql = readFileSync(join(process.cwd(), "supabase/migrations/0140_devreg1c_catalog_details.sql"), "utf8");
const live = sql
  .split("\n")
  .filter((l) => !/^\s*--/.test(l))
  .join("\n");

type Seeded = { homesTo: string[] | null; fov: unknown; accessories: unknown; members: unknown };

/** The migration's VALUES rows, keyed by id, in file order. */
function seeded(): [string, Seeded][] {
  const re = /^\s*\('([^']+)', (NULL::text\[\]|ARRAY\[([^\]]*)\]::text\[\]), (NULL::jsonb|'([^']*)'::jsonb), (NULL::jsonb|'([^']*)'::jsonb), (NULL::jsonb|'([^']*)'::jsonb)\),?$/gm;
  const json = (raw: string | undefined, isNull: boolean) => (isNull ? null : JSON.parse((raw ?? "").replace(/''/g, "'")));
  return [...live.matchAll(re)].map((m) => [
    m[1],
    {
      homesTo: m[2].startsWith("NULL") ? null : m[3] ? [...m[3].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [],
      fov: json(m[5], m[4].startsWith("NULL")),
      accessories: json(m[7], m[6].startsWith("NULL")),
      members: json(m[9], m[8].startsWith("NULL")),
    },
  ]);
}

const ORDER = RISER_TYPE_CATALOG.map((t) => t.id);
const D = RISER_TYPE_DETAILS;

describe("coverage", () => {
  it("has details for exactly the 62 catalog ids, in catalog order", () => {
    expect(Object.keys(D)).toEqual(ORDER);
  });

  it("the migration loads the same 62 ids, in the same order", () => {
    expect(seeded().map(([id]) => id)).toEqual(ORDER);
  });

  it("the migration and riser-catalog-details.ts agree on every field of every type", () => {
    for (const [id, s] of seeded()) {
      const d = D[id];
      expect({ id, ...s }).toEqual({
        id,
        homesTo: d.homesTo === null ? null : [...d.homesTo],
        fov: d.fov === null ? null : [...d.fov],
        accessories: d.accessories === null ? null : d.accessories.map((a) => [...a]),
        members: d.members === null ? null : d.members.map((m) => [...m]),
      });
    }
  });
});

describe("homes to (an ordered preference)", () => {
  it("keeps the order: a camera prefers a switch, then a rack", () => {
    for (const cam of ["dome", "bullet", "turret", "ptz", "fish", "multi", "lpr"]) expect(D[cam].homesTo).toEqual(["sw", "rack"]);
  });

  it("every preference names a real catalog type", () => {
    for (const [id, d] of Object.entries(D)) for (const h of d.homesTo ?? []) expect(RISER_TYPE_IDS.has(h), `${id} → ${h}`).toBe(true);
  });

  it("head-ends home to nothing ([]), which is not the same as not given (null)", () => {
    expect(ORDER.filter((id) => D[id].homesTo?.length === 0)).toEqual(["nvr", "ipanel", "facp", "rack", "epanel", "jb"]);
    expect(ORDER.filter((id) => D[id].homesTo === null)).toEqual(["typA", "typB", "typC", "doorleaf", "typD"]);
  });

  it("spot values from the extract", () => {
    expect(D.psu.homesTo).toEqual(["epanel"]);
    expect(D.entry.homesTo).toEqual(["icm"]);
    expect(D.stu.homesTo).toEqual(["facp"]);
    expect(D.wrack.homesTo).toEqual(["rack"]);
  });
});

describe("field of view", () => {
  it("only the seven cameras have one, as [degrees, metres]", () => {
    const withFov = ORDER.filter((id) => D[id].fov);
    expect(withFov).toEqual(["dome", "bullet", "turret", "ptz", "fish", "multi", "lpr"]);
    expect(D.dome.fov).toEqual([95, 9]);
    expect(D.fish.fov).toEqual([360, 7]);
    expect(D.lpr.fov).toEqual([30, 20]);
    expect(D.nvr.fov).toBeNull();
    expect(D.mon.fov).toBeNull();
  });
});

describe("accessories", () => {
  it("rex, siren, xfmr and doorleaf genuinely have none ([]), recorded as none, not missing", () => {
    expect(ORDER.filter((id) => D[id].accessories?.length === 0)).toEqual(["rex", "doorleaf", "siren", "xfmr"]);
  });

  it("the door typicals' accessories weren't given, so they're null (not 'none')", () => {
    expect(ORDER.filter((id) => D[id].accessories === null)).toEqual(["typA", "typB", "typC", "typD"]);
  });

  it("names are stored verbatim with their quantities", () => {
    expect(D.dome.accessories).toEqual([["Camera mount / backbox", 1], ["RJ45 connector", 2], ["Patch cord 1 m", 1]]);
    expect(D.zexp.accessories).toEqual([["Enclosure", 1], ["EOL resistor", 8]]);
    expect(D.strike.accessories).toEqual([["Strike faceplate", 1], ["Door loop / transfer hinge", 1]]);
    expect(D.ptz.accessories).toEqual([["PTZ wall/pole mount", 1], ["PoE++ injector", 1], ["RJ45 connector", 2]]);
    expect(D.rack.accessories).toEqual([["Patch panel 48-port", 1], ["Cable manager", 2], ["Shelf", 1], ["Grounding kit", 1]]);
  });

  it("every quantity is a positive whole number and no name is blank", () => {
    for (const d of Object.values(D)) for (const [n, q] of d.accessories ?? []) {
      expect(n.trim()).not.toBe("");
      expect(Number.isInteger(q) && q > 0).toBe(true);
    }
  });

  it("no pricing anywhere", () => {
    expect(live).not.toMatch(/price|cost/i);
  });
});

describe("door-group composition", () => {
  it("only door groups have members; doorleaf is the leaf itself with none", () => {
    expect(ORDER.filter((id) => D[id].members !== null)).toEqual(["typA", "typB", "typC", "doorleaf", "typD"]);
    expect(D.doorleaf.members).toEqual([]);
  });

  it("matches the extract exactly, including typC's two wave-to-open buttons", () => {
    expect(D.typA.members).toEqual([["reader", 0.75, 0, -90], ["strike", -0.45, 0, 0], ["dc", 0, 0, 0], ["rex", 0, 0.25, 90]]);
    expect(D.typB.members).toEqual([["reader", 0.75, 0, -90], ["mag", 0, 0, 0], ["dc", -0.3, 0, 0], ["rex", 0, 0.25, 90], ["pte", -0.75, 0.2, 90]]);
    expect(D.typC.members).toEqual([
      ["reader", 0.8, 0, -90], ["strike", -0.45, 0, 0], ["dc", 0, 0, 0], ["rex", 0, 0.25, 90],
      ["ado", 0, 0.15, 0], ["pb", 1.2, -0.4, 0], ["pb", -1.2, 0.6, 0],
    ]);
    expect(D.typC.members!.filter((m) => m[0] === "pb")).toHaveLength(2);
    expect(D.typD.members).toEqual([["idc", 0, 0, 0], ["pir", 0, 0.8, 90]]);
  });

  it("every member is a real, single-device catalog type (not another door group)", () => {
    for (const [id, d] of Object.entries(D)) for (const [t] of d.members ?? []) {
      expect(RISER_TYPE_IDS.has(t), `${id} member ${t}`).toBe(true);
      expect(RISER_TYPE_CATALOG.find((c) => c.id === t)!.kind).toBe("device");
    }
  });
});

describe("round-trip through the register", () => {
  it("every type's homes-to and field of view survive a Riser device record unchanged", () => {
    for (const t of RISER_TYPE_CATALOG) {
      const d = D[t.id];
      const rec: RiserDevice = { id: `dev_${t.id}`, t: t.id, lab: `${t.labelPrefix}-01`, x: 3.5, z: 1.25, mh: t.mountHeightM };
      if (d.homesTo?.length) rec.to = d.homesTo[0];
      if (d.fov) rec.fov = [d.fov[0], d.fov[1]];
      const back = toRiserDevice({ ...fieldsFromRiser(rec), design: rec as Record<string, unknown>, external_id: rec.id });
      expect(back).toEqual(rec);
      expect(back.t).toBe(t.id);
      if (d.fov) expect(back.fov).toEqual([...d.fov]);
    }
  });

  it("every door group's members, placed at their offsets with one shared door id, round-trip unchanged", () => {
    for (const [groupId, d] of Object.entries(D)) {
      if (!d.members?.length) continue;
      const doorId = `door_${groupId}`;
      const origin = { x: 10, z: 4 };
      d.members.forEach(([type, dx, dz, rot], i) => {
        const rec: RiserDevice = {
          id: `${doorId}_${i}`,
          t: type,
          b: "bA",
          f: "fL1",
          x: origin.x + dx,
          z: origin.z + dz,
          rot,
          lab: `${groupId}-${i + 1}`,
          door: doorId,
        };
        const stored = { ...fieldsFromRiser(rec), design: rec as Record<string, unknown>, external_id: rec.id };
        expect(stored.door_group).toBe(doorId);
        expect(toRiserDevice(stored)).toEqual(rec);
      });
    }
  });

  it("the composition JSON itself survives the database's JSON encoding unchanged", () => {
    for (const [, s] of seeded()) {
      if (s.members === null) continue;
      expect(JSON.parse(JSON.stringify(s.members))).toEqual(s.members);
    }
  });
});
