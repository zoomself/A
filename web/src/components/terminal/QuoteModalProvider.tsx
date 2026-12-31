"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { QuoteBoard } from "@/components/terminal/QuoteBoard";
import { CloseIcon } from "@/components/ui/icons";
import type { QuoteSnapshot } from "@/types/market";

type QuoteModalContextValue = {
  openQuote: (symbol: string) => void;
  closeQuote: () => void;
};

const QuoteModalContext = createContext<QuoteModalContextValue | null>(null);

export function useQuoteModal() {
  const context = useContext(QuoteModalContext);
  if (!context) {
    throw new Error("useQuoteModal must be used within QuoteModalProvider");
  }
  return context;
}

function focusableNodes(root: HTMLElement) {
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((node) => !node.hasAttribute("disabled") && node.tabIndex !== -1);
}

export function QuoteModalProvider({ children }: { children: ReactNode }) {
  const [symbol, setSymbol] = useState<string | null>(null);
  const [quote, setQuote] = useState<QuoteSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  const openQuote = useCallback((next: string) => {
    const normalized = next.trim().toLowerCase();
    if (!/^(sh|sz|bj)\d{6}$/.test(normalized)) return;
    previousFocus.current = document.activeElement as HTMLElement | null;
    setSymbol(normalized);
    setLoading(true);
    setError(null);
    setNotice("");
    setQuote(null);
  }, []);

  const closeQuote = useCallback(() => {
    setSymbol(null);
    setQuote(null);
    setError(null);
    setNotice("");
    setLoading(false);
    previousFocus.current?.focus();
  }, []);

  useEffect(() => {
    if (!symbol) return;
    let cancelled = false;
    fetch(`/api/kline?symbol=${symbol}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("quote failed");
        return (await response.json()) as QuoteSnapshot;
      })
      .then((payload) => {
        if (cancelled) return;
        setQuote(payload);
        setNotice(payload.sync?.updated ? payload.sync.message : "");
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setQuote(null);
        setError("详情暂时无法加载，请稍后重试。");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol]);

  useEffect(() => {
    if (!symbol) return;
    dialogRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeQuote();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const nodes = focusableNodes(dialogRef.current);
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [symbol, closeQuote]);

  const value = useMemo(() => ({ openQuote, closeQuote }), [openQuote, closeQuote]);

  return (
    <QuoteModalContext.Provider value={value}>
      {children}
      {symbol ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-3 portrait:bg-canvas portrait:p-0">
          <button
            type="button"
            aria-label="关闭详情"
            className="absolute inset-0 cursor-default portrait:hidden"
            onClick={closeQuote}
          />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="quote-dialog-title"
            tabIndex={-1}
            className="quote-dialog theme-card relative z-10 flex h-[min(96dvh,980px)] w-[min(98vw,1480px)] flex-col overflow-hidden border border-hairline bg-canvas outline-none portrait:h-dvh portrait:w-screen portrait:border-0"
          >
            <div id="quote-dialog-title" className="sr-only">
              股票详情
            </div>
            <div className="flex min-h-0 flex-1 flex-col">
              {loading ? (
                <QuoteStatus message="正在加载详情…" onClose={closeQuote} />
              ) : error ? (
                <QuoteStatus message={error} onClose={closeQuote} />
              ) : quote && quote.bars.length > 0 ? (
                <QuoteBoard
                  key={quote.stock.symbol}
                  quote={quote}
                  notice={notice}
                  onClose={closeQuote}
                />
              ) : (
                <QuoteStatus
                  message={
                    quote
                      ? `${quote.stock.name}（${quote.stock.code}）的K线还在采集中，请稍后再看。`
                      : "未找到该标的。"
                  }
                  onClose={closeQuote}
                />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </QuoteModalContext.Provider>
  );
}

function QuoteStatus({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className="relative flex flex-1 items-center justify-center px-6 text-center caption text-ink-muted-48">
      <button
        type="button"
        onClick={onClose}
        className="btn-icon absolute right-3 top-3"
        aria-label="关闭"
      >
        <CloseIcon />
      </button>
      {message}
    </div>
  );
}
