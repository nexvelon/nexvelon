// SCOPE-5 — the records level, and the separate service-contract switch, in plain words.
// Pure and client-safe: the Users & Permissions controls, the server actions that set
// them, and the scope banner all read the meaning from here.
//
// The level is stored as two cells of the `records` resource (role baseline and/or a
// per-user override, deny > grant > role default), read by ONE resolver in the
// database, nx_record_level() (migration 0149):
//   company  ← records:viewCompany   (wins over viewAll)
//   sites    ← records:viewAll       (SCOPE-2)
//   own      ← neither               (the default for every non-Admin)
// The contract switch is a third, independent cell: records:viewAllContracts.
// Admin is always "everything", by role — no cell is needed or shown.

import type { Action } from "@/lib/permissions";

export type RecordLevel = "own" | "sites" | "company";

/** The cells behind the level. Exported so the server and the tests use the same names. */
export const LEVEL_CELL = { sites: "viewAll", company: "viewCompany" } as const satisfies Record<string, Action>;
export const CONTRACTS_CELL = "viewAllContracts" as const satisfies Action;
export type LevelCell = (typeof LEVEL_CELL)[keyof typeof LEVEL_CELL];

/** Read the level from a "can records:<action>?" check (resolved permissions). */
export function levelFrom(can: (action: Action) => boolean): RecordLevel {
  if (can(LEVEL_CELL.company)) return "company";
  if (can(LEVEL_CELL.sites)) return "sites";
  return "own";
}

export const LEVELS: { value: RecordLevel; label: string; reveals: string }[] = [
  {
    value: "own",
    label: "Own only",
    reveals:
      "Only records they own or created: their quotes, projects they manage, things they entered — and only on sites assigned to them. Someone with no sites sees nothing.",
  },
  {
    value: "sites",
    label: "All on their sites",
    reveals:
      "Every record on the sites assigned to them, whoever owns it. Nothing on any other site. Someone with no sites assigned still sees nothing.",
  },
  {
    value: "company",
    label: "Company-wide",
    reveals:
      "Every client, site, quote, project, invoice, payment and purchase order in the company, with no sites needed. For back-office work: books, purchasing, dispatch.",
  },
];

export const CONTRACTS_SWITCH = {
  label: "See all service contracts",
  reveals:
    "Every service contract, whoever sold it, with its lines, invoices and history. Without this, a contract is seen only by Admins, the person who sold it, and people it is shared with.",
  separate:
    "Separate from the level on purpose: Company-wide does NOT include service contracts. Turn this on as well if this role or person bills recurring revenue.",
} as const;

export const ADMIN_NOTE = "Admins always see every record, including every service contract. Nothing to set.";

export function levelLabel(level: RecordLevel): string {
  return LEVELS.find((l) => l.value === level)!.label;
}

// ── Role baselines ─────────────────────────────────────────────────────────────
// Canonical cells per level (company also holds viewAll, so removing "company" later
// can never silently drop someone to "own").
export function roleCellsFor(level: RecordLevel): Record<LevelCell, boolean> {
  return { viewAll: level !== "own", viewCompany: level === "company" };
}

/** The cell edits needed to move a role from what it holds now to `target`. */
export function roleLevelChanges(held: (action: LevelCell) => boolean, target: RecordLevel) {
  const want = roleCellsFor(target);
  return (Object.keys(want) as LevelCell[])
    .filter((a) => held(a) !== want[a])
    .map((action) => ({ action, granted: want[action] }));
}

// ── One person (overrides on top of their role) ────────────────────────────────
export type UserLevelChoice = RecordLevel | "default";
export type OverrideTarget = "default" | "granted" | "denied";

/** The override each level cell should carry for a person's chosen level. */
export function userOverridesFor(choice: UserLevelChoice): Record<LevelCell, OverrideTarget> {
  switch (choice) {
    case "default":
      return { viewAll: "default", viewCompany: "default" };
    case "own":
      return { viewAll: "denied", viewCompany: "denied" };
    case "sites":
      return { viewAll: "granted", viewCompany: "denied" };
    case "company":
      return { viewAll: "granted", viewCompany: "granted" };
  }
}

/** Which choice a person's current overrides amount to ("default" if none apply). */
export function userChoiceFrom(overrides: Partial<Record<LevelCell, "granted" | "denied">>): UserLevelChoice {
  if (!overrides.viewAll && !overrides.viewCompany) return "default";
  for (const c of ["own", "sites", "company"] as const) {
    const t = userOverridesFor(c);
    if ((overrides.viewAll ?? "default") === t.viewAll && (overrides.viewCompany ?? "default") === t.viewCompany) return c;
  }
  return "default"; // a hand-made mix from the grid: shown via the effective level line
}

/** The scope banner line for someone at company-wide (null = no extra line). */
export function companyBannerText(seesAllContracts: boolean): string {
  return seesAllContracts
    ? "Company-wide: showing every record in the company, including every service contract."
    : "Company-wide: showing every record in the company. Service contracts are shown only if you sold them or they're shared with you.";
}
