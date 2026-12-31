"use client";

import { formatPrice, toneClass } from "@/lib/market/format";
import type { OrderBook, OrderLevel } from "@/types/market";

export function OrderBookPanel({ book }: { book: OrderBook }) {
  const asks = [...book.asks].reverse();
  return (
    <aside className="flex w-[108px] shrink-0 flex-col border-l border-hairline bg-canvas px-2 py-2">
      <div className="mb-1 caption text-ink-muted-48">五档</div>
      <div className="flex flex-col gap-0.5">
        {asks.map((level, index) => (
          <BookRow
            key={`ask-${5 - index}`}
            label={`卖${5 - index}`}
            level={level}
            preClose={book.preClose}
          />
        ))}
        <div className="my-1 border-t border-hairline" />
        {book.bids.map((level, index) => (
          <BookRow
            key={`bid-${index + 1}`}
            label={`买${index + 1}`}
            level={level}
            preClose={book.preClose}
          />
        ))}
      </div>
    </aside>
  );
}

function BookRow({
  label,
  level,
  preClose,
}: {
  label: string;
  level: OrderLevel;
  preClose: number | null;
}) {
  const tone =
    level.price == null || preClose == null ? null : level.price - preClose;
  return (
    <div className="grid grid-cols-[28px_1fr_auto] items-baseline gap-1 text-[12px] leading-4">
      <span className="text-ink-muted-48">{label}</span>
      <span className={`text-right font-mono tabular-nums ${toneClass(tone)}`}>
        {formatPrice(level.price)}
      </span>
      <span className="min-w-[3ch] text-right font-mono tabular-nums text-ink">
        {formatHands(level.volume)}
      </span>
    </div>
  );
}

function formatHands(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "--";
  if (value >= 10000) return `${(value / 10000).toFixed(1)}万`;
  return value.toFixed(0);
}
