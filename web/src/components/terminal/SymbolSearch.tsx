"use client";

import { useEffect, useMemo, useState } from "react";

import { useQuoteModal } from "@/components/terminal/QuoteModalProvider";
import { marketLabel } from "@/lib/market/format";
import type { Stock } from "@/types/market";

export function SymbolSearch() {
  const { openQuote } = useQuoteModal();
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<Stock[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function handleClick(event: MouseEvent) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest("[data-symbol-search]")) {
        setOpen(false);
      }
    }
    window.addEventListener("mousedown", handleClick);
    return () => window.removeEventListener("mousedown", handleClick);
  }, []);

  useEffect(() => {
    const q = keyword.trim();
    const timer = window.setTimeout(async () => {
      const response = await fetch(`/api/stocks?q=${encodeURIComponent(q)}`);
      const data = (await response.json()) as { stocks: Stock[] };
      setResults(data.stocks);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  const items = useMemo(() => results.slice(0, 12), [results]);

  function go(symbol: string) {
    setOpen(false);
    setKeyword("");
    openQuote(symbol);
  }

  return (
    <div className="relative w-full" data-symbol-search>
      <input
        value={keyword}
        onChange={(event) => {
          setKeyword(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="搜索代码 / 名称"
        className="search-pill"
      />
      {open ? (
        <div className="absolute z-20 mt-2 max-h-80 w-full overflow-auto theme-card border border-hairline bg-canvas">
          {items.length === 0 ? (
            <div className="px-5 py-4 caption text-ink-muted-48">没有匹配且已入库的标的</div>
          ) : (
            items.map((stock) => (
              <button
                key={stock.symbol}
                type="button"
                onClick={() => go(stock.symbol)}
                className="flex w-full items-center justify-between px-5 py-3 text-left hover:bg-canvas-parchment"
              >
                <span className="flex items-center gap-3">
                  <span className="text-primary">{stock.code}</span>
                  <span>{stock.name}</span>
                </span>
                <span className="caption text-ink-muted-48">{marketLabel(stock.market)}</span>
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
