// SCOPE-1B — the logic behind "Who can see this site" → several people and roles
// granted in one action. Pure, so it is tested without a browser. The scoping
// model is unchanged: this only decides what the picker offers and what a batch
// grant may write.

/** The record an access grant is on. Sites (SCOPE-1) and clients (SCOPE-4) today. */
export type AccessThing = "site" | "client" | "contract";

export type Entry = { kind: "user"; id: string } | { kind: "role"; id: string };

export interface PickerUser {
  id: string;
  label: string;
  /** Raw profiles.role — the value a role grant matches (nx_visible_site_ids). */
  role: string;
  roleLabel: string;
}
export interface PickerRole {
  value: string;
  label: string;
  /** Active people holding this role today. */
  count: number;
}
export interface GrantedRow {
  userId: string | null;
  role: string | null;
}

export const entryKey = (e: Entry) => `${e.kind}:${e.id}`;

export function peopleCount(n: number) {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

export interface PickerOption {
  entry: Entry;
  label: string;
  detail: string;
  /** Already has access — shown, not selectable (§2.8: the absence has a reason). */
  granted: boolean;
  selected: boolean;
  /** For a person: the role that already covers them (granted, or chosen in this batch). */
  coveredBy: string | null;
}

/** Why a person is redundant, if they are: their role is granted or being granted now. */
export function coveredByRole(
  user: PickerUser,
  granted: GrantedRow[],
  selected: Entry[]
): { label: string; pending: boolean } | null {
  if (granted.some((g) => g.role === user.role)) return { label: user.roleLabel, pending: false };
  if (selected.some((s) => s.kind === "role" && s.id === user.role)) return { label: user.roleLabel, pending: true };
  return null;
}

export function buildOptions(args: {
  users: PickerUser[];
  roles: PickerRole[];
  granted: GrantedRow[];
  selected: Entry[];
  search: string;
}): { people: PickerOption[]; roles: PickerOption[] } {
  const q = args.search.trim().toLowerCase();
  const sel = new Set(args.selected.map(entryKey));
  const match = (...texts: string[]) => !q || texts.some((t) => t.toLowerCase().includes(q));

  const people = args.users
    .filter((u) => match(u.label, u.roleLabel))
    .map((u): PickerOption => {
      const cov = coveredByRole(u, args.granted, args.selected);
      return {
        entry: { kind: "user", id: u.id },
        label: u.label,
        detail: u.roleLabel,
        granted: args.granted.some((g) => g.userId === u.id),
        selected: sel.has(`user:${u.id}`),
        coveredBy: cov?.label ?? null,
      };
    });

  const roles = args.roles
    .filter((r) => match(r.label, `Everyone with the ${r.label} role`))
    .map(
      (r): PickerOption => ({
        entry: { kind: "role", id: r.value },
        label: `Everyone with the ${r.label} role`,
        detail: peopleCount(r.count),
        granted: args.granted.some((g) => g.role === r.value),
        selected: sel.has(`role:${r.value}`),
        coveredBy: null,
      })
    );
  return { people, roles };
}

/**
 * Server-side check of a batch before anything is written. Returns the rows to
 * insert, or one reason the whole batch is refused (nothing is written).
 */
export function validateBatch(args: {
  entries: Entry[];
  granted: GrantedRow[];
  validRoles: readonly string[];
  activeUserIds: ReadonlySet<string>;
  /** What is being granted, for the messages. SCOPE-4 reuses this for clients. */
  thing?: AccessThing;
}): { ok: true; rows: { user_id: string | null; role: string | null }[] } | { ok: false; error: string } {
  const thing = args.thing ?? "site";
  if (args.entries.length === 0) return { ok: false, error: "Choose at least one person or role." };
  const seen = new Set<string>();
  const rows: { user_id: string | null; role: string | null }[] = [];
  for (const e of args.entries) {
    const k = entryKey(e);
    if (seen.has(k)) continue; // the same pick twice is one grant
    seen.add(k);
    if (e.kind === "role") {
      if (e.id === "Admin") return { ok: false, error: `Admins already see every ${thing}; choose another role.` };
      if (!args.validRoles.includes(e.id)) return { ok: false, error: "One of the chosen roles doesn't exist. Nothing was granted." };
      if (args.granted.some((g) => g.role === e.id)) {
        return { ok: false, error: `One of the chosen roles can already see this ${thing}. Nothing was granted.` };
      }
      rows.push({ user_id: null, role: e.id });
    } else {
      if (!args.activeUserIds.has(e.id)) {
        return { ok: false, error: "One of the chosen people isn't an active user. Nothing was granted." };
      }
      if (args.granted.some((g) => g.userId === e.id)) {
        return { ok: false, error: `One of the chosen people can already see this ${thing}. Nothing was granted.` };
      }
      rows.push({ user_id: e.id, role: null });
    }
  }
  return { ok: true, rows };
}
