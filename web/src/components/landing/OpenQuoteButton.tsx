"use client";

import { useQuoteModal } from "@/components/terminal/QuoteModalProvider";

export function OpenQuoteButton({
  symbol,
  label,
  variant = "primary",
}: {
  symbol: string;
  label: string;
  variant?: "primary" | "secondary" | "store";
}) {
  const { openQuote } = useQuoteModal();
  const className =
    variant === "secondary"
      ? "btn-secondary"
      : variant === "store"
        ? "btn-store-hero"
        : "btn-primary";

  return (
    <button type="button" className={className} onClick={() => openQuote(symbol)}>
      {label}
    </button>
  );
}
