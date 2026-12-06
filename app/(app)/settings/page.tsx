"use client";

import { useState } from "react";
import {
  Award,
  Bell,
  Building2,
  Code,
  CreditCard,
  Database,
  Factory,
  FileText,
  FolderKanban,
  Hash,
  Lock,
  Mail,
  Palette,
  Plug,
  Receipt,
  ShieldCheck,
  HardHat,
  Tag,
  Warehouse,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { BrandingThemes } from "@/components/modules/settings/BrandingThemes";
import { THEME_ORDER } from "@/lib/theme";
import { BackupsData } from "@/components/modules/settings/BackupsData";
import { ClassificationsPane } from "@/components/modules/settings/ClassificationsPane";
import { AuditDeletionsPane } from "@/components/modules/settings/AuditDeletionsPane";
import { ClientTiersPane } from "@/components/modules/settings/ClientTiersPane";
import { ManufacturersPane } from "@/components/modules/settings/ManufacturersPane";
import { LocationsPane } from "@/components/modules/settings/LocationsPane";
import { CategoriesPane } from "@/components/modules/settings/CategoriesPane";
import { TechsPane } from "@/components/modules/settings/TechsPane";
import { LabourPane } from "@/components/modules/settings/LabourPane";
import { CostCodesPane } from "@/components/modules/settings/CostCodesPane";
import { EmailAddressesPane } from "@/components/modules/settings/EmailAddressesPane";
import { WorkingCalendarPane } from "@/components/modules/settings/WorkingCalendarPane";
import { HoldbackHstPane } from "@/components/modules/settings/HoldbackHstPane";
import { CalendarClock } from "lucide-react";
import {
  ApiWebhooks,
  AuditCompliance,
  BillingPlan,
  CompanyProfile,
  Integrations,
  NotificationsPane,
  NumberingSchemes,
  ProjectDefaults,
  QuoteDefaults,
  TaxCurrency,
  VendorsPane,
} from "@/components/modules/settings/SettingsPanes";
import { useRole } from "@/lib/role-context";
import { hasPermission } from "@/lib/permissions";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";
import { cn } from "@/lib/utils";

interface Section {
  key: string;
  label: string;
  description: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

const SECTIONS: Section[] = [
  { key: "company", label: "Company Profile", description: "Legal name, GST/HST #, ESA, ULC, WSIB, defaults.", icon: Building2 },
  { key: "branding", label: "Branding & Themes", description: `Logo, login background, ${THEME_ORDER.length} theme presets, email signature.`, icon: Palette },
  { key: "quote", label: "Quote Defaults", description: "Valid days, payment terms, margin tiers, sections.", icon: FileText },
  { key: "client-tiers", label: "Client Tiers", description: "Prestige tier descriptions (Diamond/Platinum/Gold/Silver/Bronze) shown in invite + outcome emails.", icon: Award },
  { key: "classifications", label: "Classifications", description: "Line item type categories", icon: Tag },
  { key: "categories", label: "Categories", description: "Hierarchical part-category tree (arbitrary depth).", icon: Tag },
  { key: "manufacturers", label: "Manufacturers", description: "Manage the manufacturer options offered on the part form.", icon: Factory },
  { key: "locations", label: "Locations", description: "Warehouses and trucks that stock can move between.", icon: Warehouse },
  { key: "techs", label: "Techs", description: "Workers available for logging labour, with optional default cost rates.", icon: Wrench },
  { key: "labour", label: "Labour", description: "Default labour sell rate that prefills new quote labour lines.", icon: HardHat },
  { key: "cost-codes", label: "Cost Codes", description: "Cost taxonomy for estimate-vs-actual by code on jobs.", icon: Hash },
  { key: "project", label: "Project Defaults", description: "Default phases, commissioning templates by system type.", icon: FolderKanban },
  { key: "working-calendar", label: "Working Calendar", description: "Company working days + holidays that project schedules skip.", icon: CalendarClock, adminOnly: true },
  { key: "numbering", label: "Numbering Schemes", description: "Editable patterns for quotes, projects, invoices, POs.", icon: Hash },
  { key: "tax", label: "Tax & Currency", description: "HST 13% default, regional rules, multi-currency toggle.", icon: Receipt },
  { key: "integrations", label: "Integrations", description: "QuickBooks, Xero, Stripe, Twilio, Genetec, Avigilon, ICT…", icon: Plug },
  { key: "vendors", label: "Vendors", description: "Vendor directory mirroring the inventory module.", icon: Building2 },
  { key: "email-addresses", label: "Email Addresses", description: "The addresses the system sends from, copies, and prints on documents (per-opco order addresses, client BCC, inquiries).", icon: Mail, adminOnly: true },
  { key: "backups", label: "Backups & Data", description: "Cloud, local Mac folder, NAS, S3 — schedule, history, restore.", icon: Database },
  { key: "notifications", label: "Notifications", description: "Email/SMS preferences per event type.", icon: Bell },
  { key: "audit", label: "Audit & Compliance", description: "Audit log, retention policy, GDPR/PIPEDA export.", icon: ShieldCheck },
  { key: "audit-deletions", label: "Deleted Audit Records", description: "Audit history an Admin deleted with a recorded reason — who, when, why, what.", icon: ShieldCheck, adminOnly: true },
  { key: "api", label: "API & Webhooks", description: "API keys and webhook endpoints.", icon: Code },
  { key: "billing", label: "Billing & Plan", description: "Your Nexvelon subscription, seats, invoices.", icon: CreditCard },
];

export default function SettingsPage() {
  const { role } = useRole();
  const [active, setActive] = useState<string>("branding");

  if (!hasPermission(role, "settings", "view")) {
    return (
      <div className="mx-auto max-w-md py-16">
        <Card className="bg-card border-t-2 border-t-[#C9A24B] p-8 text-center shadow-sm">
          <div className="bg-brand-charcoal/5 text-brand-charcoal/50 mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-brand-navy font-serif text-2xl">Restricted Access</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            Settings are available to administrators only. Contact your administrator for access.
          </p>
        </Card>
      </div>
    );
  }

  // PO-3 — admin-only sections (e.g. Purchase Order Email) are hidden from the
  // sidebar for non-admins; the underlying write action is requireAdmin-gated too.
  const isAdmin = role === "Admin";
  const visibleSections = SECTIONS.filter((s) => !s.adminOnly || isAdmin);
  const activeSection = visibleSections.find((s) => s.key === active) ?? visibleSections[0];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`13 sections · last edited ${new Date().toLocaleDateString()}`}
        title="Settings"
        description="Workspace, branding, integrations, and data — all configurable here."
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="bg-card sticky top-32 self-start rounded-lg border border-[var(--border)] p-2 shadow-sm">
          <ul className="space-y-0.5">
            {visibleSections.map((s) => {
              const Icon = s.icon;
              const isActive = active === s.key;
              return (
                <li key={s.key}>
                  <button
                    type="button"
                    onClick={() => setActive(s.key)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors",
                      isActive
                        ? "bg-brand-navy text-white"
                        : "text-brand-charcoal hover:bg-muted"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-3.5 w-3.5",
                        isActive ? "text-brand-gold" : "text-muted-foreground"
                      )}
                    />
                    <span className="font-medium">{s.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div>
          <div className="mb-5">
            <h2 className="text-brand-navy font-serif text-2xl">
              {activeSection.label}
            </h2>
            <p className="text-muted-foreground mt-1 text-xs">
              {activeSection.description}
            </p>
          </div>
          <div>
            {active === "company" && <CompanyProfile />}
            {active === "branding" && <BrandingThemes />}
            {active === "quote" && <QuoteDefaults />}
            {active === "client-tiers" && <ClientTiersPane />}
            {active === "classifications" && <ClassificationsPane />}
            {active === "categories" && <CategoriesPane />}
            {active === "manufacturers" && <ManufacturersPane />}
            {active === "locations" && <LocationsPane />}
            {active === "techs" && <TechsPane />}
            {active === "labour" && <LabourPane />}
            {active === "cost-codes" && <CostCodesPane />}
            {active === "email-addresses" && isAdmin && <EmailAddressesPane />}
            {active === "working-calendar" && isAdmin && <WorkingCalendarPane />}
            {active === "project" && <ProjectDefaults />}
            {active === "numbering" && <NumberingSchemes />}
            {active === "tax" && (
              <>
                <TaxCurrency />
                <HoldbackHstPane />
              </>
            )}
            {active === "integrations" && <Integrations />}
            {active === "vendors" && <VendorsPane />}
            {active === "backups" && <BackupsData />}
            {active === "notifications" && <NotificationsPane />}
            {active === "audit" && <AuditCompliance />}
            {active === "audit-deletions" && isAdmin && <AuditDeletionsPane />}
            {active === "api" && <ApiWebhooks />}
            {active === "billing" && <BillingPlan />}
          </div>
        </div>
      </div>
    </div>
  );
}
