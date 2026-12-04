"use client";
import { businessDateTime } from "@/lib/format";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

import { BuilderHeader } from "./BuilderHeader";
import { ClientSiteCard } from "./ClientSiteCard";
import { QuoteDetailsCard } from "./QuoteDetailsCard";
import { DocumentStyleCard } from "./DocumentStyleCard";
import { SchedulesCard } from "./SchedulesCard";
import { SectionCard } from "./SectionCard";
import { CommandPalette } from "./CommandPalette";
import { TotalsBar } from "./TotalsBar";
import { NotesCard, InternalNotesCard } from "./NotesCards";
import { QuoteHistoryPanel } from "./QuoteHistoryPanel";
import { QuotePortalPanel } from "./QuotePortalPanel";
import { ReadOnlyBanner } from "./ReadOnlyBanner";
import { PdfPreviewPane } from "./PdfPreviewPane";

import {
  DEFAULT_TAX_RATE,
  DEFAULT_TERMS,
  DEFAULT_TERMS_GUARDIAN,
  DEFAULT_TERMS_BY_TEMPLATE,
  SECTION_PRESETS,
  emptyLineItem,
  newId,
  readLastUsedThemeSlug,
  round2,
  writeLastUsedThemeSlug,
} from "@/lib/quote-helpers";
import { computeQuoteTotals } from "@/lib/quotes/totals";
import {
  DEFAULT_QUOTE_THEME_SLUG,
  type QuoteThemeSlug,
} from "@/lib/quote-themes";
import {
  DEFAULT_QUOTE_TEMPLATE_SLUG,
  getQuoteTemplate,
  type QuoteTemplateSlug,
} from "@/lib/company-profile";
import {
  createDefaultSchedules,
  createGuardianDefaultSchedules,
  GUARDIAN_ONLY_KINDS,
  type DrawingsScheduleInstance,
  type QuoteScheduleInstance,
} from "@/lib/quote-schedules";
import { upsertQuote, useQuotes } from "@/lib/quote-store";
import {
  sendQuoteAction,
  upsertQuoteAction,
  updateQuoteNumberAction,
  updateQuoteDateAction,
  duplicateQuoteAction,
} from "@/app/(app)/quotes/actions";
import { AttachmentsSection } from "@/components/modules/attachments/AttachmentsSection";
import { useReadOnly } from "@/lib/use-read-only";
import { useRole } from "@/lib/role-context";
import { hasPermission } from "@/lib/permissions";
import { useAuth } from "@/components/auth/AuthProvider";
import { clients as MOCK_CLIENTS } from "@/lib/mock-data/clients";
import {
  sites as MOCK_SITES,
  sitesForClient as mockSitesForClient,
} from "@/lib/mock-data/sites";
import { users as MOCK_USERS } from "@/lib/mock-data/users";
import {
  createProjectFromQuoteAction,
  listProjectsForClientAction,
  listProjectsForSiteAction,
  mergeQuoteIntoProjectAction,
} from "@/app/(app)/projects/actions";
import type { MergeCandidate } from "@/lib/api/projects";
import {
  ConversionTargetCard,
  type ConversionTargetKind,
} from "@/components/modules/quotes/builder/ConversionTargetCard";
import { ServiceContractTermsCard } from "@/components/modules/quotes/builder/ServiceContractTermsCard";
import { ContractConversionDialog } from "@/components/modules/quotes/builder/ContractConversionDialog";
import type { QuoteServiceContractTerms } from "@/lib/recurring/quote-terms";
import type {
  BuilderLineItem,
  Client,
  PaymentTerms,
  Product,
  Quote,
  QuoteProjectType,
  QuoteRejectionSource,
  QuoteSection,
  QuoteStatus,
  Site,
  User,
} from "@/lib/types";
import type { LineItemClassification } from "@/lib/classifications";
import {
  listProductsAction,
  commitStockUnitAction,
  commitStockDrawsAction,
  planStockDrawsAction,
} from "@/app/(app)/inventory/actions";
import { StockPlanContext, type StockPlanApi } from "./stock-plan-context";
import { applyDrawsToLine } from "@/lib/inventory/line-cost";
import { remainingDraws, type StockDraw, type StockSource, type CommittedDraw } from "@/lib/inventory/stock-draws";
import { getNumericSettingAction } from "@/app/(app)/settings/app-settings-actions";
import { DEFAULT_LABOUR_SELL_RATE_KEY } from "@/lib/app-settings-keys";
import { CatalogProductsContext } from "./catalog-context";
import { OfferAddonsContext } from "./addons-context";
import { AddonPrompt, type AddonPromptData } from "./AddonPrompt";
import { CommitStockDialog } from "./CommitStockDialog";
import { isRefusal } from "@/lib/permissions/refusal";

interface Props {
  initial: Quote;
  isNew: boolean;
  // ---------------------------------------------------------------------------
  // Override props — optional. Path-1 patch (feature/quotes-path1-real-data-
  // real-letterhead): the New Quote server page now fetches real DB clients +
  // sites + the current user and passes them in. The edit-existing route
  // `/quotes/[id]/page.tsx` does NOT pass these and falls back to mock-data,
  // preserving the existing demo behaviour on that route until Quotes v1
  // ships full DB persistence.
  // ---------------------------------------------------------------------------
  clientsOverride?: Client[];
  sitesByClientOverride?: Record<string, Site[]>;
  ownerOverride?: User;
  // QB-5b: DB-backed classifications, prop-drilled from the /quotes/new RSC.
  // Optional — the /quotes/[id] client route doesn't supply it and the
  // synchronous classificationsFor() falls back to the hardcoded seed.
  classifications?: LineItemClassification[];
  // G2: per-entity default Terms keyed by template slug. Used to seed a new
  // quote's terms and to swap terms when the entity changes (only when the
  // current terms are an unedited default). Optional — falls back to the
  // in-code DEFAULT_TERMS_BY_TEMPLATE map when not supplied (e.g. legacy paths).
  defaultTermsByTemplate?: Record<QuoteTemplateSlug, string>;
}

// QB-FIX-1 #6: trailing-edge debounce. Returns `value` only after it has stayed
// unchanged for `delayMs`; the reference is stable between updates so a
// React.memo'd consumer (PdfPreviewPane) doesn't re-render mid-typing.
function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

export function QuoteBuilder({
  initial,
  isNew,
  clientsOverride,
  sitesByClientOverride,
  ownerOverride,
  classifications,
  defaultTermsByTemplate,
}: Props) {
  const router = useRouter();
  // Effective per-entity terms map: server-resolved values when provided,
  // else the in-code defaults.
  const termsByTemplate = defaultTermsByTemplate ?? DEFAULT_TERMS_BY_TEMPLATE;
  useQuotes(); // subscribe to store updates so the builder re-renders if state changes elsewhere
  const [saving, setSaving] = useState(false);

  // INV-4: fetch the real inventory catalog once so SKU search + the command
  // palette run against live products (the mock array is empty). Best-effort —
  // on failure the catalog stays empty and the builder still works (free-text
  // SKU entry). Provided via CatalogProductsContext to the nested consumers.
  const [catalogProducts, setCatalogProducts] = useState<Product[]>([]);
  // D-2: the add-ons prompt (null = closed).
  const [addonPrompt, setAddonPrompt] = useState<AddonPromptData | null>(null);
  // F-3b: the commit-stock dialog.
  const [commitOpen, setCommitOpen] = useState(false);
  useEffect(() => {
    let active = true;
    listProductsAction()
      .then((rows) => {
        if (active && !isRefusal(rows)) setCatalogProducts(rows);
      })
      .catch(() => {
        // leave catalog empty; SKU autocomplete falls back to free-text entry
      });
    return () => {
      active = false;
    };
  }, []);

  // QUOTE-LABOUR: the Settings default labour sell rate, prefilling new labour
  // lines. Falls back to 125 (the seeded default) if the fetch fails.
  const [defaultLabourSellRate, setDefaultLabourSellRate] = useState(125);
  useEffect(() => {
    let active = true;
    getNumericSettingAction(DEFAULT_LABOUR_SELL_RATE_KEY)
      .then((res) => {
        if (active && res.ok && res.data != null) setDefaultLabourSellRate(res.data);
      })
      .catch(() => {
        // keep the 125 fallback
      });
    return () => {
      active = false;
    };
  }, []);
  const [previewCollapsed, setPreviewCollapsed] = useState(false);

  // Resolve picker data sources: real DB data when provided, else mock-data
  // for the legacy /quotes/[id] edit flow.
  const clients: Client[] = clientsOverride ?? MOCK_CLIENTS;
  const allSites: Site[] = sitesByClientOverride
    ? Object.values(sitesByClientOverride).flat()
    : MOCK_SITES;
  const sitesForClient = (cid: string): Site[] =>
    sitesByClientOverride
      ? (sitesByClientOverride[cid] ?? [])
      : mockSitesForClient(cid);
  const users: User[] = ownerOverride ? [ownerOverride] : MOCK_USERS;

  const { user: authUser } = useAuth();
  // Editable in the header (admin) — a setter so the number/date edits reflect
  // immediately and persist through autosave.
  const [number, setNumber] = useState(initial.number);
  // 0088 — editable quote date (YYYY-MM-DD); defaults to createdAt for legacy
  // quotes minted before the field existed.
  const [quoteDate, setQuoteDate] = useState(
    initial.quoteDate ?? initial.createdAt
  );
  const [status, setStatus] = useState<QuoteStatus>(initial.status);
  // Editable-header + duplicate state.
  const [duplicating, setDuplicating] = useState(false);
  const [dupConfirmOpen, setDupConfirmOpen] = useState(false);
  // Duplicate-NUMBER warning: set when updateQuoteNumberAction reports a clash.
  const [dupNumberPrompt, setDupNumberPrompt] = useState<{
    number: string;
    existingId: string;
    prev: string;
  } | null>(null);
  // REJECT — committed revision metadata (jsonb-persisted; banner-displayed
  // when status === "Revision") + the dialog's draft fields. Storage field
  // names stay rejection*/rejected* (stable storage); display says "Revision".
  const [rejection, setRejection] = useState<{
    reason: string;
    source?: QuoteRejectionSource;
    rejectedAt?: string;
    rejectedByUser?: string;
  }>({
    reason: initial.rejectionReason ?? "",
    source: initial.rejectionSource,
    rejectedAt: initial.rejectedAt,
    rejectedByUser: initial.rejectedByUser,
  });
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReasonDraft, setRejectReasonDraft] = useState("");
  const [rejectSourceDraft, setRejectSourceDraft] =
    useState<QuoteRejectionSource>("Client");
  // POLISH-2 — Closed-status metadata (optional closing reason) + dialog draft.
  const [closing, setClosing] = useState<{
    reason: string;
    closedAt?: string;
    closedByUser?: string;
  }>({
    reason: initial.closingReason ?? "",
    closedAt: initial.closedAt,
    closedByUser: initial.closedByUser,
  });
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReasonDraft, setCloseReasonDraft] = useState("");
  // POLISH-2 — last-saved indicator + autosave dedupe signature.
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const lastSavedSigRef = useRef<string>("");
  // PROJ-2: convert dialog — New project vs. Add to existing (change order).
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertMode, setConvertMode] = useState<"new" | "existing">("new");
  const [mergeProjectId, setMergeProjectId] = useState("");
  const [mergeCandidates, setMergeCandidates] = useState<MergeCandidate[]>([]);
  const [converting, setConverting] = useState(false);
  const [name, setName] = useState(initial.name ?? "");
  const [clientId, setClientId] = useState(initial.clientId ?? "");
  const [siteId, setSiteId] = useState(initial.siteId ?? "");

  // PROJ2-5 — intended conversion target, chosen at creation. Defaults to a new
  // project; "change_order" targets an existing project ON THIS SITE. siteProjects
  // feeds both the create-time chooser and (filtered) the convert dialog.
  const [intendedTargetKind, setIntendedTargetKind] = useState<ConversionTargetKind>(
    initial.intendedTargetKind ?? "new_project"
  );
  // RECUR-2 — agreement terms for a service-contract quote (cadence, term, late
  // fee). Kept even if the kind is switched away, so toggling doesn't lose input.
  const [serviceContract, setServiceContract] = useState<QuoteServiceContractTerms>(
    initial.serviceContract ?? {}
  );
  const [contractConvertOpen, setContractConvertOpen] = useState(false);
  const [intendedTargetProjectId, setIntendedTargetProjectId] = useState(
    initial.intendedTargetProjectId ?? ""
  );
  const [siteProjects, setSiteProjects] = useState<MergeCandidate[]>([]);
  // Skip the target-reset on the first site effect run so an edited quote keeps
  // its saved target; only a USER site change resets it.
  const siteInitRef = useRef(true);
  const [validUntil, setValidUntil] = useState(initial.expiresAt);
  const [paymentTerms, setPaymentTerms] = useState<PaymentTerms>(
    initial.paymentTerms ?? "Net 30"
  );
  const [taxRatePct, setTaxRatePct] = useState<number>(
    (initial.taxRate ?? DEFAULT_TAX_RATE) * 100
  );
  const [ownerId, setOwnerId] = useState(initial.ownerId);
  // Prepared-by display override (falls back to the owner's name when blank).
  const [preparedBy, setPreparedBy] = useState(initial.preparedBy ?? "");
  const [projectType, setProjectType] = useState<QuoteProjectType>(
    initial.projectType ?? "New Install"
  );
  const [sections, setSections] = useState<QuoteSection[]>(initial.sections ?? []);
  // Seed from the quote's saved terms when present (existing quotes), else from
  // the selected entity's default (new quotes). NewQuotePageClient already sets
  // initial.terms to the default entity's value, so the fallback below mainly
  // guards the legacy /quotes/[id] path and any quote without terms.
  const [terms, setTerms] = useState<string>(
    initial.terms ??
      termsByTemplate[initial.templateSlug ?? DEFAULT_QUOTE_TEMPLATE_SLUG] ??
      termsByTemplate.integrated_solutions
  );
  const [internalNotes, setInternalNotes] = useState<string>(
    initial.internalNotes ?? ""
  );
  const [discount, setDiscount] = useState<number>(initial.discount ?? 0);
  const [discountType, setDiscountType] = useState<"pct" | "amount">(
    initial.discountType ?? "pct"
  );
  const [presetSection, setPresetSection] = useState<string>(SECTION_PRESETS[0]);

  // Chunk F additions — document style + schedules manager state.
  // Initial themeSlug honours the last-used theme from localStorage if the
  // quote draft doesn't already carry one (so a fresh "New Quote" reopens
  // with the operator's most-recent pick).
  const [templateSlug, setTemplateSlug] = useState<QuoteTemplateSlug>(
    initial.templateSlug ?? DEFAULT_QUOTE_TEMPLATE_SLUG
  );
  const [themeSlug, setThemeSlug] = useState<QuoteThemeSlug>(() => {
    if (initial.themeSlug) return initial.themeSlug;
    const last = readLastUsedThemeSlug();
    return last ?? DEFAULT_QUOTE_THEME_SLUG;
  });
  const [showUnitPrice, setShowUnitPrice] = useState<boolean>(
    initial.showUnitPrice ?? false
  );
  const [showVendor, setShowVendor] = useState<boolean>(
    initial.showVendor ?? false
  );
  const [showSku, setShowSku] = useState<boolean>(initial.showSku ?? false);
  const [showUpc, setShowUpc] = useState<boolean>(initial.showUpc ?? false);
  const [showMasterPart, setShowMasterPart] = useState<boolean>(
    initial.showMasterPart ?? false
  );
  const [showName, setShowName] = useState<boolean>(
    initial.showName ?? true
  );
  const [showDescription, setShowDescription] = useState<boolean>(
    initial.showDescription ?? true
  );
  const [schedules, setSchedules] = useState<QuoteScheduleInstance[]>(
    initial.schedules ?? createDefaultSchedules()
  );

  // QD-2 Phase 5c — ephemeral cache of rendered drawing-PDF pages, keyed by
  // Storage path. NOT persisted (data URLs are 1–3 MB each; would blow the
  // ~5 MB localStorage cap). Re-derived on mount from the schedule's pdfPath.
  const [drawingsImagesByPath, setDrawingsImagesByPath] = useState<
    Record<string, string[]>
  >({});
  const [drawingsLoadingPaths, setDrawingsLoadingPaths] = useState<Set<string>>(
    new Set()
  );

  const handleThemeChange = (slug: QuoteThemeSlug) => {
    setThemeSlug(slug);
    writeLastUsedThemeSlug(slug);
  };

  // G2: switching entity (template) re-seeds the Terms — but ONLY when the
  // current terms are an unedited default (or empty). If the user has
  // customized the terms, they are preserved across the switch.
  const handleTemplateChange = (next: QuoteTemplateSlug) => {
    const prev = templateSlug;
    setTemplateSlug(next);
    // G2: swap the terms when they are still an unedited default (or empty).
    const knownDefaults = new Set([
      termsByTemplate.integrated_solutions,
      termsByTemplate.guardian,
      DEFAULT_TERMS,
      DEFAULT_TERMS_GUARDIAN,
      "",
    ]);
    const current = terms ?? "";
    if (knownDefaults.has(current) || knownDefaults.has(current.trim())) {
      setTerms(termsByTemplate[next]);
    }

    // GF-5: switching TO Guardian auto-assembles its four sections — but only
    // when none are already present, so a deliberately-removed section is not
    // forced back on a later switch. Never duplicates; never removes anything
    // when switching away (QuoteDocument entity-scopes the render instead).
    if (next === "guardian") {
      const hasGuardianSection = schedules.some((s) =>
        GUARDIAN_ONLY_KINDS.includes(s.kind)
      );
      if (!hasGuardianSection) {
        let insertAt = schedules.findIndex((s) => s.kind === "agreement");
        if (insertAt === -1)
          insertAt = schedules.findIndex((s) => s.kind === "acceptance");
        if (insertAt === -1) insertAt = schedules.length;
        setSchedules([
          ...schedules.slice(0, insertAt),
          ...createGuardianDefaultSchedules(),
          ...schedules.slice(insertAt),
        ]);
      }
    } else if (next !== prev) {
      // FIX-BATCH-N (CHANGE 3): switching to a NON-Guardian template — drop any
      // Guardian-only schedule kinds (monitoring/dispatch/keyholders/pad) that
      // were added, so the builder data matches the new entity. Kind-based only
      // (no content scanning); a same-template re-select is a no-op (next!==prev).
      const removed = schedules.filter((s) =>
        GUARDIAN_ONLY_KINDS.includes(s.kind)
      );
      if (removed.length > 0) {
        setSchedules(
          schedules.filter((s) => !GUARDIAN_ONLY_KINDS.includes(s.kind))
        );
        toast.info(
          `Removed ${removed.length} Guardian-only schedule${
            removed.length === 1 ? "" : "s"
          } not available in the ${getQuoteTemplate(next).displayName} template`
        );
      }
    }
  };

  const ro = useReadOnly(status);
  const { role } = useRole();
  const isAdmin = role === "Admin";
  // SEC-1 — the per-line cost & margin columns are gated on quotes:viewMargin,
  // mirroring the TotalsBar margin summary. The server also nulls these fields
  // for callers without the flag (defence in depth); a redacted caller edits the
  // selling price only, and upsertQuoteAction preserves the real cost on save.
  const showCost = hasPermission(role, "quotes", "viewMargin");

  // INV-FIX-1 — the stock planner. Plans run ONLY on an explicit user action
  // (adding a part, changing an auto-planned line's quantity, choosing lots) —
  // never on load — so an existing quote's recorded costs are never recomputed.
  const sectionsRef = useRef<QuoteSection[]>([]);
  sectionsRef.current = sections;
  const lineIsCommitted = (it: BuilderLineItem) =>
    !!it.committedStockId || (it.committedDraws?.length ?? 0) > 0;
  const reservedExcept = (lineId: string): Map<string, number> => {
    const m = new Map<string, number>();
    for (const sec of sectionsRef.current) {
      for (const it of sec.items) {
        if (it.id === lineId) continue;
        for (const d of remainingDraws(it.stockDraws, it.committedDraws)) {
          m.set(d.stockId, (m.get(d.stockId) ?? 0) + d.qty);
        }
      }
    }
    return m;
  };
  const updateLine = (lineId: string, fn: (it: BuilderLineItem) => BuilderLineItem) =>
    setSections((prev) =>
      prev.map((sec) => ({ ...sec, items: sec.items.map((it) => (it.id === lineId ? fn(it) : it)) }))
    );
  const stockPlan: StockPlanApi = {
    canPlan: showCost,
    reservedExcept,
    replan: (line, mode) => {
      if (!showCost || line.type !== "product" || !line.productId || lineIsCommitted(line)) return;
      const product = catalogProducts.find((cp) => cp.id === line.productId);
      const qty = line.qty;
      void planStockDrawsAction({
        productId: line.productId,
        qty,
        reserved: Object.fromEntries(reservedExcept(line.id)),
      }).then((res) => {
        if (!res.ok) return; // no plan possible → the line keeps its labelled estimate
        const pricing =
          mode === "hold"
            ? "hold"
            : product?.quoteDefaultMargin == null && (product?.price ?? 0) > 0
              ? "add_fixed"
              : "add_tier";
        updateLine(line.id, (it) =>
          // Ignore a stale answer if the quantity changed again meanwhile.
          it.qty !== qty || lineIsCommitted(it)
            ? it
            : applyDrawsToLine(it, {
                draws: res.data.draws,
                source: "auto",
                catalogCost: product?.cost ?? null,
                pricing,
              })
        );
      });
    },
    applyManual: (lineId: string, draws: StockDraw[], source: StockSource | null) => {
      updateLine(lineId, (it) => {
        if (lineIsCommitted(it)) return it;
        const product = catalogProducts.find((cp) => cp.id === it.productId);
        return applyDrawsToLine(it, { draws, source, catalogCost: product?.cost ?? null, pricing: "hold" });
      });
    },
  };
  // APPROVAL-REOPEN + POLISH-2: admin-only reopen. From Sent / Approved /
  // Revision it reverts to Draft (re-enters the edit + re-approval loop); from
  // Closed it reopens to Sent so a closed deal is never terminal-locked.
  const canReopen =
    isAdmin &&
    (status === "Sent" ||
      status === "Approved" ||
      status === "Revision" ||
      status === "Closed");

  // QB-FIX-1 #5: do NOT auto-select a site. When the client changes, only
  // CLEAR a now-stale site (one that doesn't belong to the new client) so the
  // user must explicitly pick a site from the list — no pre-selected default.
  useEffect(() => {
    if (!clientId) return;
    const valid = sitesForClient(clientId).map((s) => s.id);
    if (siteId && !valid.includes(siteId)) {
      setSiteId("");
    }
    // sitesForClient is a stable closure over sitesByClientOverride; depending
    // on the override (not the function ref) avoids infinite re-runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, siteId, sitesByClientOverride]);

  // PROJ2-5 — load the projects on the current site (for the intended-target
  // chooser), and reset the target to "new project" whenever the user CHANGES
  // the site (a change_order target only makes sense on its own site). The first
  // run is skipped so an edited quote keeps its persisted target on load.
  useEffect(() => {
    if (siteInitRef.current) {
      siteInitRef.current = false;
    } else {
      // Only a change order is tied to a site's project; a service-contract or
      // new-project intent survives a site change (RECUR-2).
      setIntendedTargetKind((k) => (k === "change_order" ? "new_project" : k));
      setIntendedTargetProjectId("");
    }
    if (!siteId) {
      setSiteProjects([]);
      return;
    }
    let active = true;
    listProjectsForSiteAction(siteId)
      .then((ps) => {
        if (active) setSiteProjects(isRefusal(ps) ? [] : ps);
      })
      .catch(() => {
        if (active) setSiteProjects([]);
      });
    return () => {
      active = false;
    };
  }, [siteId]);

  // QD-2 Phase 5c — render any drawings schedule's uploaded PDF to images.
  // Watches `schedules`; renders each pdfPath once (skips cached + in-flight).
  useEffect(() => {
    const drawingsSchedules = schedules.filter(
      (s): s is DrawingsScheduleInstance => s.kind === "drawings"
    );
    const toRender = drawingsSchedules.filter(
      (s) =>
        s.pdfPath &&
        !drawingsImagesByPath[s.pdfPath] &&
        !drawingsLoadingPaths.has(s.pdfPath)
    );
    if (toRender.length === 0) return;

    toRender.forEach(async (schedule) => {
      const path = schedule.pdfPath!;
      setDrawingsLoadingPaths((prev) => new Set(prev).add(path));
      try {
        const { getSignedDrawingsUrl } = await import("@/lib/api/drawings");
        const { renderPdfToImages } = await import(
          "@/lib/quote-drawings-render"
        );
        const signedUrl = await getSignedDrawingsUrl(path, initial.id);
        const images = await renderPdfToImages(signedUrl);
        setDrawingsImagesByPath((prev) => ({ ...prev, [path]: images }));
      } catch (e) {
        console.error("[Drawings] Failed to render PDF:", e);
        toast.error(
          e instanceof Error ? e.message : "Failed to load drawings"
        );
      } finally {
        setDrawingsLoadingPaths((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }
    });
    // drawingsImagesByPath / drawingsLoadingPaths are read as latest-snapshot
    // guards; keying only on `schedules` is intentional (avoids re-run loops).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedules]);

  const client = clients.find((c) => c.id === clientId);
  const site = allSites.find((s) => s.id === siteId);
  const owner = users.find((u) => u.id === ownerId);

  // QB-FIX-1 #6: assemble the live PDF-preview inputs into one memoized object,
  // then hand a debounced copy to the (memoized) PdfPreviewPane. Form inputs
  // keep their own state and update instantly; the expensive @react-pdf
  // re-layout only runs ~350ms after the user stops typing. The SAVE path uses
  // the live state below — debouncing affects the preview only, never output.
  const previewProps = useMemo(
    () => ({
      number,
      name,
      // 0088 — the PDF shows the editable quote date (fallback to createdAt for
      // legacy quotes). This is the `createdAt` prop the document renders as
      // "dated …".
      createdAt: quoteDate || initial.createdAt,
      validUntil,
      paymentTerms,
      projectType,
      client,
      site,
      owner,
      preparedBy: preparedBy.trim() || undefined,
      sections,
      taxRatePct,
      discount,
      discountType,
      terms,
      themeSlug,
      templateSlug,
      schedules,
      showUnitPrice,
      showVendor,
      showSku,
      showUpc,
      showMasterPart,
      showName,
      showDescription,
      drawingsImagesByPath,
      recurringTerms: intendedTargetKind === "service_contract" ? serviceContract : null,
    }),
    [
      number,
      name,
      quoteDate,
      initial.createdAt,
      validUntil,
      paymentTerms,
      projectType,
      client,
      site,
      owner,
      preparedBy,
      sections,
      taxRatePct,
      discount,
      discountType,
      terms,
      themeSlug,
      templateSlug,
      schedules,
      showUnitPrice,
      showVendor,
      showSku,
      showUpc,
      showMasterPart,
      showName,
      showDescription,
      drawingsImagesByPath,
      intendedTargetKind,
      serviceContract,
    ]
  );
  const deferredPreviewProps = useDebouncedValue(previewProps, 350);

  const owners = useMemo(
    () =>
      ownerOverride
        ? // Path-1 patch: server-side already resolved the current user; the
          // owner dropdown shows only them. Multi-user owner selection
          // returns with Quotes v1.
          [ownerOverride]
        : MOCK_USERS.filter(
            (u) =>
              u.role === "SalesRep" ||
              u.role === "ProjectManager" ||
              u.role === "Admin"
          ),
    [ownerOverride]
  );

  const updateSection = (next: QuoteSection) =>
    setSections((prev) =>
      prev.map((s) => (s.id === next.id ? next : s))
    );

  const addSection = (suggestedName: string) => {
    const name = suggestedName.trim() || "New section";
    setSections((prev) => [
      ...prev,
      { id: newId("sec"), name, items: [emptyLineItem()] },
    ]);
  };

  const removeSection = (id: string) =>
    setSections((prev) => prev.filter((s) => s.id !== id));

  const moveSection = (id: string, dir: "up" | "down") => {
    setSections((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      if (idx < 0) return prev;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      return next;
    });
  };

  const moveItemToSection = (itemId: string, targetSectionId: string) => {
    setSections((prev) => {
      let moving: BuilderLineItem | undefined;
      const stripped = prev.map((s) => {
        const found = s.items.find((it) => it.id === itemId);
        if (found) {
          moving = found;
          return { ...s, items: s.items.filter((it) => it.id !== itemId) };
        }
        return s;
      });
      if (!moving) return prev;
      const item = moving;
      return stripped.map((s) =>
        s.id === targetSectionId ? { ...s, items: [...s.items, item] } : s
      );
    });
  };

  const addProductFromPalette = (sectionId: string, p: Product) => {
    // PART-FORM-2: resolve the part's quote default — margin tier → fixed price
    // (list_price) → blank. Tier mode uses the line's margin model; fixed mode
    // sets the exact price (and back-derives the displayed margin); none starts
    // at $0 so the user prices it on the quote.
    // SEC-1: cost is null for a caller without margin visibility (the catalog read
    // redacts it). The line then carries 0 cost locally; the gated upsert action
    // re-derives / preserves the real cost server-side on save, so nothing is lost.
    const cost = p.cost ?? 0;
    let margin = 0;
    let unitPrice = 0;
    if (p.quoteDefaultMargin != null) {
      margin = p.quoteDefaultMargin;
      unitPrice =
        margin >= 100 ? cost : round2(cost / (1 - margin / 100));
    } else if (p.price > 0) {
      unitPrice = p.price;
      margin = cost > 0 ? round2((1 - cost / p.price) * 100) : 0;
    }

    // INV-FIX-1 — the new line starts on the catalog figure (labelled as an
    // estimate) and is planned oldest-first from real stock right after.
    const newLineId = newId("li");
    queueMicrotask(() => {
      const line = sectionsRef.current.flatMap((sec) => sec.items).find((it) => it.id === newLineId);
      if (line) stockPlan.replan(line, "add");
    });
    setSections((prev) =>
      prev.map((s) =>
        s.id === sectionId
          ? {
              ...s,
              items: [
                ...s.items,
                {
                  id: newLineId,
                  costSource: "catalog_estimate" as const,
                  type: "product" as const,
                  productId: p.id,
                  vendor: p.vendor,
                  sku: p.sku,
                  // CAT-2: snapshot part identifiers from the product at add-time.
                  upc: p.upc,
                  masterPartNumber: p.masterPartNumber,
                  name: p.name,
                  description: "",
                  classification: "Materials",
                  qty: 1,
                  unitCost: cost,
                  margin,
                  unitPrice,
                },
              ],
            }
          : s
      )
    );
    toast.success(`Added ${p.sku}`);
  };

  // D-2: after a USER adds a part, offer its companion add-ons. Resolves
  // part-kind add-on refs (UUIDs) to catalog Products (skipping deleted/
  // unresolvable ones), collects text reminders, and opens the prompt only when
  // something remains. Never called for companion adds → no cascade/recursion.
  const maybeOfferAddons = (sectionId: string, p: Product) => {
    if (!p.notifyAddons || !p.addons || p.addons.length === 0) return;

    const byId = new Map(catalogProducts.map((cp) => [cp.id, cp]));
    const section = sections.find((s) => s.id === sectionId);
    const presentIds = new Set(
      (section?.items ?? [])
        .filter((it) => it.type === "product" && it.productId)
        .map((it) => it.productId as string)
    );

    const parts: AddonPromptData["parts"] = [];
    const texts: string[] = [];
    const seen = new Set<string>();
    for (const entry of p.addons) {
      if (entry.kind === "text") {
        if (entry.value.trim()) texts.push(entry.value);
        continue;
      }
      // part-kind: resolve UUID → catalog product, skip unresolved + dupes.
      const prod = byId.get(entry.value);
      if (!prod || seen.has(prod.id)) continue;
      seen.add(prod.id);
      parts.push({ product: prod, alreadyInSection: presentIds.has(prod.id) });
    }

    if (parts.length === 0 && texts.length === 0) return;
    setAddonPrompt({ sectionId, productName: p.name, parts, texts });
  };

  // Insert the user-selected companions into the SAME section. Routes through
  // addProductFromPalette (NOT maybeOfferAddons) so companions never re-prompt.
  const confirmAddons = (sectionId: string, products: Product[]) => {
    for (const prod of products) addProductFromPalette(sectionId, prod);
    setAddonPrompt(null);
  };

  const persist = (
    nextStatus: QuoteStatus = status,
    sectionsOverride?: QuoteSection[]
  ): Quote => {
    const secs = sectionsOverride ?? sections;
    const totals = computeQuoteTotals(secs, taxRatePct / 100, discount, discountType);
    const out: Quote = {
      id: initial.id,
      number,
      name,
      clientId,
      siteId,
      projectId: initial.projectId,
      projectType,
      // PROJ2-5 — carry the intended conversion target; only a change_order keeps
      // a project id (matches the 0086 shape CHECK + saveQuoteAction validation).
      intendedTargetKind,
      intendedTargetProjectId:
        intendedTargetKind === "change_order"
          ? intendedTargetProjectId || undefined
          : undefined,
      // RECUR-2 — agreement terms (inert unless kind = service_contract). The
      // contract link is server-owned; carry it through untouched.
      serviceContract,
      contractId: initial.contractId,
      preparedBy: preparedBy.trim() || undefined,
      status: nextStatus,
      createdAt: initial.createdAt,
      quoteDate,
      expiresAt: validUntil,
      ownerId,
      paymentTerms,
      taxRate: taxRatePct / 100,
      sections: secs,
      items: secs.flatMap((s) =>
        s.items
          .filter((it) => it.type === "product" && it.productId)
          .map((it) => ({
            productId: it.productId!,
            qty: it.qty,
            unitPrice: it.unitPrice,
          }))
      ),
      terms,
      internalNotes,
      discount,
      discountType,
      subtotal: totals.sellingPriceSubtotal,
      tax: totals.taxAmount,
      total: totals.sellingPriceTotal,
      // Chunk F additions — operator-controlled document style + schedules.
      themeSlug,
      templateSlug,
      showUnitPrice,
      showVendor,
      showSku,
      showUpc,
      showMasterPart,
      showName,
      showDescription,
      schedules,
      // REJECT — preserve rejection metadata across normal saves.
      rejectionReason: rejection.reason || undefined,
      rejectionSource: rejection.source,
      rejectedAt: rejection.rejectedAt,
      rejectedByUser: rejection.rejectedByUser,
      // POLISH-2 — preserve closing metadata across normal saves.
      closingReason: closing.reason || undefined,
      closedAt: closing.closedAt,
      closedByUser: closing.closedByUser,
    };
    return out;
  };

  // POLISH-2 — debounced autosave for Drafts so in-progress work is never lost.
  // Fires ~2s after edits stop, once a Draft has a real client and at least one
  // line item (or a name). Dedupes on a content signature so an idle quote is
  // not re-written; skipped when read-only or past Draft (explicit actions own
  // those transitions). quote-store persists to the DB, so the autosaved Draft
  // shows up in /quotes on next load even if the tab was closed.
  // SCOPE-1 — a non-admin can only save a quote on a site assigned to them, so
  // autosave waits for a site rather than firing a save the server must refuse.
  const draftForAutosave =
    status === "Draft" &&
    !ro.readOnly &&
    !!clientId &&
    (isAdmin || !!siteId) &&
    (sections.some((s) => s.items.length > 0) || !!name.trim())
      ? persist("Draft")
      : null;
  const autosaveSig = draftForAutosave ? JSON.stringify(draftForAutosave) : "";
  // On mount, seed the baseline for an EXISTING draft so simply opening it
  // (with no edits) doesn't trigger a redundant save/audit event. A NEW quote
  // keeps the empty baseline so its first real content autosaves.
  useEffect(() => {
    if (!isNew) lastSavedSigRef.current = JSON.stringify(persist(initial.status));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!draftForAutosave || !autosaveSig) return;
    if (autosaveSig === lastSavedSigRef.current) return;
    const t = setTimeout(() => {
      lastSavedSigRef.current = autosaveSig;
      upsertQuote(draftForAutosave);
      setLastSavedAt(Date.now());
    }, 2000);
    return () => clearTimeout(t);
    // draftForAutosave is the snapshot matching autosaveSig for this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosaveSig]);

  const savedLabel = lastSavedAt
    ? `Saved ${new Date(lastSavedAt).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })}`
    : null;

  const handleSaveDraft = () => {
    if (ro.readOnly) return;
    setSaving(true);
    const next = persist();
    upsertQuote(next);
    // Keep the autosave from immediately re-writing the identical snapshot.
    lastSavedSigRef.current = JSON.stringify(next);
    setLastSavedAt(Date.now());
    setTimeout(() => {
      setSaving(false);
      toast.success(`${number} saved`, {
        description: `Status: ${next.status}. Total ${formatBrief(next.total)}.`,
      });
      if (isNew) router.push(`/quotes/${next.id}`);
    }, 250);
  };

  // QUOTES-5 — "Send for Approval" now mirrors the list's hardened path.
  // Previously this wrote status="Sent" directly via the fire-and-forget store
  // upsert, with NO client/site validation, bypassing sendQuoteAction entirely
  // (that hole flipped a draft to Sent by accident). Now we validate up front,
  // durably persist any unsaved edits as a Draft FIRST (awaited, so the server
  // re-reads the latest content), then route the transition through the
  // validated sendQuoteAction.
  const handleSend = async () => {
    if (ro.readOnly || status !== "Draft") return;

    if (!clientId || !siteId) {
      toast.error("Cannot send this quote", {
        description: "Add a client and site before sending.",
      });
      return;
    }

    // Persist current form state as a Draft first — awaited directly (the
    // quote-store upsert is fire-and-forget) so sendQuoteAction reads fresh data.
    const draftSnapshot = persist("Draft");
    const saveRes = await upsertQuoteAction(draftSnapshot);
    if (!saveRes.ok) {
      toast.error("Couldn't save before sending", { description: saveRes.error });
      return;
    }

    try {
      const res = await sendQuoteAction(initial.id);
      if (!res.ok) {
        toast.error("Cannot send", { description: res.error });
        return;
      }
      upsertQuote(res.data); // sync the store cache to the Sent quote
      setStatus("Sent");
      toast.success(`${number} sent for approval`, {
        description: "Status updated to Sent.",
      });
    } catch (err) {
      toast.error("Send failed", { description: (err as Error).message });
    }
  };

  // F-3a: Sent -> Approved. Mirrors handleSend; gated in the header by the
  // quotes:approve permission. No stock changes here (decrement is F-3b).
  const handleApprove = () => {
    if (status !== "Sent") return;
    const next = persist("Approved");
    upsertQuote(next);
    setStatus("Approved");
    toast.success(`${number} approved`, {
      description: "Status moved to Approved — ready to convert.",
    });
  };

  // POLISH-2 (was REJECT) — open the "Move to Revision" reason+source dialog.
  // Available from Sent/Approved to any editor (gated in the header). Resets the
  // draft fields each open.
  const openReject = () => {
    if (status !== "Sent" && status !== "Approved") return;
    setRejectReasonDraft("");
    setRejectSourceDraft("Client");
    setRejectOpen(true);
  };

  // POLISH-2 — confirm "Move to Revision": reason is REQUIRED. Stamps who/when,
  // sets status = Revision, and persists the metadata in the quote jsonb. The
  // storage fields (rejection*) are unchanged — only the display reads
  // "Revision".
  const confirmReject = () => {
    const reason = rejectReasonDraft.trim();
    if (!reason) return;
    const rejectedAt = new Date().toISOString();
    const rejectedByUser = authUser?.name;
    const nextRejection = {
      reason,
      source: rejectSourceDraft,
      rejectedAt,
      rejectedByUser,
    };
    const base = persist("Revision");
    const next: Quote = {
      ...base,
      rejectionReason: reason,
      rejectionSource: rejectSourceDraft,
      rejectedAt,
      rejectedByUser,
    };
    upsertQuote(next);
    setStatus("Revision");
    setRejection(nextRejection);
    setRejectOpen(false);
    toast.success(`${number} sent for revision`, {
      description: `Source: ${rejectSourceDraft}.`,
    });
  };

  // POLISH-2 — "Close quote": admin-only, from Sent/Approved/Revision. The
  // closing reason is OPTIONAL. Stamps who/when and persists to the jsonb.
  const openClose = () => {
    if (status !== "Sent" && status !== "Approved" && status !== "Revision")
      return;
    setCloseReasonDraft("");
    setCloseOpen(true);
  };

  const confirmClose = () => {
    const reason = closeReasonDraft.trim();
    const closedAt = new Date().toISOString();
    const closedByUser = authUser?.name;
    const nextClosing = { reason, closedAt, closedByUser };
    const base = persist("Closed");
    const next: Quote = {
      ...base,
      closingReason: reason || undefined,
      closedAt,
      closedByUser,
    };
    upsertQuote(next);
    setStatus("Closed");
    setClosing(nextClosing);
    setCloseOpen(false);
    toast.success(`${number} closed`);
  };

  // Chunk 3a / APPROVAL-REOPEN + POLISH-2: Admin-only reopen. From Sent /
  // Approved / Revision → Draft (editable by all roles again; must be
  // re-approved). From Closed → Sent (a closed deal is never terminal-locked).
  // Forward-only re: stock — committed units are NOT returned.
  const handleReopen = () => {
    if (!canReopen) return;
    const toClosedReopen = status === "Closed";
    const confirmMsg = toClosedReopen
      ? "Reopen this closed quote back to Sent?"
      : "Move this quote back to Draft? It will be editable by all roles and must be re-approved before it's ready to send. This does not return any committed stock.";
    if (!window.confirm(confirmMsg)) return;
    const nextStatus: QuoteStatus = toClosedReopen ? "Sent" : "Draft";
    const next = persist(nextStatus);
    upsertQuote(next);
    setStatus(nextStatus);
    toast.success(`${number} reopened — back to ${nextStatus}`);
  };

  const handlePreview = () => {
    const target = document.getElementById("pdf-preview-pane");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // F-3b: commit (consume) stock for pinned, not-yet-committed product lines.
  // Only lines whose id is in `lineIds` are considered. Each successful commit
  // stamps committedStockId on the line (idempotent — committed lines are
  // skipped). Re-saves the quote so the marker persists, toasts a summary, and
  // returns the updated sections so callers (handleConvert) can persist in one
  // flow. Never re-commits; never over-consumes (the API aborts a short line).
  const commitLines = async (
    lineIds: string[],
    nextStatus: QuoteStatus = status
  ): Promise<QuoteSection[]> => {
    const targets = new Set(lineIds);
    let committed = 0;
    const errors: string[] = [];
    const committedFor: Record<string, string> = {}; // lineId -> stockUnitId
    // INV-2: lineId -> serial number captured from the committed unit (serialized
    // parts only). Snapshotted onto the line so it renders on the quote/PDF.
    const serialFor: Record<string, string> = {};

    // INV-FIX-1 — multi-lot lines: lineId -> the draws that actually committed.
    const drawsCommittedFor: Record<string, CommittedDraw[]> = {};
    for (const sec of sections) {
      for (const it of sec.items) {
        if (!targets.has(it.id)) continue;
        if (it.type === "product" && it.productId && (it.stockDraws?.length ?? 0) > 0) {
          const todo = remainingDraws(it.stockDraws, it.committedDraws);
          if (todo.length === 0) continue;
          const res = await commitStockDrawsAction({
            productId: it.productId,
            ref: number,
            draws: todo.map((d) => ({ stockId: d.stockId, qty: d.qty })),
          });
          if (!res.ok) {
            errors.push(`${it.sku ?? it.name}: ${res.error}`);
            continue;
          }
          if (res.data.committed.length > 0) {
            committed++;
            drawsCommittedFor[it.id] = [...(it.committedDraws ?? []), ...res.data.committed];
          }
          if (res.data.error) errors.push(`${it.sku ?? it.name}: ${res.data.error}`);
          continue;
        }
        if (it.type !== "product" || !it.stockUnitId || it.committedStockId)
          continue;
        const res = await commitStockUnitAction(
          it.stockUnitId,
          it.productId!,
          it.qty,
          number
        );
        if (res.ok) {
          committed++;
          committedFor[it.id] = it.stockUnitId;
          if (res.data.serialNumber) serialFor[it.id] = res.data.serialNumber;
        } else {
          errors.push(`${it.sku ?? it.name}: ${res.error}`);
        }
      }
    }

    // Apply committedStockId (+ serial snapshot) markers to the sections.
    const updated = sections.map((sec) => ({
      ...sec,
      items: sec.items.map((it) =>
        drawsCommittedFor[it.id]
          ? {
              ...it,
              committedDraws: drawsCommittedFor[it.id],
              // Serialized draws: snapshot the committed serial(s) for the quote/PDF.
              ...(drawsCommittedFor[it.id].some((c) => c.serialNumber)
                ? {
                    serialNumber: drawsCommittedFor[it.id]
                      .map((c) => c.serialNumber)
                      .filter(Boolean)
                      .join(", "),
                  }
                : {}),
            }
          : committedFor[it.id]
          ? {
              ...it,
              committedStockId: committedFor[it.id],
              ...(serialFor[it.id] ? { serialNumber: serialFor[it.id] } : {}),
            }
          : it
      ),
    }));

    if (committed > 0) {
      setSections(updated);
      upsertQuote(persist(nextStatus, updated));
    }

    if (committed > 0 || errors.length > 0) {
      const parts: string[] = [];
      if (committed > 0) parts.push(`Committed ${committed} line${committed === 1 ? "" : "s"}`);
      if (errors.length > 0) parts.push(`${errors.length} skipped`);
      if (errors.length > 0) {
        toast.warning(parts.join("; "), { description: errors[0] });
      } else {
        toast.success(parts.join("; "));
      }
    }

    return updated;
  };

  // All pinned, not-yet-committed product line ids across the quote.
  const pinnedUncommittedLineIds = (): string[] =>
    sections.flatMap((s) =>
      s.items
        .filter(
          (it) =>
            it.type === "product" &&
            ((it.stockUnitId && !it.committedStockId) ||
              remainingDraws(it.stockDraws, it.committedDraws).length > 0)
        )
        .map((it) => it.id)
    );

  // PROJ-2: Convert now opens a New-vs-Existing dialog. Open it and fetch the
  // eligible merge targets (same client + same opco) for Mode B.
  const handleConvert = async () => {
    // RECUR-2 — a service-contract quote converts into a contract. The dialog
    // loads the server's verdict and explains any blocker (not accepted, already
    // converted, …), so it opens whatever the status.
    if (intendedTargetKind === "service_contract") {
      setContractConvertOpen(true);
      return;
    }
    if (status !== "Approved") return;
    // PROJ2-5 — pre-select the dialog from the quote's intended target.
    const wantExisting =
      intendedTargetKind === "change_order" && !!intendedTargetProjectId;
    setConvertMode(wantExisting ? "existing" : "new");
    setMergeProjectId(wantExisting ? intendedTargetProjectId : "");
    setMergeCandidates([]);
    setConvertOpen(true);
    if (clientId) {
      // PROJ2-5 — a change order belongs on the SAME site as its project. Filter
      // the client+opco candidates down to those on this quote's site (a
      // cross-site merge is almost always a mistake). Falls back to client+opco
      // when the quote has no site yet.
      const [clientRes, siteRes] = await Promise.all([
        listProjectsForClientAction(clientId, templateSlug),
        siteId ? listProjectsForSiteAction(siteId) : Promise.resolve([]),
      ]);
      // Without Projects access these are refused: no candidates to offer.
      const clientCands = isRefusal(clientRes) ? [] : clientRes;
      const siteCands = isRefusal(siteRes) ? [] : siteRes;
      const onSite = new Set(siteCands.map((p) => p.id));
      setMergeCandidates(
        siteId ? clientCands.filter((p) => onSite.has(p.id)) : clientCands
      );
    }
  };

  // PROJ-2: run the chosen conversion. KEEP the stock-commit; create/merge the
  // project BEFORE flipping the quote so a failure leaves it Approved.
  const confirmConvert = async () => {
    if (status !== "Approved") return;
    if (convertMode === "existing" && !mergeProjectId) return;
    setConverting(true);
    try {
      const committedSections = await commitLines(
        pinnedUncommittedLineIds(),
        "Converted"
      );
      const converted = persist("Converted", committedSections);
      const res =
        convertMode === "existing"
          ? await mergeQuoteIntoProjectAction(converted, mergeProjectId)
          : await createProjectFromQuoteAction(converted);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      converted.projectId = res.data.id;
      upsertQuote(converted);
      setStatus("Converted");
      setConvertOpen(false);
      toast.success(
        convertMode === "existing"
          ? `Added to ${res.data.project_number} as a change order`
          : `Converted to ${res.data.project_number}`,
        { description: "Quote is now read-only." }
      );
      router.push(`/projects/${res.data.id}`);
    } finally {
      setConverting(false);
    }
  };

  // Editable header — quote number. Persists immediately for saved quotes; a new
  // (unsaved) quote keeps the change local and lets autosave carry it. Duplicate
  // numbers surface a confirm dialog before the forced write.
  const handleNumberChange = async (
    next: string,
    force = false,
    prevOverride?: string
  ) => {
    const prev = prevOverride ?? number;
    setNumber(next); // optimistic
    if (isNew) return; // no persisted row yet — first save writes it
    const res = await updateQuoteNumberAction({
      quoteId: initial.id,
      newNumber: next,
      force,
    });
    if (res.ok) {
      setDupNumberPrompt(null);
      return;
    }
    if (res.error === "duplicate_exists" && res.existing_quote_id) {
      setDupNumberPrompt({ number: next, existingId: res.existing_quote_id, prev });
      return; // keep the optimistic value; the dialog resolves it
    }
    setNumber(prev); // invalid_format / forbidden / other → revert
    toast.error(
      res.error === "invalid_format"
        ? "That quote number format isn't allowed."
        : `Couldn't update the number: ${res.error}`
    );
  };
  const confirmDuplicateNumber = () => {
    if (dupNumberPrompt) {
      void handleNumberChange(dupNumberPrompt.number, true, dupNumberPrompt.prev);
    }
  };
  const cancelDuplicateNumber = () => {
    if (dupNumberPrompt) setNumber(dupNumberPrompt.prev);
    setDupNumberPrompt(null);
  };

  // Editable header — quote date (the date shown on the PDF).
  const handleDateChange = async (next: string) => {
    const prev = quoteDate;
    setQuoteDate(next); // optimistic
    if (isNew) return;
    const res = await updateQuoteDateAction({ quoteId: initial.id, newDate: next });
    if (!res.ok) {
      setQuoteDate(prev);
      toast.error(`Couldn't update the date: ${res.error}`);
    }
  };

  // Duplicate this quote into a fresh Draft, then open the new quote.
  const handleDuplicate = async () => {
    setDuplicating(true);
    const res = await duplicateQuoteAction(initial.id);
    setDuplicating(false);
    setDupConfirmOpen(false);
    if (!res.ok) {
      toast.error(`Couldn't duplicate: ${res.error}`);
      return;
    }
    toast.success("Duplicate created");
    router.push(`/quotes/${res.newQuoteId}`);
  };

  return (
    <CatalogProductsContext.Provider value={catalogProducts}>
    <StockPlanContext.Provider value={stockPlan}>
    <OfferAddonsContext.Provider value={maybeOfferAddons}>
    <div className="space-y-6">
      <BuilderHeader
        number={number}
        status={status}
        saving={saving}
        disabled={ro.readOnly}
        savedLabel={savedLabel}
        hasClient={!!clientId}
        hasSite={!!siteId}
        quoteDate={quoteDate}
        onNumberChange={(n) => handleNumberChange(n)}
        onDateChange={handleDateChange}
        isSaved={!isNew}
        duplicating={duplicating}
        onDuplicate={() => setDupConfirmOpen(true)}
        onSaveDraft={handleSaveDraft}
        onSend={handleSend}
        onApprove={handleApprove}
        onPreview={handlePreview}
        onConvert={handleConvert}
        convertTarget={intendedTargetKind === "service_contract" ? "contract" : "project"}
        onCommitStock={() => setCommitOpen(true)}
        onReopen={handleReopen}
        canReopen={canReopen}
        onRevise={openReject}
        onClose={openClose}
      />

      <CommandPalette
        sections={sections}
        onAddProductToSection={(sectionId, p) => {
          addProductFromPalette(sectionId, p);
          maybeOfferAddons(sectionId, p);
        }}
      />

      <ReadOnlyBanner state={ro} quote={{ ...initial, status, projectId: initial.projectId }} />

      {/* POLISH-2 — revision banner (reason + source + by/at) when in Revision. */}
      {status === "Revision" && (
        <div className="rounded-md border border-orange-300 bg-orange-50 px-4 py-3 text-sm text-orange-900 shadow-sm">
          <p className="font-medium">
            Sent for revision
            {rejection.source ? ` · ${rejection.source}` : ""}
          </p>
          {rejection.reason ? (
            <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed">
              Revision reason: {rejection.reason}
            </p>
          ) : null}
          <p className="mt-1 text-[11px] text-orange-700">
            {rejection.rejectedByUser
              ? `Sent for revision by ${rejection.rejectedByUser}`
              : ""}
            {rejection.rejectedByUser && rejection.rejectedAt ? " · " : ""}
            {rejection.rejectedAt
              ? businessDateTime(rejection.rejectedAt)
              : ""}
          </p>
          <p className="mt-1 text-[11px] text-orange-700">
            An Admin can reopen this quote for editing and re-approval.
          </p>
        </div>
      )}

      {/* POLISH-2 — closed banner (optional reason + by/at) when Closed. */}
      {status === "Closed" && (
        <div className="rounded-md border border-zinc-300 bg-zinc-100 px-4 py-3 text-sm text-zinc-800 shadow-sm">
          <p className="font-medium">Closed</p>
          {closing.reason ? (
            <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed">
              Closing reason: {closing.reason}
            </p>
          ) : null}
          <p className="mt-1 text-[11px] text-zinc-500">
            {closing.closedByUser ? `Closed by ${closing.closedByUser}` : ""}
            {closing.closedByUser && closing.closedAt ? " · " : ""}
            {closing.closedAt
              ? businessDateTime(closing.closedAt)
              : ""}
          </p>
          <p className="mt-1 text-[11px] text-zinc-500">
            An Admin can reopen this quote back to Sent.
          </p>
        </div>
      )}

      {/* POLISH-2 — "Move to Revision": required reason + source dialog. */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-serif">Move to Revision</DialogTitle>
            <DialogDescription>
              Record what the client wants changed. The revision reason is
              required and is stored on the quote.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Revision reason *</Label>
              <Textarea
                rows={3}
                value={rejectReasonDraft}
                onChange={(e) => setRejectReasonDraft(e.target.value)}
                placeholder="e.g. Client wants the camera count reduced and a revised price."
                className="text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Source</Label>
              <Select
                value={rejectSourceDraft}
                onValueChange={(v) =>
                  setRejectSourceDraft((v ?? "Client") as QuoteRejectionSource)
                }
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Client">Client</SelectItem>
                  <SelectItem value="Approver">Approver</SelectItem>
                  <SelectItem value="Other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRejectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!rejectReasonDraft.trim()}
              onClick={confirmReject}
              className="bg-orange-600 text-white hover:bg-orange-700"
            >
              Move to Revision
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* POLISH-2 — "Close quote": OPTIONAL closing-reason dialog. */}
      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-serif">Close quote</DialogTitle>
            <DialogDescription>
              Mark this quote as closed (the deal didn&apos;t proceed). A reason
              is optional. An Admin can reopen it back to Sent later.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs">Closing reason (optional)</Label>
            <Textarea
              rows={3}
              value={closeReasonDraft}
              onChange={(e) => setCloseReasonDraft(e.target.value)}
              placeholder="e.g. Client postponed the project to next fiscal year."
              className="text-xs"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCloseOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={confirmClose}
              className="bg-zinc-700 text-white hover:bg-zinc-800"
            >
              Close quote
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* RECUR-2 — convert a service-contract quote into a service contract. */}
      <ContractConversionDialog
        open={contractConvertOpen}
        onOpenChange={setContractConvertOpen}
        quoteId={initial.id}
        onConverted={(contractId) => {
          setStatus("Converted");
          setContractConvertOpen(false);
          router.push(`/contracts/${contractId}`);
        }}
      />

      {/* PROJ-2 — convert: New project vs. Add to existing (change order). */}
      <Dialog open={convertOpen} onOpenChange={setConvertOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-serif">Convert to project</DialogTitle>
            <DialogDescription>
              Create a new project from this quote, or add it to an existing
              project for the same client and entity as a change order.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {/* PROJ2-5 — reflect the intent captured at creation; the operator
                can still override below. */}
            {intendedTargetKind === "change_order" ? (
              <p className="text-muted-foreground rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px]">
                This quote was marked as a <strong>change order</strong> to an
                existing project on this site — pre-selected below.
              </p>
            ) : (
              <p className="text-muted-foreground rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px]">
                This quote was marked for a <strong>new project</strong> on this
                site. You can still override.
              </p>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="convertMode"
                className="mt-0.5"
                checked={convertMode === "new"}
                onChange={() => setConvertMode("new")}
              />
              <span>
                <span className="font-medium">New project</span>
                <span className="text-muted-foreground block text-xs">
                  Mint a fresh P-number; this quote becomes the original.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="convertMode"
                className="mt-0.5"
                checked={convertMode === "existing"}
                disabled={mergeCandidates.length === 0}
                onChange={() => setConvertMode("existing")}
              />
              <span className="flex-1">
                <span className="font-medium">Add to existing project</span>
                <span className="text-muted-foreground block text-xs">
                  Link as a change order; sections add new cost centers.
                </span>
              </span>
            </label>
            {convertMode === "existing" && (
              <div className="pl-6">
                <Select
                  value={mergeProjectId}
                  onValueChange={(v) => setMergeProjectId(v ?? "")}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue placeholder="Select a project…" />
                  </SelectTrigger>
                  <SelectContent>
                    {mergeCandidates.map((p) => (
                      <SelectItem key={p.id} value={p.id} className="text-xs">
                        {p.project_number} — {p.title || "Untitled"} ({p.status})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {mergeCandidates.length === 0 && (
              <p className="text-muted-foreground pl-6 text-[11px]">
                No existing projects for this client and entity.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConvertOpen(false)}
              disabled={converting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={confirmConvert}
              disabled={
                converting ||
                (convertMode === "existing" && !mergeProjectId)
              }
            >
              {converting
                ? "Converting…"
                : convertMode === "existing"
                  ? "Add to project"
                  : "Create project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="mb-3 flex justify-end">
        <button
          type="button"
          onClick={() => setPreviewCollapsed((c) => !c)}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
        >
          {previewCollapsed ? (
            <>
              <ChevronLeft className="h-4 w-4" />
              Show PDF preview
            </>
          ) : (
            <>
              Hide PDF preview
              <ChevronRight className="h-4 w-4" />
            </>
          )}
        </button>
      </div>

      <div
        className={
          previewCollapsed ? "" : "grid grid-cols-1 gap-6 lg:grid-cols-5"
        }
      >
        <div
          className={
            previewCollapsed
              ? "flex flex-col gap-5"
              : "flex flex-col gap-5 lg:col-span-4"
          }
        >
          <ClientSiteCard
            clients={clients}
            sites={sitesForClient(clientId)}
            clientId={clientId}
            siteId={siteId}
            onClientChange={setClientId}
            onSiteChange={setSiteId}
            disabled={ro.readOnly}
          />

          {/* PROJ2-5 — intended conversion target (after the site is picked). */}
          <ConversionTargetCard
            siteSelected={!!siteId}
            siteProjects={siteProjects}
            kind={intendedTargetKind}
            projectId={intendedTargetProjectId}
            onKindChange={setIntendedTargetKind}
            onProjectChange={setIntendedTargetProjectId}
            disabled={ro.readOnly}
          />

          {/* RECUR-2 — the agreement terms a service-contract quote must carry. */}
          {intendedTargetKind === "service_contract" && (
            <ServiceContractTermsCard
              terms={serviceContract}
              onChange={setServiceContract}
              quote={{ intendedTargetKind, templateSlug, schedules, serviceContract }}
              oneTimeTotal={
                computeQuoteTotals(sections, taxRatePct / 100, discount, discountType).sellingPriceTotal
              }
              disabled={ro.readOnly}
            />
          )}

          <QuoteDetailsCard
            name={name}
            validUntil={validUntil}
            paymentTerms={paymentTerms}
            taxRatePct={taxRatePct}
            ownerId={ownerId}
            projectType={projectType}
            owners={owners}
            preparedBy={preparedBy}
            preparedByFallback={owner?.name ?? ""}
            disabled={ro.readOnly}
            onChange={(patch) => {
              if (patch.name !== undefined) setName(patch.name);
              if (patch.validUntil !== undefined) setValidUntil(patch.validUntil);
              if (patch.paymentTerms !== undefined) setPaymentTerms(patch.paymentTerms);
              if (patch.taxRatePct !== undefined) setTaxRatePct(patch.taxRatePct);
              if (patch.ownerId !== undefined) setOwnerId(patch.ownerId);
              if (patch.projectType !== undefined) setProjectType(patch.projectType);
              if (patch.preparedBy !== undefined) setPreparedBy(patch.preparedBy);
            }}
          />

          <DocumentStyleCard
            templateSlug={templateSlug}
            themeSlug={themeSlug}
            showUnitPrice={showUnitPrice}
            showVendor={showVendor}
            onShowVendorChange={setShowVendor}
            showSku={showSku}
            onShowSkuChange={setShowSku}
            showUpc={showUpc}
            onShowUpcChange={setShowUpc}
            showMasterPart={showMasterPart}
            onShowMasterPartChange={setShowMasterPart}
            showName={showName}
            onShowNameChange={setShowName}
            showDescription={showDescription}
            onShowDescriptionChange={setShowDescription}
            onTemplateChange={handleTemplateChange}
            onThemeChange={handleThemeChange}
            onShowUnitPriceChange={setShowUnitPrice}
            disabled={ro.readOnly}
            isAdmin={isAdmin}
          />

          <SchedulesCard
            schedules={schedules}
            onChange={setSchedules}
            disabled={ro.readOnly}
            isGuardian={templateSlug === "guardian"}
          />

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-brand-navy font-serif text-xl">
                Sections & Line Items
              </h2>
              <div className="flex items-center gap-2">
                <Select
                  value={presetSection}
                  onValueChange={(v) => setPresetSection(v ?? SECTION_PRESETS[0])}
                  disabled={ro.readOnly}
                >
                  <SelectTrigger className="h-8 w-56 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SECTION_PRESETS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={ro.readOnly}
                  onClick={() => addSection(presetSection)}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Add section
                </Button>
              </div>
            </div>

            {sections.length === 0 && (
              <div className="bg-card rounded-md border border-dashed border-[var(--border)] p-8 text-center">
                <p className="text-muted-foreground text-sm">
                  Start by adding a section. The first preset is{" "}
                  <span className="text-brand-charcoal font-medium">
                    {SECTION_PRESETS[0]}
                  </span>
                  .
                </p>
                <Button
                  type="button"
                  className="mt-4"
                  onClick={() => addSection(presetSection)}
                  disabled={ro.readOnly}
                >
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Add first section
                </Button>
                <p className="text-muted-foreground/70 mt-2 text-[11px]">
                  Tip: press ⌘K to add a line item from the catalog.
                </p>
              </div>
            )}

            {sections.map((s, idx) => (
              <SectionCard
                key={s.id}
                section={s}
                sections={sections}
                classifications={classifications}
                showCost={showCost}
                defaultLabourSellRate={defaultLabourSellRate}
                disabled={ro.readOnly}
                onUpdateSection={updateSection}
                onMoveItemToSection={moveItemToSection}
                onDeleteSection={() => removeSection(s.id)}
                onMoveSection={(dir) => moveSection(s.id, dir)}
                canMoveUp={idx > 0}
                canMoveDown={idx < sections.length - 1}
              />
            ))}
          </div>

          <NotesCard
            terms={terms}
            onChange={setTerms}
            disabled={ro.readOnly}
            standardTerms={termsByTemplate[templateSlug] ?? ""}
          />

          <InternalNotesCard
            notes={internalNotes}
            onChange={setInternalNotes}
            disabled={ro.readOnly}
          />

          {/* QUOTE-PORTAL-1: client e-acceptance status + send. Only on a saved
              quote — a brand-new one has no send/token yet. */}
          {!isNew && (
            <QuotePortalPanel
              quoteId={String(initial.id)}
              defaultEmail={client?.email}
            />
          )}

          {/* AUDIT-1: admin-only, read-only quote history (self-gates to admin).
              Only on a saved quote — a brand-new one has no audit rows yet. */}
          {!isNew && (
            <QuoteHistoryPanel quoteId={String(initial.id)} status={status} />
          )}

          {/* ATTACH-2: quote attachments — only on a saved (persisted) quote */}
          {!isNew ? (
            <AttachmentsSection
              entityType="quote"
              entityId={String(initial.id)}
              folders={["Documents"]}
              allowCustomFolders
              title="Attachments"
            />
          ) : (
            <div className="rounded-lg border border-dashed border-[var(--border)] bg-card p-5 text-center">
              <p className="text-muted-foreground text-sm">
                Save this quote first, then reopen it to attach files.
              </p>
            </div>
          )}

          <TotalsBar
            sections={sections}
            taxRatePct={taxRatePct}
            discount={discount}
            discountType={discountType}
            onChangeDiscount={setDiscount}
            onChangeDiscountType={setDiscountType}
            disabled={ro.readOnly}
          />

          <p className="text-muted-foreground text-center text-[11px]">
            Press <kbd className="bg-muted rounded border px-1 text-[10px]">⌘K</kbd>{" "}
            to add line items by Part #. Drag rows to reorder. Currency formats on blur.
          </p>
        </div>

        {!previewCollapsed && (
          <div className="lg:col-span-1" id="pdf-preview-pane">
            <div className="sticky top-32 h-[calc(100vh-9rem)]">
              {/* QB-FIX-1 #6: debounced props — preview catches up after a
                  pause instead of re-rendering @react-pdf on every keystroke. */}
              <PdfPreviewPane {...deferredPreviewProps} />
            </div>
          </div>
        )}
      </div>

      <AddonPrompt
        key={addonPrompt ? `${addonPrompt.sectionId}-${addonPrompt.productName}` : "closed"}
        data={addonPrompt}
        onAdd={confirmAddons}
        onClose={() => setAddonPrompt(null)}
      />

      <CommitStockDialog
        key={commitOpen ? "commit-open" : "commit-closed"}
        sections={sections}
        open={commitOpen}
        onOpenChange={setCommitOpen}
        onCommit={(lineIds) => void commitLines(lineIds)}
      />

      {/* Duplicate-quote confirm — always confirm before minting a new record. */}
      <Dialog open={dupConfirmOpen} onOpenChange={(o) => !duplicating && setDupConfirmOpen(o)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-serif">Duplicate this quote?</DialogTitle>
            <DialogDescription>
              A new Draft quote will be created with all line items, scope, terms,
              and formatting copied. It gets its own new quote number and opens
              ready to edit. Attachments are not copied.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDupConfirmOpen(false)}
              disabled={duplicating}
            >
              Cancel
            </Button>
            <Button type="button" onClick={handleDuplicate} disabled={duplicating}>
              {duplicating ? "Duplicating…" : "Create duplicate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Duplicate-NUMBER warning — the entered number is already in use. */}
      <Dialog
        open={dupNumberPrompt !== null}
        onOpenChange={(o) => !o && cancelDuplicateNumber()}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-serif">Duplicate quote number</DialogTitle>
            <DialogDescription>
              Quote number{" "}
              <span className="font-mono font-semibold">
                {dupNumberPrompt?.number}
              </span>{" "}
              already exists on another quote. Duplicate quote numbers make
              quotes harder to identify. Save this quote with a duplicate number
              anyway?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancelDuplicateNumber}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={confirmDuplicateNumber}
              className="bg-amber-600 text-white hover:bg-amber-700"
            >
              Save with duplicate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </OfferAddonsContext.Provider>
    </StockPlanContext.Provider>
    </CatalogProductsContext.Provider>
  );
}

function formatBrief(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
}
