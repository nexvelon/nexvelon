import type { Role } from "./types";

export type Resource =
  | "dashboard"
  | "quotes"
  | "projects"
  | "clients"
  | "inventory"
  | "subcontractors" // SUB-1 — the payable-entity roster (not the login persona)
  | "scheduling"
  | "financials"
  | "reports"
  | "users"
  | "settings"
  // NAV-1 — modules that used to borrow another module's permission now have
  // their own, so a role can see Inventory without Vendors, Projects without
  // Devices, and so on. Each governs that module's sidebar entry and pages.
  | "devices"
  | "vendors"
  | "purchaseOrders"
  | "rmas"
  | "activity"
  // SCOPE-2 — not a module: the records level. records:viewAll = "all on my sites";
  // without it a non-Admin sees only records they own or created (own only).
  // SCOPE-5 — records:viewCompany = company-wide (no site needed), and
  // records:viewAllContracts = every service contract (separate from the level).
  // Only Admin holds any of it by default; Jay grants it per role or per person.
  | "records"
  // SCOPE-3 — not a module (sites are browsed under Clients): sites:create = may add
  // a site, separately from clients:create. The creator is given the site they add.
  | "sites";

export type Action =
  | "view"
  | "create"
  | "edit"
  | "delete"
  | "approve"
  | "convert"
  | "viewMargin"
  | "viewInternal"
  | "viewCost"
  | "viewAll"
  | "manage"
  // PERM-GRANULAR-1 1d — may CHANGE cost (a grid column). Checked today for
  // projects only (projects:editCost: line unit cost, labour, margin snapshots);
  // it needs viewCost as well. Admin only by default; Jay grants it per role or per
  // person.
  | "editCost"
  // PERM-GRANULAR-1 Step 3 addendum (Jay) — stock tasks, Inventory only (see
  // ACTION_RESOURCES): add or remove stock manually / reverse a received PO. Each records
  // who, when and a mandatory reason (stock_adjustments, migration 0159).
  | "adjustStock"
  | "reverseReceipt"
  // SCOPE-5 — `records` only, and never a grid column (not in ALL_ACTIONS): the
  // company-wide level and the separate "see all service contracts" switch. Set
  // from the Record visibility control (lib/scope/record-level.ts). Admin is
  // "everything" by role, so full() doesn't hold them and no matrix row exists.
  | "viewCompany"
  | "viewAllContracts";

export interface Permission {
  resource: Resource;
  action: Action;
}

export const ALL_RESOURCES: Resource[] = [
  "dashboard",
  "quotes",
  "projects",
  "clients",
  "inventory",
  "subcontractors",
  "scheduling",
  "financials",
  "reports",
  "users",
  "settings",
  "devices",
  "vendors",
  "purchaseOrders",
  "rmas",
  "activity",
  "records",
  "sites",
];

export const ALL_ACTIONS: Action[] = [
  "view",
  "create",
  "edit",
  "delete",
  "approve",
  "convert",
  "viewMargin",
  "viewInternal",
  "viewCost",
  "viewAll",
  "manage",
  "editCost",
  "adjustStock",
  "reverseReceipt",
];

/**
 * Grid columns that only mean something for some resources. Every other action applies
 * to every resource. The permission grids show "—" for a cell that doesn't apply, and
 * no role (Admin included) is seeded with one.
 */
export const ACTION_RESOURCES: Partial<Record<Action, Resource[]>> = {
  adjustStock: ["inventory"],
  reverseReceipt: ["inventory"],
};

/** Does this grid cell mean anything? */
export function isApplicableCell(resource: Resource, action: Action): boolean {
  const only = ACTION_RESOURCES[action];
  return !only || only.includes(resource);
}

function full(): Permission[] {
  return ALL_RESOURCES.flatMap((r) =>
    ALL_ACTIONS.filter((a) => isApplicableCell(r, a)).map((a) => ({ resource: r, action: a }))
  );
}

function viewAll(): Permission[] {
  // "records" is a level, not a module to view. PERM-GRANULAR-1 Step 3a — Sites is
  // its own module now (sites:view, split from clients:view), so viewAll() grants it.
  return ALL_RESOURCES.filter((r) => r !== "records").map((r) => ({
    resource: r,
    action: "view" as const,
  }));
}

function crud(resources: Resource[]): Permission[] {
  return resources.flatMap((r) =>
    (["view", "create", "edit"] as Action[]).map((a) => ({ resource: r, action: a }))
  );
}

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  Admin: full(),

  // Sales reps own quote drafting and client work, but never see margin or
  // internal-only notes, and never have financials visibility.
  SalesRep: [
    // NAV-1 — Jay's Sales Rep baseline: no Devices, Vendors, Subcontractors,
    // Purchase Orders, Returns/RMAs, Reports or Activity. (A baseline, editable
    // per role from Users & Permissions — not a rule the sidebar knows about.)
    ...viewAll().filter(
      (p) =>
        ![
          "users",
          "settings",
          "financials",
          "devices",
          "vendors",
          "subcontractors",
          "purchaseOrders",
          "rmas",
          "reports",
          "activity",
        ].includes(p.resource)
    ),
    ...crud(["quotes"]),
    // SCOPE-1 — Sales Reps edit the clients they can see. SCOPE-3 — they also add
    // their own clients and sites: they see a client they created, and are given
    // the site they add. Existing clients (no recorded creator) stay hidden.
    { resource: "clients", action: "edit" },
    { resource: "clients", action: "create" },
    { resource: "sites", action: "create" },
    { resource: "projects", action: "view" },
    { resource: "inventory", action: "view" },
    // Sales Reps explicitly cannot see inventory cost columns.
  ],

  // PMs run delivery — full quote authority including conversion, margin, and
  // internal notes. They also see schedule for everyone, not just themselves.
  ProjectManager: [
    ...viewAll().filter((p) => p.resource !== "users"),
    // SUB-1 — PMs create + edit subcontractors (view comes from viewAll);
    // deletion stays Admin-only (crud excludes delete).
    ...crud(["projects", "scheduling", "quotes", "subcontractors"]),
    // SCOPE-1 — quote approval is Admin-only (Jay's rule); PMs no longer approve.
    { resource: "quotes", action: "convert" },
    { resource: "quotes", action: "viewMargin" },
    // PERM-GRANULAR-1 2.3 (0156) — changing quote line cost / margin split from
    // quotes:edit (needs viewMargin too).
    { resource: "quotes", action: "editCost" },
    { resource: "quotes", action: "viewInternal" },
    { resource: "inventory", action: "edit" },
    { resource: "inventory", action: "viewCost" },
    // PERM-GRANULAR-1 2.2 (0155) — changing a cost split from inventory:edit.
    { resource: "inventory", action: "editCost" },
    // PERM-GRANULAR-1 2.4 (0157) — a subcontractor's labour rate (see / change) and
    // vendor banking changes (vendors:manage), split from subcontractors:view / edit and
    // inventory:edit.
    { resource: "subcontractors", action: "viewCost" },
    { resource: "subcontractors", action: "editCost" },
    { resource: "vendors", action: "manage" },
    { resource: "scheduling", action: "viewAll" },
    // PERM-DB-2 (0161, Jay) — "see technicians' personal records" (absences incl. sick,
    // certifications): the scheduler and PM. Grantable to anyone per role / person.
    { resource: "scheduling", action: "viewInternal" },
    { resource: "clients", action: "edit" },
    // PERM-GRANULAR-1 1d (Jay, 0153) — no projects:viewCost by default. Granted later
    // per role or per person, a PM reads cost but still can't change it (editCost is
    // a separate switch).
  ],

  Technician: [
    { resource: "dashboard", action: "view" },
    { resource: "projects", action: "view" },
    { resource: "scheduling", action: "view" },
    { resource: "inventory", action: "view" },
    { resource: "clients", action: "view" },
    // PERM-GRANULAR-1 Step 3a — Sites split from clients:view.
    { resource: "sites", action: "view" },
    // SUB-1 — read-only on the subcontractor roster (Technician has no viewAll).
    { resource: "subcontractors", action: "view" },
    // PERM-GRANULAR-1 2.4 (0157) — the labour rate, visible with the roster until now.
    { resource: "subcontractors", action: "viewCost" },
    // NAV-1 — the modules a Technician reached before through projects/inventory.
    { resource: "devices", action: "view" },
    { resource: "vendors", action: "view" },
    { resource: "purchaseOrders", action: "view" },
    { resource: "rmas", action: "view" },
    // Technicians see only their own schedule (no scheduling.viewAll), and
    // cannot see inventory cost columns.
  ],

  Subcontractor: [
    { resource: "dashboard", action: "view" },
    { resource: "scheduling", action: "view" },
    { resource: "projects", action: "view" },
    // NAV-1 — Devices was reachable through projects:view.
    { resource: "devices", action: "view" },
  ],

  // Accountants see everything for finance review (incl. margin & internal
  // notes) but cannot edit quotes — read-only enforcement happens in the UI.
  // PERM-GRANULAR-1 Step 3 (Jay's target, 0158) — Accountants do the books, hold no
  // sites, and never will: company-wide records plus every service contract. No
  // Scheduling and no Devices. (Each "no" is a switch Jay can turn on later.)
  Accountant: [
    ...viewAll().filter(
      (p) => !["users", "scheduling", "devices"].includes(p.resource)
    ),
    ...crud(["financials"]),
    { resource: "financials", action: "approve" },
    { resource: "quotes", action: "viewMargin" },
    { resource: "quotes", action: "viewInternal" },
    { resource: "inventory", action: "viewCost" },
    { resource: "records", action: "viewCompany" },
    { resource: "records", action: "viewAllContracts" },
    // PERM-GRANULAR-1 1d (Jay, 0153) — Accountants SEE project cost; changing it
    // (projects:editCost) is Admin only until granted.
    { resource: "projects", action: "viewCost" },
    // PERM-GRANULAR-1 Step 2 (0154) — seeing P&L / margin / HST / T5018 split from
    // financials:edit, which is now for changes only.
    { resource: "financials", action: "viewCost" },
    // PERM-GRANULAR-1 2.4 (0157) — the subcontractor labour rate, visible until now.
    { resource: "subcontractors", action: "viewCost" },
  ],

  ViewOnly: [
    ...viewAll().filter((p) => p.resource !== "users" && p.resource !== "settings"),
    // PERM-GRANULAR-1 2.4 (0157) — the subcontractor labour rate, visible until now.
    { resource: "subcontractors", action: "viewCost" },
  ],

  // DES-1 — Warehouse: the ViewOnly view-everything baseline PLUS inventory
  // management (create/edit + cost visibility, since receiving/valuation needs
  // unit cost). A first-class editable role now, not an alias.
  // PERM-GRANULAR-1 Step 3 (Jay's target, 0158) — projects yes, quotes no: a quote
  // before client approval is commercially sensitive; once it is a project the work is
  // won and the operational detail is needed to stage parts. Within a project Warehouse
  // sees what is installed and where, never a money figure (no projects:viewCost).
  // Sites yes, Clients / Service Contracts no. No invoices, banking, reports or devices.
  // Inventory full — each stock task its own switch. Company-wide records.
  Warehouse: [
    ...viewAll().filter(
      (p) =>
        !["users", "settings", "clients", "quotes", "financials", "reports", "devices"].includes(p.resource)
    ),
    ...crud(["inventory"]),
    { resource: "inventory", action: "viewCost" },
    // PERM-GRANULAR-1 2.2 (0155) — changing a cost split from inventory:edit/create.
    { resource: "inventory", action: "editCost" },
    // Step 3 addendum (0159) — delete a part, add or remove stock manually, reverse a
    // received PO: three named switches Jay can take away one at a time.
    { resource: "inventory", action: "delete" },
    { resource: "inventory", action: "adjustStock" },
    { resource: "inventory", action: "reverseReceipt" },
    { resource: "records", action: "viewCompany" },
  ],
};

export const ROLE_LABELS: Record<Role, string> = {
  Admin: "Admin",
  SalesRep: "Sales Rep",
  ProjectManager: "Project Manager",
  Technician: "Technician",
  Subcontractor: "Subcontractor",
  Accountant: "Accountant",
  ViewOnly: "View Only",
  Warehouse: "Warehouse",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  Admin: "Full access to every module and setting.",
  SalesRep: "Drafts quotes and manages clients; no margin or financials.",
  ProjectManager: "Owns projects, scheduling, and quote conversion.",
  Technician: "Field-facing read access to projects and schedule.",
  Subcontractor: "Limited view of assigned projects and schedule.",
  Accountant: "Full visibility incl. margin; read-only on quotes.",
  ViewOnly: "Read-only across operational modules.",
  Warehouse: "Views everything; creates and edits inventory (incl. cost).",
};

export function hasPermission(role: Role, resource: Resource, action: Action): boolean {
  return ROLE_PERMISSIONS[role].some(
    (p) => p.resource === resource && p.action === action
  );
}

export function canViewRoute(role: Role, resource: Resource): boolean {
  return hasPermission(role, resource, "view");
}

export const ALL_ROLES: Role[] = [
  "Admin",
  "SalesRep",
  "ProjectManager",
  "Technician",
  "Subcontractor",
  "Accountant",
  "ViewOnly",
  "Warehouse",
];

/** The role's default grants as "resource:action" keys — the baseline the
 *  per-user override editor renders and diffs against. */
export function roleDefaultKeys(role: Role): Set<string> {
  return new Set(ROLE_PERMISSIONS[role].map((p) => `${p.resource}:${p.action}`));
}
