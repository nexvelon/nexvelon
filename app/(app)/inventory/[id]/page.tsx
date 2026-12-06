// INV-2b — server component for a single product's detail page. Fetches the
// raw catalog row (for display + edit) and its stock units, then hands off to
// the interactive ProductDetailClient. Mirrors the /clients/[id] RSC pattern.

import Link from "next/link";
import { getProductRowById, listStockForProduct } from "@/lib/api/products";
import { resolveCategoryPaths } from "@/lib/api/categories";
import { listSites } from "@/lib/api/clients";
import {
  getPurchaseOrdersByProduct,
  type ProductPurchaseHistoryRow,
} from "@/lib/api/purchase-orders";
import { listStockLocations } from "@/lib/api/stock-locations";
import {
  getCurrentLocationLabels,
  listMovementsByProduct,
} from "@/lib/api/stock-movements";
import { listInvoicesForProduct } from "@/lib/api/invoices";
import { listStockAdjustmentsForProduct } from "@/lib/api/stock-adjustments";
import {
  projectAttributedGates,
  redactRowsCost,
} from "@/lib/permissions/project-attributed-cost";
import { ProductDetailClient } from "./ProductDetailClient";
import { resolveFieldGates } from "@/lib/permissions/field-redaction";

export const dynamic = "force-dynamic";

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // INV-2: ?highlight=<stockId> deep-link from the serial search — scrolls to
  // and pulses that unit in the stock table.
  searchParams: Promise<{ highlight?: string }>;
}) {
  const { id } = await params;
  const { highlight } = await searchParams;
  const product = await getProductRowById(id);

  if (!product) {
    return (
      <div className="space-y-4 p-8">
        <Link href="/inventory" className="text-brand-text text-sm underline">
          ← Back to Inventory
        </Link>
        <p className="text-muted-foreground">
          Product not found. It may have been deleted or you may not have
          access.
        </p>
      </div>
    );
  }

  const [stockRaw, sites, poHistoryRaw, locations, movementsRaw, invoices, gates, adjustments] =
    await Promise.all([
      listStockForProduct(id),
      listSites(),
      getPurchaseOrdersByProduct(id),
      listStockLocations(),
      listMovementsByProduct(id),
      listInvoicesForProduct(id),
      resolveFieldGates(),
      // PERM-GRANULAR-1 — manual adds / removals / receipt reversals with who, when, why.
      listStockAdjustmentsForProduct(id).catch(() => []),
    ]);

  // SEC-1 — strip per-unit cost / PO cost / movement cost + the product's default
  // cost from the wire when the caller lacks inventory:viewCost. Redaction is null
  // (never zeroed, §2.8); the client also hides these behind `showCost`.
  const productSafe = gates.inventoryCost ? product : { ...product, default_unit_cost: null };
  // Cost-leak fix (docs/COST_VISIBILITY_CROSS_MODULE.md §4) — a lot sitting on a
  // project cost centre, and a PO tagged to a project or job, are project cost: they
  // also need projects:viewCost. The lot and its job location stay visible.
  const pg = await projectAttributedGates(gates.inventoryCost);
  const stock = stockRaw.map((s) =>
    pg.moduleCost && (!s.current_cost_center_id || pg.projectCost) ? s : { ...s, unit_cost: null }
  );
  const poHistory: (Omit<ProductPurchaseHistoryRow, "unit_cost"> & {
    unit_cost: number | null;
  })[] = redactRowsCost(
    poHistoryRaw as (Omit<ProductPurchaseHistoryRow, "unit_cost"> & { unit_cost: number | null })[],
    "unit_cost",
    pg
  );
  // Stock movements carry no cost field, so nothing to redact there.
  const movements = movementsRaw;

  // MOVE-1: resolve each stock row's current warehouse/truck/job label.
  const currentLabels = await getCurrentLocationLabels(stock);

  // POLISH-12 (CHANGE 2) — resolve the new category-tree path (root→leaf names)
  // for the part's category_id, so the detail view can show it as a chip chain.
  const categoryPath = product.category_id
    ? (await resolveCategoryPaths([product.category_id])).get(
        product.category_id
      ) ?? []
    : [];

  return (
    <ProductDetailClient
      product={productSafe}
      stock={stock}
      sites={sites}
      poHistory={poHistory}
      locations={locations}
      movements={movements}
      adjustments={adjustments}
      currentLabels={currentLabels}
      invoices={invoices}
      categoryPath={categoryPath}
      highlightStockId={highlight ?? null}
    />
  );
}
