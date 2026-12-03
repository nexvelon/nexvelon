// DEVREG-1C — the rest of Riser Studio's type catalog: what each type homes to,
// camera field of view, accessories and door-group composition, as extracted from
// Riser Studio by Jay (2026-12-03). Keyed by the same 62 ids as riser-catalog.ts.
// DO NOT invent, rename or re-order. Migration 0140 loads these same values onto
// public.device_types; a test asserts the two agree for every type.
//
// homesTo:     ORDERED preference list of type ids (the first available wins),
//              e.g. a camera prefers a switch and falls back to a rack.
//              [] = a head-end / panel that homes to nothing.
//              null = not given (the door groups).
// fov:         [horizontal degrees, range in metres]. Cameras only; null otherwise.
// accessories: [name, quantity] pairs, names VERBATIM (they're DEVREG-3's mapping
//              key to ERP products). [] = genuinely none (rex, siren, xfmr,
//              doorleaf). null = not given (typA-typD), which isn't the same as none
//              (§2.8). No pricing anywhere.
// members:     door groups only. [member type, offset x m, offset z m, rotation
//              delta °] from the door's origin; the group shares one door id.
//              Repeated members are real (typC has a wave-to-open button each side).
//              doorleaf = [] (the leaf itself, no members). null for every other type.

export type DoorGroupMember = readonly [type: string, dxM: number, dzM: number, rotDeg: number];

export interface RiserTypeDetails {
  homesTo: readonly string[] | null;
  fov: readonly [degrees: number, rangeM: number] | null;
  accessories: readonly (readonly [name: string, qty: number])[] | null;
  members: readonly DoorGroupMember[] | null;
}

export const RISER_TYPE_DETAILS: Readonly<Record<string, RiserTypeDetails>> = {
  "dome": { homesTo: ["sw", "rack"], fov: [95, 9], accessories: [["Camera mount / backbox", 1], ["RJ45 connector", 2], ["Patch cord 1 m", 1]], members: null },
  "bullet": { homesTo: ["sw", "rack"], fov: [70, 16], accessories: [["Wall mount + junction box", 1], ["RJ45 connector", 2], ["Patch cord 1 m", 1]], members: null },
  "turret": { homesTo: ["sw", "rack"], fov: [85, 12], accessories: [["Junction box", 1], ["RJ45 connector", 2], ["Patch cord 1 m", 1]], members: null },
  "ptz": { homesTo: ["sw", "rack"], fov: [60, 30], accessories: [["PTZ wall/pole mount", 1], ["PoE++ injector", 1], ["RJ45 connector", 2]], members: null },
  "fish": { homesTo: ["sw", "rack"], fov: [360, 7], accessories: [["Ceiling mount", 1], ["RJ45 connector", 2]], members: null },
  "multi": { homesTo: ["sw", "rack"], fov: [180, 18], accessories: [["Pendant / corner mount", 1], ["RJ45 connector", 2]], members: null },
  "lpr": { homesTo: ["sw", "rack"], fov: [30, 20], accessories: [["Pole mount", 1], ["IR illuminator", 1], ["RJ45 connector", 2]], members: null },
  "nvr": { homesTo: [], fov: null, accessories: [["Surveillance HDD", 4], ["Rack ears", 1]], members: null },
  "mon": { homesTo: ["sw", "rack"], fov: null, accessories: [["Wall mount", 1], ["HDMI cable", 1]], members: null },
  "reader": { homesTo: ["dgp"], fov: null, accessories: [["Single-gang backbox", 1]], members: null },
  "kpreader": { homesTo: ["dgp"], fov: null, accessories: [["Single-gang backbox", 1]], members: null },
  "mobreader": { homesTo: ["dgp"], fov: null, accessories: [["Single-gang backbox", 1]], members: null },
  "strike": { homesTo: ["dgp"], fov: null, accessories: [["Strike faceplate", 1], ["Door loop / transfer hinge", 1]], members: null },
  "mag": { homesTo: ["dgp"], fov: null, accessories: [["Z/L bracket", 1], ["Door loop", 1]], members: null },
  "dc": { homesTo: ["dgp"], fov: null, accessories: [["Recessed contact", 1]], members: null },
  "rex": { homesTo: ["dgp"], fov: null, accessories: [], members: null },
  "pte": { homesTo: ["dgp"], fov: null, accessories: [["Single-gang backbox", 1]], members: null },
  "ado": { homesTo: ["dgp"], fov: null, accessories: [["ADO relay interface", 1]], members: null },
  "pb": { homesTo: ["dgp"], fov: null, accessories: [["Bollard / wall mount", 1]], members: null },
  "elevrdr": { homesTo: ["dgp"], fov: null, accessories: [["Traveling cable pair allocation", 1]], members: null },
  "elevio": { homesTo: ["dgp"], fov: null, accessories: [["Relay output board", 1], ["Enclosure", 1]], members: null },
  "rim": { homesTo: ["dgp"], fov: null, accessories: [["Enclosure", 1]], members: null },
  "psu": { homesTo: ["epanel"], fov: null, accessories: [["Battery 12V 7Ah", 2], ["Fire alarm relay input", 1]], members: null },
  "gate": { homesTo: ["dgp"], fov: null, accessories: [["Loop detector", 2]], members: null },
  "turnstile": { homesTo: ["dgp"], fov: null, accessories: [["Anchor kit", 1]], members: null },
  "dgp": { homesTo: ["sw", "rack"], fov: null, accessories: [["Controller enclosure", 1], ["Battery 12V 7Ah", 2], ["Tamper switch", 1]], members: null },
  "typA": { homesTo: null, fov: null, accessories: null, members: [["reader", 0.75, 0, -90], ["strike", -0.45, 0, 0], ["dc", 0, 0, 0], ["rex", 0, 0.25, 90]] },
  "typB": { homesTo: null, fov: null, accessories: null, members: [["reader", 0.75, 0, -90], ["mag", 0, 0, 0], ["dc", -0.3, 0, 0], ["rex", 0, 0.25, 90], ["pte", -0.75, 0.2, 90]] },
  "typC": { homesTo: null, fov: null, accessories: null, members: [["reader", 0.8, 0, -90], ["strike", -0.45, 0, 0], ["dc", 0, 0, 0], ["rex", 0, 0.25, 90], ["ado", 0, 0.15, 0], ["pb", 1.2, -0.4, 0], ["pb", -1.2, 0.6, 0]] },
  "doorleaf": { homesTo: null, fov: null, accessories: [], members: [] },
  "entry": { homesTo: ["icm"], fov: null, accessories: [["Flush backbox", 1], ["Rain hood", 1]], members: null },
  "suite": { homesTo: ["icm"], fov: null, accessories: [["Backbox", 1]], members: null },
  "ipds": { homesTo: ["sw", "rack"], fov: null, accessories: [["Flush backbox", 1], ["RJ45 connector", 2]], members: null },
  "guard": { homesTo: ["sw", "rack"], fov: null, accessories: [["Desk stand", 1]], members: null },
  "icm": { homesTo: ["sw", "rack"], fov: null, accessories: [["Enclosure", 1], ["Power supply 24V", 1]], members: null },
  "kp": { homesTo: ["ipanel"], fov: null, accessories: [["Backbox", 1]], members: null },
  "pir": { homesTo: ["ipanel"], fov: null, accessories: [["EOL resistor", 1], ["Swivel bracket", 1]], members: null },
  "gb": { homesTo: ["ipanel"], fov: null, accessories: [["EOL resistor", 1]], members: null },
  "idc": { homesTo: ["ipanel"], fov: null, accessories: [["EOL resistor", 1]], members: null },
  "duress": { homesTo: ["ipanel"], fov: null, accessories: [["EOL resistor", 1]], members: null },
  "siren": { homesTo: ["ipanel"], fov: null, accessories: [], members: null },
  "zexp": { homesTo: ["ipanel"], fov: null, accessories: [["Enclosure", 1], ["EOL resistor", 8]], members: null },
  "ipanel": { homesTo: [], fov: null, accessories: [["Battery 12V 7Ah", 1], ["Transformer 16.5VAC", 1], ["IP / LTE communicator", 1]], members: null },
  "typD": { homesTo: null, fov: null, accessories: null, members: [["idc", 0, 0, 0], ["pir", 0, 0.8, 90]] },
  "facp": { homesTo: [], fov: null, accessories: [["Batteries 12V 18Ah", 2], ["Dedicated circuit breaker lock", 1]], members: null },
  "stu": { homesTo: ["facp"], fov: null, accessories: [["Enclosure", 1], ["Battery 12V 4Ah", 1], ["Cellular antenna", 1]], members: null },
  "smoke": { homesTo: ["facp"], fov: null, accessories: [["Detector base", 1]], members: null },
  "heat": { homesTo: ["facp"], fov: null, accessories: [["Detector base", 1]], members: null },
  "pull": { homesTo: ["facp"], fov: null, accessories: [["Backbox", 1]], members: null },
  "hs": { homesTo: ["facp"], fov: null, accessories: [["Backbox", 1]], members: null },
  "mm": { homesTo: ["facp"], fov: null, accessories: [["Module plate", 1]], members: null },
  "ann": { homesTo: ["facp"], fov: null, accessories: [["Backbox", 1]], members: null },
  "rack": { homesTo: [], fov: null, accessories: [["Patch panel 48-port", 1], ["Cable manager", 2], ["Shelf", 1], ["Grounding kit", 1]], members: null },
  "wrack": { homesTo: ["rack"], fov: null, accessories: [["Patch panel 24-port", 1], ["Fibre patch panel", 1]], members: null },
  "sw": { homesTo: ["rack"], fov: null, accessories: [["SFP module", 2], ["Rack ears", 1]], members: null },
  "ws": { homesTo: ["sw", "rack"], fov: null, accessories: [["Patch cord 2 m", 1]], members: null },
  "ups": { homesTo: ["epanel"], fov: null, accessories: [["Battery module", 1]], members: null },
  "mc": { homesTo: ["rack"], fov: null, accessories: [["SFP module", 1]], members: null },
  "epanel": { homesTo: [], fov: null, accessories: [["Breaker 15A", 4], ["Panel directory label", 1]], members: null },
  "rcpt": { homesTo: ["epanel"], fov: null, accessories: [["Device box", 1], ["Cover plate", 1]], members: null },
  "jb": { homesTo: [], fov: null, accessories: [["Cover", 1]], members: null },
  "xfmr": { homesTo: ["epanel"], fov: null, accessories: [], members: null },
};
