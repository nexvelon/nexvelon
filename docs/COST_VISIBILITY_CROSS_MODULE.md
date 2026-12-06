# Cost visibility across modules: report for Jay

**Question.** A Project Manager holds `inventory:viewCost` and `inventory:editCost` but, deliberately, not `projects:viewCost` or `projects:editCost`. Can project cost be reached around that restriction?

**Answer: yes.** A PM can read it through about 9 routes and change what feeds it through about 6, without the project switches. Read from the code at `1779708` and the live database.

## 1. Does a job line's cost come from the catalogue?

**Once, as a copy, and only through a quote.**
- A job line has no link to a product. `job_line_items` has no `product_id`, no trigger and no function tying it to `inventory_products`.
- The job page's "add from catalogue" is still a placeholder. Manual lines start at fixed values (labour 87, parts 0), or 0 when the person lacks `projects:editCost`.
- The only route from catalogue to job runs through a quote:
  1. picking a product on a quote line copies the product's default cost (or the cost of the specific lots drawn);
  2. converting the quote copies that line's cost into the job line's `unit_cost` and `quoted_unit_cost`.
- **Changing one never changes the other.** Editing a product's default cost leaves existing job lines (and quote lines) alone, and editing a job line's cost never touches the product.

## 2. The same figures, reachable under other permissions

What a PM can see without `projects:viewCost`:

| Figure | Where | Gate today | PM sees it? |
|---|---|---|---|
| **Project / cost-centre "Materials" total** (lot cost × quantity of stock on the project) | project page rollup. Never redacted. | `projects:view` only | **Yes. So does everyone with projects:view.** |
| Job materials and PO totals | job page data sent to the browser. The screen shows "—" but the figures are in the page. | `projects:view` | **Yes**, in the page data |
| Lot cost per part per cost centre | invoices (billable materials) | financials module + `inventory:viewCost` | **Yes** |
| Stock allocated to each project, with lot cost | Inventory → allocations | `inventory:viewCost` | **Yes** (stock still in stock only) |
| A part's lots, showing which job each is on and its cost | part page | `inventory:viewCost` | **Yes** |
| Product default cost and lot cost | inventory pages; **the database is open to any signed-in account** | `inventory:viewCost` (app only) | **Yes**, and anyone can read them directly |
| PO line cost on POs tagged to a project or job | PO pages and PDF; **PO lines are open in the database** | `inventory:viewCost` | **Yes** |
| Vendor bill subtotals per project or job (= rollup "billed cost" and "sub labour") | Financials → bills | `financials:view` | **Yes** |
| Source quote line cost (= the job line's quoted cost) | quote builder | `quotes:viewMargin` | **Yes** |
| Activity log of product and lot cost changes (from/to) | activity feed | `activity:view`, with no cost redaction | **Yes** (partial) |
| RMA line cost | RMA detail | `rmas` module, with no `viewCost` check | Yes (only loosely project cost) |
| Margin tiers | settings | percentages only | Price ÷ tier only |
| Pickup slips, stock movements | — | — | No cost on them |
| WIP, project P&L, project financial summaries, performance board, cost by code, consumption reconciliation, margin snapshots | reports and project tabs | `projects:viewCost` | **No**: properly blanked |
| P&L by company, margin analysis, profitability | reports | `financials:viewCost` | No |

**Still protected:** internal labour cost and rate, tech cost rates, and the job line's own cost columns (locked in the database since 0152).

## 3. Changing what feeds project cost without `projects:editCost`

| Change | Switch used | Effect on project cost | PM can? |
|---|---|---|---|
| Product default cost | `inventory:editCost` (the database itself is open) | priced into new quote lines, then into job lines on conversion; also new PO lines and no-cost receipts | Yes |
| PO line cost | `inventory:editCost` (PO lines open in the database) | becomes the lot cost on receipt, which feeds "Materials" | Yes |
| Lot cost, or moving stock onto a project | `inventory:editCost` / `inventory:edit` | changes "Materials" directly | Yes; anyone can through the open database |
| Quote line cost, then convert | `quotes:editCost` + `projects:create` | copied into the job's cost and quoted cost | Yes |
| Job line quantity, or cloning a line | `projects:edit` | changes estimated cost (quantity × hidden cost) | Yes |

## 4. Recommendation: one rule, per-module switches

**A single app-wide "see cost" switch can't express what you've already decided.** Warehouse must see inventory cost (to receive stock and value it) but must never see a project's money. One switch would force a choice between those, so the switches have to stay per module.

**What closes the walk-around** is one rule applied everywhere:

> **A figure about a project needs `projects:viewCost` (and to change it, `projects:editCost`), whichever screen, report, export or table shows it. Module cost switches (`inventory:viewCost`, `quotes:viewMargin`, `financials:view`) cover catalogue-level and company-level figures only.**

Applying that rule closes the gaps above:
1. **Materials:** blank "Materials" in the project and job rollups without `projects:viewCost`. This is the leak every `projects:view` holder has today.
2. **Job page:** stop sending materials and PO totals in the job page data without `projects:viewCost`.
3. **Project-attributed views:** require `projects:viewCost` on top of the module switch for billable materials, allocations by project, lots shown on a job, PO lines and PDFs for project-tagged POs, and vendor bills per project or job.
4. **Activity log:** redact cost values unless the reader holds the matching switch.
5. **Database:** close the open inventory and PO-line tables (PERM-DB-2 does the writes; their reads need the same column treatment 0152 gave job lines).
6. **Quote conversion:** decide whether converting a quote needs `projects:editCost` to carry costs onto the job, or whether costs carry over regardless (today they do).

Two things this rule deliberately doesn't change:
- a PM with `inventory:editCost` can still change a catalogue price that later feeds new quotes;
- a PM with `quotes:viewMargin` can still see the quote's cost before conversion.

Those are catalogue and quote figures, governed by their own switches. If you want a PM to never see a cost that will become project cost, turn off `quotes:viewMargin` and `inventory:viewCost` for PM as well.

**Size:** points 1–4 are app changes (a day's chunk). Point 5 is a database chunk like 0152. Point 6 is your decision.

## 5. Status (cost-leak fix, 2026-12-06): points 1–4 done

Jay: "Fix cost leaks". One helper carries the rule: `lib/permissions/project-attributed-cost.ts`. It needs the module's cost switch, plus `projects:viewCost` when the record is tied to a project or job. Redaction is null (never 0), and the record stays visible.

| Gap (§2) | Now |
|---|---|
| Project / cost-centre "Materials" | blanked in `redactRollup` (project, cost centre, job) and the job page's `redactJob` |
| Job materials and PO totals in the job page data | materials nulled; PO totals nulled without `projects:viewCost` |
| Billable materials (invoices) | lot cost needs `inventory:viewCost` **and** `projects:viewCost` |
| Allocations by project | every value needs both switches |
| Part page: lots on a job | lot cost nulled for lots on a project cost centre; PO-history cost nulled for project POs; also the quote builder's lot picker |
| PO lines / PDF on project POs | list totals and detail costs nulled. The PDF is refused. On edit, the stored costs are restored (a blanked drawer can't zero them). Receiving is unaffected (it reads costs on the server). |
| Vendor bills per project/job | amounts, paid, balance and payment amounts nulled; sums that include a hidden bill show "—". Company-level AP totals are unchanged. |
| Activity log | cost/rate values show "••••" unless the reader holds the matching switch (`inventory:viewCost`, `subcontractors:viewCost`, `projects:viewCost`). `cost_center` labels are untouched. |

**Still open:**
- **Point 5, the database.** `inventory_products`, `inventory_stock`, `purchase_order_lines`, `vendor_bills` and `activity_log.changes` are still readable column-for-column by a signed-in account through the API. That needs the 0152 treatment: column REVOKE plus gated RPCs. It's a separate chunk.
- **Point 6, quote conversion.** Your decision.
- **Issuing a project PO** still emails the PDF to the vendor for a person without `projects:viewCost`. It goes to the vendor; nothing is shown to the person issuing.
- **Creating a project PO** still lets someone with `inventory:editCost` type line costs. Changing what feeds project cost (§3) is not covered by points 1–4.
