"use client";

import { useEffect } from "react";

import { useQuoteModal } from "@/components/terminal/QuoteModalProvider";

export function LandingDeepLink({ symbol }: { symbol?: string }) {
  const { openQuote } = useQuoteModal();

  useEffect(() => {
    if (symbol) openQuote(symbol);
  }, [openQuote, symbol]);

  return null;
}
