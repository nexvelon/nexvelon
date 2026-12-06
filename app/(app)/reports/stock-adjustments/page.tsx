"use client";

// PERM-GRANULAR-1 — every manual stock add, manual removal and received-PO reversal,
// with who, when and the mandatory reason. Period-aware. inventory:view.

import { OperationalReport } from "@/components/reports/OperationalReport";
import { PeriodControls } from "@/components/reports/PeriodControls";

export default function StockAdjustmentsReportPage() {
  return (
    <OperationalReport
      reportKey="stock-adjustments"
      title="Stock adjustments"
      description="Manual adds, manual removals and received-PO reversals — who, when and why."
      renderControls={(a) => <PeriodControls {...a} />}
    />
  );
}
