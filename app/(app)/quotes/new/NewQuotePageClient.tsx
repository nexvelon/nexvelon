"use client";

// Client wrapper for /quotes/new — exists because the parent page is now a
// server component (Path-1 patch) but QuoteBuilder still depends on the
// `useQuotes()` localStorage hook to compute `nextQuoteNumber`. This file
// receives the server-fetched + adapted clients/sites/owner and builds the
// `initial` Quote shape that QuoteBuilder consumes.

import { useEffect, useRef, useState } from "react";

import { QuoteBuilder } from "@/components/modules/quotes/builder/QuoteBuilder";
import { useQuotesLoaded } from "@/lib/quote-store";
import { mintQuoteNumberAction } from "@/app/(app)/quotes/actions";
import {
  DEFAULT_TAX_RATE,
  DEFAULT_TERMS,
  emptyLineItem,
  newId,
  nextQuoteNumber,
} from "@/lib/quote-helpers";
import { businessDateISO, businessDatePlusDaysISO } from "@/lib/format";
import { createDefaultSchedules } from "@/lib/quote-schedules";
import { DEFAULT_QUOTE_THEME_SLUG } from "@/lib/quote-themes";
import {
  DEFAULT_QUOTE_TEMPLATE_SLUG,
  type QuoteTemplateSlug,
} from "@/lib/company-profile";
import type { LineItemClassification } from "@/lib/classifications";
import type { Client, Quote, Site, User } from "@/lib/types";

interface Props {
  clients: Client[];
  sitesByClient: Record<string, Site[]>;
  owner: User;
  classifications: LineItemClassification[];
  /**
   * G2: per-entity admin-managed default Terms, keyed by template slug. Each
   * entry falls back to the in-code default const when its setting is unset
   * (resolved server-side). A new quote seeds from the default template's entry.
   */
  defaultTermsByTemplate: Record<QuoteTemplateSlug, string>;
}

export function NewQuotePageClient({
  clients,
  sitesByClient,
  owner,
  classifications,
  defaultTermsByTemplate,
}: Props) {
  const quotesLoaded = useQuotesLoaded();

  // DATA-FIX-1 — mint the number ONCE per screen (the ref survives React's
  // dev double-mount). Falls back to the legacy timestamp number only if the
  // mint fails; the server re-mints on save if that number is ever in use.
  const [number, setNumber] = useState<string | null>(null);
  const minted = useRef(false);
  useEffect(() => {
    if (minted.current) return;
    minted.current = true;
    mintQuoteNumberAction()
      .then((res) => setNumber(res.ok ? res.data : nextQuoteNumber()))
      .catch(() => setNumber(nextQuoteNumber()));
  }, []);

  // DATA-FIX-1 — the new quote is built ONCE and never rebuilt. It used to be a
  // useMemo keyed on props, so a server re-render (every autosave revalidates
  // /quotes) produced a new quote with a new id while the builder kept the old
  // number: the next autosave inserted a second row with the same number.
  const initialRef = useRef<Quote | null>(null);
  if (!quotesLoaded || number === null) {
    return (
      <div className="text-muted-foreground p-8 text-center text-sm">
        Loading…
      </div>
    );
  }
  if (!initialRef.current) {
    initialRef.current = buildNewQuote({
      number,
      ownerId: owner.id,
      terms: defaultTermsByTemplate[DEFAULT_QUOTE_TEMPLATE_SLUG] ?? DEFAULT_TERMS,
    });
  }
  const initial = initialRef.current;

  return (
    <QuoteBuilder
      initial={initial}
      isNew
      clientsOverride={clients}
      sitesByClientOverride={sitesByClient}
      ownerOverride={owner}
      classifications={classifications}
      defaultTermsByTemplate={defaultTermsByTemplate}
    />
  );
}

/** A fresh, unsaved quote. Pure — the caller decides when (once) to build it. */
export function buildNewQuote(args: {
  number: string;
  ownerId: string;
  terms: string;
}): Quote {
  // Calendar dates in the business timezone (America/Toronto) — never via
  // toISOString(), which rolls to tomorrow after ~8pm Eastern.
  return {
      id: newId("q"),
      number: args.number,
      name: "",
      clientId: "",
      siteId: "",
      status: "Draft",
      createdAt: businessDateISO(),
      // 0088 — the editable quote date defaults to today (the creation date).
      quoteDate: businessDateISO(),
      expiresAt: businessDatePlusDaysISO(30),
      ownerId: args.ownerId,
      paymentTerms: "Net 30",
      taxRate: DEFAULT_TAX_RATE,
      projectType: "New Install",
      sections: [
        {
          id: newId("sec"),
          name: "Access Control Hardware",
          items: [emptyLineItem()],
        },
      ],
      items: [],
      terms: args.terms,
      internalNotes: "",
      discount: 0,
      discountType: "pct",
      subtotal: 0,
      tax: 0,
      total: 0,
      // Chunk C defaults — only applied to freshly-created quotes here. Quotes
      // already in localStorage will have these as undefined and downstream
      // consumers (Chunks D/E) fall back via `??`.
      schedules: createDefaultSchedules(),
      themeSlug: DEFAULT_QUOTE_THEME_SLUG,
      templateSlug: DEFAULT_QUOTE_TEMPLATE_SLUG,
      showUnitPrice: false,
      showVendor: false, // QB-4 default OFF
      showSku: false, // QB-4 default OFF
      showUpc: false, // CAT-2 default OFF
      showMasterPart: false, // CAT-2 default OFF
      showName: true, // QB-4 default ON
      showDescription: true, // QB-4 default ON
  };
}
