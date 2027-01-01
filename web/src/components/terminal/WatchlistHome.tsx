"use client";

// Keep the named export stable for the server page wrapper.
import { useEffect, useRef, useState } from "react";

import { SiteChrome } from "@/components/site/SiteChrome";
import { useQuoteModal } from "@/components/terminal/QuoteModalProvider";
import {
  formatPct,
  formatPrice,
  marketLabel,
  toneClass,
} from "@/lib/market/format";
import { notifyWatchlistChanged, subscribeWatchlistChanged } from "@/lib/market/watchlist-events";
import type { StockListItem } from "@/types/market";

type Props = {
  items: StockListItem[];
  initialSymbol?: string;
};

async function fetchWatchlist(): Promise<StockListItem[] | null> {
  const response = await fetch("/api/watchlist", { cache: "no-store" });
  if (!response.ok) return null;
  const payload = (await response.json()) as { items?: StockListItem[] };
  return payload.items ?? [];
}

export function WatchlistHome({ items, initialSymbol }: Props) {
  const { openQuote } = useQuoteModal();
  const [rows, setRows] = useState(items);
  const requestId = useRef(0);

  useEffect(() => {
    if (initialSymbol) openQuote(initialSymbol);
  }, [initialSymbol, openQuote]);

  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      const id = ++requestId.current;
      void fetchWatchlist().then((next) => {
        if (!cancelled && next && id === requestId.current) setRows(next);
      });
    };
    reload();
    const unsubscribe = subscribeWatchlistChanged(reload);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  async function remove(symbol: string) {
    requestId.current += 1;
    setRows((current) => current.filter((item) => item.symbol !== symbol));
    const response = await fetch(`/api/watchlist?symbol=${symbol}`, { method: "DELETE" });
    if (!response.ok) {
      const next = await fetchWatchlist();
      if (next) setRows(next);
      return;
    }
    notifyWatchlistChanged();
  }

  return (
    <SiteChrome category="自选" ctaHref="/market" ctaLabel="全部股票">
      <div className="bg-canvas-parchment px-5 py-12">
        <div className="mx-auto max-w-[980px]">
          <div className="mb-8">
            <h1 className="display-lg">自选</h1>
            <p className="caption mt-3 text-ink-muted-48">共 {rows.length} 只，保存在本地数据库</p>
          </div>

          <div className="overflow-hidden theme-card border border-hairline bg-canvas">
            <table className="w-full border-collapse text-[17px] tracking-[-0.374px]">
              <thead className="bg-canvas-parchment text-[14px] font-semibold tracking-[-0.224px] text-ink-muted-48">
                <tr>
                  <th className="px-6 py-4 text-left font-semibold">代码</th>
                  <th className="px-6 py-4 text-left font-semibold">名称</th>
                  <th className="px-6 py-4 text-left font-semibold">市场</th>
                  <th className="px-6 py-4 text-right font-semibold">最新价</th>
                  <th className="px-6 py-4 text-right font-semibold">涨跌幅</th>
                  <th className="px-6 py-4 text-right font-semibold">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-ink-muted-48">
                      还没有自选。打开一只股票后，可以点「加自选」。
                    </td>
                  </tr>
                ) : (
                  rows.map((item) => (
                    <tr
                      key={item.symbol}
                      tabIndex={0}
                      role="button"
                      aria-label={`查看 ${item.name} 详情`}
                      className="cursor-pointer border-t border-hairline hover:bg-canvas-parchment focus-visible:bg-canvas-parchment focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--primary-focus)]"
                      onClick={() => openQuote(item.symbol)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openQuote(item.symbol);
                        }
                      }}
                    >
                      <td className="px-6 py-4 text-primary">{item.code}</td>
                      <td className="px-6 py-4">{item.name}</td>
                      <td className="px-6 py-4 text-ink-muted-48">{marketLabel(item.market)}</td>
                      <td className={`px-6 py-4 text-right tabular-nums ${toneClass(item.pctChg)}`}>
                        {formatPrice(item.close)}
                      </td>
                      <td className={`px-6 py-4 text-right tabular-nums ${toneClass(item.pctChg)}`}>
                        {formatPct(item.pctChg)}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          type="button"
                          className="btn-pearl"
                          onClick={(event) => {
                            event.stopPropagation();
                            void remove(item.symbol);
                          }}
                        >
                          移除
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </SiteChrome>
  );
}
