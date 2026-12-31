"use client";

import { useMemo, useState } from "react";

import { formatPrice, toneClass } from "@/lib/market/format";
import type { OrderBook, OrderLevel, TickSnapshot } from "@/types/market";

type Tab = "book" | "price" | "large";

type Props = {
  book: OrderBook | null;
  ticks: TickSnapshot | null;
};

export function MinuteSidePanel({ book, ticks }: Props) {
  const [tab, setTab] = useState<Tab>("book");
  const tabs = useMemo(() => {
    const items: { id: Tab; label: string }[] = [];
    if (book) items.push({ id: "book", label: "五档" });
    if (ticks) {
      items.push({ id: "price", label: "分价" });
      items.push({ id: "large", label: "大单" });
    }
    return items;
  }, [book, ticks]);
  const active = tabs.some((item) => item.id === tab) ? tab : (tabs[0]?.id ?? "book");

  return (
    <aside className="flex w-[176px] shrink-0 flex-col border-l border-hairline bg-canvas">
      <div className="flex shrink-0 border-b border-hairline">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-w-0 flex-1 px-1 py-1.5 text-[11px] leading-4 ${
              active === item.id ? "text-primary" : "text-ink-muted-48"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
        {active === "book" && book ? <BookList book={book} /> : null}
        {active === "price" && ticks ? <PriceList ticks={ticks} /> : null}
        {active === "large" && ticks ? <LargeList ticks={ticks} /> : null}
      </div>
    </aside>
  );
}

function BookList({ book }: { book: OrderBook }) {
  const asks = [...book.asks].reverse();
  const maxVolume = Math.max(
    ...book.asks.map((level) => level.volume ?? 0),
    ...book.bids.map((level) => level.volume ?? 0),
    1,
  );
  return (
    <div className="flex flex-col gap-1">
      {asks.map((level, index) => (
        <BookRow
          key={`ask-${5 - index}`}
          label={`卖${5 - index}`}
          level={level}
          preClose={book.preClose}
          maxVolume={maxVolume}
          side="ask"
        />
      ))}
      <div className="my-0.5 border-t border-hairline" />
      {book.bids.map((level, index) => (
        <BookRow
          key={`bid-${index + 1}`}
          label={`买${index + 1}`}
          level={level}
          preClose={book.preClose}
          maxVolume={maxVolume}
          side="bid"
        />
      ))}
    </div>
  );
}

function BookRow({
  label,
  level,
  preClose,
  maxVolume,
  side,
}: {
  label: string;
  level: OrderLevel;
  preClose: number | null;
  maxVolume: number;
  side: "ask" | "bid";
}) {
  const tone =
    level.price == null || preClose == null ? null : level.price - preClose;
  const volume = level.volume ?? 0;
  const width = volume > 0 ? Math.max(8, (volume / maxVolume) * 100) : 0;
  return (
    <div className="grid grid-cols-[24px_minmax(0,1fr)_46px] items-center gap-1.5 text-[11px] leading-4">
      <span className="text-ink-muted-48">{label}</span>
      <span className={`text-right font-mono tabular-nums ${toneClass(tone)}`}>
        {formatPrice(level.price)}
      </span>
      <span className="relative h-4 overflow-hidden rounded-[3px]">
        {width > 0 ? (
          <span
            className={`absolute inset-y-0 right-0 ${
              side === "ask" ? "bg-down/25" : "bg-up/25"
            }`}
            style={{ width: `${width}%` }}
          />
        ) : null}
        <span className="relative block truncate px-0.5 text-right font-mono tabular-nums text-ink">
          {formatHands(level.volume)}
        </span>
      </span>
    </div>
  );
}

function PriceList({ ticks }: { ticks: TickSnapshot }) {
  const maxVolume = Math.max(...ticks.prices.map((item) => item.volume), 1);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="grid grid-cols-[40px_minmax(0,1fr)_36px] gap-1 px-0.5 text-[10px] leading-4 text-ink-muted-48">
        <span>价格</span>
        <span className="text-right">量</span>
        <span className="text-right">占比</span>
      </div>
      {ticks.prices.map((item) => {
        const tone =
          ticks.preClose == null ? null : item.price - ticks.preClose;
        return (
          <div key={item.price} className="relative">
            <div
              className="absolute inset-y-0 right-0 bg-primary/10"
              style={{ width: `${Math.max(8, (item.volume / maxVolume) * 100)}%` }}
            />
            <div className="relative grid grid-cols-[40px_minmax(0,1fr)_36px] gap-1 text-[11px] leading-4">
              <span className={`font-mono tabular-nums ${toneClass(tone)}`}>
                {formatPrice(item.price)}
              </span>
              <span className="text-right font-mono tabular-nums text-ink">
                {formatHands(item.volume)}
              </span>
              <span className="text-right font-mono tabular-nums text-ink-muted-48">
                {formatShare(item.ratio)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function LargeList({ ticks }: { ticks: TickSnapshot }) {
  if (ticks.largeOrders.length === 0) {
    return (
      <div className="caption text-ink-muted-48">
        暂无{Math.round(ticks.largeAmount / 10000)}万以上成交
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[10px] leading-4 text-ink-muted-48">
        {Math.round(ticks.largeAmount / 10000)}万以上
      </div>
      {ticks.largeOrders.map((trade, index) => (
        <div
          key={`${trade.time}-${trade.price}-${index}`}
          className="flex items-baseline justify-between gap-1.5 text-[10px] leading-4"
        >
          <span className="shrink-0 font-mono tabular-nums text-ink-muted-48">
            {trade.time.slice(0, 5)}
          </span>
          <span
            className={`min-w-0 truncate font-mono tabular-nums ${
              trade.side === "buy"
                ? "text-up"
                : trade.side === "sell"
                  ? "text-down"
                  : "text-ink"
            }`}
          >
            {formatPrice(trade.price)}
          </span>
          <span className="shrink-0 font-mono tabular-nums text-ink">
            {formatHands(trade.volume)}
          </span>
        </div>
      ))}
    </div>
  );
}

function formatShare(value: number): string {
  if (!Number.isFinite(value)) return "--";
  return `${(value * 100).toFixed(1)}%`;
}

function formatHands(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "--";
  if (value >= 10000) {
    const w = value / 10000;
    const text = w >= 100 ? w.toFixed(0) : w >= 10 ? w.toFixed(1) : w.toFixed(2);
    return `${text.replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1")}w`;
  }
  return String(Math.round(value));
}
