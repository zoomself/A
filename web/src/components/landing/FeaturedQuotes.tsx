"use client";

import { useQuoteModal } from "@/components/terminal/QuoteModalProvider";
import { formatPct, formatPrice, marketLabel, toneClass } from "@/lib/market/format";
import type { StockListItem } from "@/types/market";

export function FeaturedQuotes({ items }: { items: StockListItem[] }) {
  const { openQuote } = useQuoteModal();

  return (
    <div className="mx-auto grid max-w-[980px] gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => (
        <button
          key={item.symbol}
          type="button"
          onClick={() => openQuote(item.symbol)}
          className="theme-card border border-hairline bg-canvas p-6 text-left"
        >
          <div className="caption text-ink-muted-48">{marketLabel(item.market)}</div>
          <div className="mt-2 text-[17px] font-semibold leading-[1.24] tracking-[-0.374px]">
            {item.name}
          </div>
          <div className="caption mt-1 text-ink-muted-48">{item.code}</div>
          <div className={`mt-4 text-[28px] font-semibold leading-none ${toneClass(item.pctChg)}`}>
            {formatPrice(item.close)}
          </div>
          <div className={`caption mt-2 ${toneClass(item.pctChg)}`}>{formatPct(item.pctChg)}</div>
          <div className="mt-4 text-[17px] text-primary">查看详情</div>
        </button>
      ))}
    </div>
  );
}
