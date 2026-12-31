"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  KlineChart,
  SUB_INDICATORS,
  minutePriceY,
  type MainOverlay,
  type MinuteChartLayout,
  type SubIndicator,
} from "@/components/chart/KlineChart";
import { AuctionChart } from "@/components/chart/AuctionChart";
import { MinuteSidePanel } from "@/components/terminal/MinuteSidePanel";
import { CloseIcon, GearIcon } from "@/components/ui/icons";
import {
  formatAmount,
  formatChange,
  formatPct,
  formatPrice,
  formatVolume,
  toneClass,
} from "@/lib/market/format";
import { readMinuteCache, writeMinuteCache } from "@/lib/market/minute-cache";
import { notifyWatchlistChanged } from "@/lib/market/watchlist-events";
import {
  barsForPeriod,
  isMinutePeriod,
  PERIOD_LABEL,
  withIntradayDailyBar,
} from "@/lib/market/period";
import {
  isAShareSessionOpen,
  isAuctionMinute,
  isContinuousSessionMinute,
} from "@/lib/market/session";
import type {
  AuctionTick,
  ChartPeriod,
  KlineBar,
  MinuteSnapshot,
  OrderBook,
  QuoteSnapshot,
  TickSnapshot,
} from "@/types/market";

const PERIODS: { id: ChartPeriod; label: string }[] = [
  { id: "minute", label: "分时" },
  { id: "5d", label: "5日" },
  { id: "day", label: "日K" },
  { id: "week", label: "周K" },
  { id: "month", label: "月K" },
];

const SUB_COUNTS = [1, 2, 3, 4] as const;
const PREFS_KEY = "a-share.chart.prefs";
const DEFAULT_SUBS: SubIndicator[] = ["macd"];
const MINUTE_REFRESH_MS = 3000;
const MINUTE_IDLE_MS = 30000;

type ChartPrefs = {
  mainOverlay: MainOverlay;
  subIndicators: SubIndicator[];
  showChips: boolean;
};

type MinuteCache = Partial<Record<"minute" | "5d", KlineBar[]>> & {
  auctionTicks?: AuctionTick[];
  limitUp?: number | null;
  limitDown?: number | null;
};

type Props = {
  quote: QuoteSnapshot;
  notice?: string;
  onClose: () => void;
};

export function QuoteBoard({ quote, notice = "", onClose }: Props) {
  const [period, setPeriod] = useState<ChartPeriod>("day");
  const prefs = useSyncExternalStore(subscribePrefs, getPrefsSnapshot, getServerPrefs);
  const mainOverlay = prefs.mainOverlay;
  const subIndicators = prefs.subIndicators;
  const showChips = prefs.showChips;
  const [hover, setHover] = useState<KlineBar | null>(null);
  const [minuteCache, setMinuteCache] = useState<MinuteCache>({});
  const [minuteError, setMinuteError] = useState<Partial<Record<"minute" | "5d", boolean>>>({});
  const [watched, setWatched] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [orderBook, setOrderBook] = useState<OrderBook | null>(null);
  const [ticks, setTicks] = useState<TickSnapshot | null>(null);
  const [minuteLayout, setMinuteLayout] = useState<MinuteChartLayout | null>(null);
  const [auctionHover, setAuctionHover] = useState<AuctionTick | null>(null);
  const cacheRef = useRef(minuteCache);
  const handleMinuteLayout = useCallback((layout: MinuteChartLayout | null) => {
    setMinuteLayout((current) =>
      sameMinuteLayout(current, layout) ? current : layout,
    );
  }, []);

  const handleHover = useCallback((bar: KlineBar | null) => {
    setHover((current) => {
      if (current?.time === bar?.time && current?.close === bar?.close) return current;
      return bar;
    });
  }, []);

  useEffect(() => {
    cacheRef.current = minuteCache;
  }, [minuteCache]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/watchlist?symbol=${quote.stock.symbol}`, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return { watched: false };
        return (await response.json()) as { watched?: boolean };
      })
      .then((payload) => {
        if (!cancelled) setWatched(Boolean(payload.watched));
      })
      .catch(() => {
        if (!cancelled) setWatched(false);
      });
    return () => {
      cancelled = true;
    };
  }, [quote.stock.symbol]);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const symbol = quote.stock.symbol;

    const applyBars = (key: "minute" | "5d", payload: MinuteSnapshot) => {
      const bars = payload.bars;
      writeMinuteCache(symbol, key === "minute" ? 1 : 5, bars, {
        auctionTicks: payload.auctionTicks,
        limitUp: payload.limitUp,
        limitDown: payload.limitDown,
      });
      setMinuteCache((current) => {
        const sameBars = sameMinuteBars(current[key], bars);
        const sameTicks =
          key !== "minute" ||
          (sameAuctionTicks(current.auctionTicks, payload.auctionTicks) &&
            current.limitUp === (payload.limitUp ?? null) &&
            current.limitDown === (payload.limitDown ?? null));
        if (sameBars && sameTicks) return current;
        return {
          ...current,
          [key]: bars,
          ...(key === "minute"
            ? {
                auctionTicks: payload.auctionTicks ?? [],
                limitUp: payload.limitUp ?? null,
                limitDown: payload.limitDown ?? null,
              }
            : {}),
        };
      });
      setMinuteError((current) => ({ ...current, [key]: false }));
    };

    const hydrateLocalCache = () => {
      const minute = readMinuteCache(symbol, 1);
      const fiveDay = readMinuteCache(symbol, 5);
      if (!minute && !fiveDay) return;
      setMinuteCache((current) => ({
        minute: current.minute?.length ? current.minute : minute?.bars,
        "5d": current["5d"]?.length ? current["5d"] : fiveDay?.bars,
        auctionTicks: current.auctionTicks?.length
          ? current.auctionTicks
          : minute?.auctionTicks,
        limitUp: current.limitUp ?? minute?.limitUp ?? null,
        limitDown: current.limitDown ?? minute?.limitDown ?? null,
      }));
    };

    const load = async (days: 1 | 5, key: "minute" | "5d") => {
      try {
        const payload = await fetchMinuteSnapshot(symbol, days);
        if (cancelled) return;
        applyBars(key, payload);
      } catch {
        if (cancelled) return;
        const local = readMinuteCache(symbol, days);
        if ((cacheRef.current[key] ?? []).length === 0 && !local) {
          setMinuteCache((current) => ({ ...current, [key]: [] }));
          setMinuteError((current) => ({ ...current, [key]: true }));
        }
      }
    };

    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      await load(1, "minute");
      if (period === "5d") await load(5, "5d");
    };

    const schedule = () => {
      window.clearTimeout(timer);
      const delay = isAShareSessionOpen() ? MINUTE_REFRESH_MS : MINUTE_IDLE_MS;
      timer = window.setTimeout(() => {
        void refresh().finally(() => {
          if (!cancelled) schedule();
        });
      }, delay);
    };

    void Promise.resolve().then(() => {
      if (cancelled) return;
      hydrateLocalCache();
      return refresh();
    }).finally(() => {
      if (!cancelled) schedule();
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [period, quote.stock.symbol]);

  useEffect(() => {
    if (period !== "minute") return;
    let cancelled = false;
    let timer = 0;
    const symbol = quote.stock.symbol;

    const load = async () => {
      try {
        const response = await fetch(`/api/orderbook?symbol=${symbol}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("orderbook failed");
        const payload = (await response.json()) as OrderBook;
        if (!cancelled) setOrderBook(payload);
      } catch {
        if (!cancelled) setOrderBook(null);
      }
      try {
        const response = await fetch(`/api/ticks?symbol=${symbol}`, {
          cache: "no-store",
        });
        if (!response.ok) throw new Error("ticks failed");
        const payload = (await response.json()) as TickSnapshot;
        if (!cancelled) setTicks(payload);
      } catch {
        if (!cancelled) setTicks(null);
      }
    };

    const schedule = () => {
      window.clearTimeout(timer);
      const delay = isAShareSessionOpen() ? MINUTE_REFRESH_MS : MINUTE_IDLE_MS;
      timer = window.setTimeout(() => {
        void load().finally(() => {
          if (!cancelled) schedule();
        });
      }, delay);
    };

    void load().finally(() => {
      if (!cancelled) schedule();
    });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [period, quote.stock.symbol]);

  const minuteBars = useMemo(() => {
    if (period === "minute") {
      return (minuteCache.minute ?? []).filter((bar) =>
        isContinuousSessionMinute(bar.time),
      );
    }
    if (period === "5d") {
      return (minuteCache["5d"] ?? []).filter((bar) =>
        isContinuousSessionMinute(bar.time),
      );
    }
    return [];
  }, [minuteCache, period]);
  const auctionBars = useMemo(
    () => (minuteCache.minute ?? []).filter((bar) => isAuctionMinute(bar.time)),
    [minuteCache.minute],
  );
  const auctionRangeBars = useMemo(() => {
    const ticks = minuteCache.auctionTicks ?? [];
    if (ticks.length === 0) return auctionBars;
    const preClose = auctionBars[0]?.preClose ?? null;
    return ticks.map((tick) => ({
      time: tick.time,
      open: tick.price,
      high: tick.price,
      low: tick.price,
      close: tick.price,
      preClose,
      change: null,
      pctChg: null,
      volume: tick.matchVolume,
      amount: null,
      turnoverRate: null,
      turnoverRateF: null,
      volumeRatio: null,
    }));
  }, [auctionBars, minuteCache.auctionTicks]);
  const dailyBars = useMemo(
    () => withIntradayDailyBar(quote.bars, minuteCache.minute ?? []),
    [minuteCache.minute, quote.bars],
  );
  const bars = useMemo(() => {
    if (isMinutePeriod(period)) return minuteBars;
    return barsForPeriod(dailyBars, period);
  }, [dailyBars, minuteBars, period]);

  const latest = bars.at(-1) ?? quote.latest;
  const bar = hover ?? latest;
  const displayBar = useMemo(() => {
    if (period === "minute" && auctionHover) {
      const preClose =
        auctionBars[0]?.preClose ?? quote.latest?.preClose ?? null;
      const change = preClose == null ? null : auctionHover.price - preClose;
      return {
        time: auctionHover.time,
        open: auctionHover.price,
        high: auctionHover.price,
        low: auctionHover.price,
        close: auctionHover.price,
        preClose,
        change,
        pctChg:
          preClose && preClose !== 0 && change != null
            ? (change / preClose) * 100
            : null,
        volume: auctionHover.matchVolume,
        amount: null,
        turnoverRate: null,
        turnoverRateF: null,
        volumeRatio: null,
      } satisfies KlineBar;
    }
    if (period === "minute") {
      return sessionQuote(minuteCache.minute ?? bars, bar);
    }
    if (isMinutePeriod(period)) return sessionQuote(bars, bar);
    return bar;
  }, [auctionBars, auctionHover, bar, bars, minuteCache.minute, period, quote.latest?.preClose]);
  const pct = displayBar?.pctChg ?? null;
  const minutePeriod = period === "minute" || period === "5d" ? period : null;
  const loadingMinute =
    minutePeriod !== null &&
    (minutePeriod === "minute"
      ? (minuteCache.minute ?? []).length === 0
      : minuteBars.length === 0) &&
    !minuteError[minutePeriod];
  const failedMinute = minutePeriod !== null && Boolean(minuteError[minutePeriod]);
  const klinePeriod = period === "day" || period === "week" || period === "month";
  const showMinuteSide =
    period === "minute" && (orderBook !== null || ticks !== null);
  const hideRightScale =
    period === "minute" || showMinuteSide || (klinePeriod && showChips);

  function changeSubCount(count: number) {
    savePrefs({
      mainOverlay,
      subIndicators: fillSubIndicators(subIndicators, count),
      showChips,
    });
  }

  function changeSubIndicator(index: number, next: SubIndicator) {
    const copy = [...subIndicators];
    const existing = copy.indexOf(next);
    if (existing >= 0 && existing !== index) {
      copy[existing] = copy[index] ?? next;
    }
    copy[index] = next;
    savePrefs({ mainOverlay, subIndicators: copy, showChips });
  }

  async function toggleWatchlist() {
    if (watchBusy) return;
    setWatchBusy(true);
    try {
      const response = watched
        ? await fetch(`/api/watchlist?symbol=${quote.stock.symbol}`, { method: "DELETE" })
        : await fetch("/api/watchlist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ symbol: quote.stock.symbol }),
          });
      if (!response.ok) return;
      setWatched(!watched);
      notifyWatchlistChanged();
    } finally {
      setWatchBusy(false);
    }
  }

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 border-b border-hairline bg-canvas px-3 py-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[21px] font-semibold tracking-[0.231px]">
                {quote.stock.name}
              </h1>
              {notice ? (
                <span className="caption shrink-0 font-normal text-ink-muted-48">{notice}</span>
              ) : null}
              <span className="shrink-0 text-primary">{quote.stock.code}</span>
              <button
                type="button"
                onClick={() => {
                  void toggleWatchlist();
                }}
                className={`shrink-0 rounded-[var(--radius-btn)] px-2 py-0.5 text-[12px] leading-4 ${
                  watched
                    ? "bg-primary text-on-primary"
                    : "border border-hairline text-ink"
                }`}
              >
                {watched ? "已自选" : "加自选"}
              </button>
            </div>
            <div className="mt-1 flex items-baseline gap-2 whitespace-nowrap">
              <span className={`font-mono text-[28px] leading-none tabular-nums ${toneClass(pct)}`}>
                {formatPrice(displayBar?.close)}
              </span>
              <span className={`font-mono text-[17px] font-semibold leading-none tabular-nums ${toneClass(pct)}`}>
                {formatChange(displayBar?.change)}
              </span>
              <span className={`font-mono text-[17px] font-semibold leading-none tabular-nums ${toneClass(pct)}`}>
                {formatPct(pct)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-icon shrink-0"
            aria-label="关闭"
          >
            <CloseIcon />
          </button>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-x-3 gap-y-1 text-[12px] leading-4">
          <Metric
            label={period === "day" || isMinutePeriod(period) ? "今开" : "开盘"}
            value={formatPrice(displayBar?.open)}
          />
          <Metric label="最高" value={formatPrice(displayBar?.high)} tone="up" />
          <Metric label="最低" value={formatPrice(displayBar?.low)} tone="down" />
          <Metric label="昨收" value={formatPrice(displayBar?.preClose)} />
          <Metric
            label={auctionHover ? "匹配量" : "成交量"}
            value={formatVolume(displayBar?.volume)}
          />
          <Metric
            label={auctionHover ? "未匹配量" : "成交额"}
            value={
              auctionHover
                ? formatVolume(auctionHover.unmatchedVolume)
                : formatAmount(displayBar?.amount)
            }
          />
          <Metric
            label="换手"
            value={
              displayBar?.turnoverRate == null
                ? "--"
                : `${displayBar.turnoverRate.toFixed(2)}%`
            }
          />
          <Metric label="量比" value={formatPrice(displayBar?.volumeRatio)} />
        </div>
      </div>

      <div className="relative z-30 shrink-0 overflow-visible border-b border-hairline px-3 py-1.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1 overflow-x-auto">
            <Switcher
              items={PERIODS}
              value={period}
              onChange={(next) => {
                setHover(null);
                setAuctionHover(null);
                setSettingsOpen(false);
                setPeriod(next);
              }}
            />
          </div>
          {klinePeriod ? (
            <button
              type="button"
              aria-label={showChips ? "隐藏筹码" : "显示筹码"}
              aria-pressed={showChips}
              onClick={() =>
                savePrefs({
                  mainOverlay,
                  subIndicators,
                  showChips: !showChips,
                })
              }
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-btn)] ${
                showChips
                  ? "bg-primary text-on-primary"
                  : "border border-hairline text-ink"
              }`}
            >
              <ChipIcon />
            </button>
          ) : null}
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="设置"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((current) => !current)}
              className={`flex h-8 w-8 items-center justify-center rounded-[var(--radius-btn)] ${
                settingsOpen
                  ? "bg-primary text-on-primary"
                  : "border border-hairline text-ink"
              }`}
            >
              <GearIcon />
            </button>
            {settingsOpen ? (
              <div className="absolute right-0 top-9 z-50 w-52 theme-card border border-hairline bg-canvas p-4">
                <div className="mb-2 caption text-ink-muted-48">副图指标数量</div>
                <div className="flex gap-1">
                  {SUB_COUNTS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => changeSubCount(count)}
                      className={`min-w-8 rounded-[var(--radius-btn)] px-2 py-1 caption ${
                        subIndicators.length === count
                          ? "bg-primary text-on-primary"
                          : "border border-hairline text-ink"
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
                <div className="mt-2 caption text-ink-muted-48">
                  当前 {subIndicators.map((item) => item.toUpperCase()).join(" / ")}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 bg-canvas">
        {period === "minute" ? (
          <AuctionChart
            bars={auctionBars}
            ticks={minuteCache.auctionTicks ?? []}
            preClose={auctionBars[0]?.preClose ?? quote.latest?.preClose ?? null}
            limitUp={minuteCache.limitUp ?? null}
            limitDown={minuteCache.limitDown ?? null}
            openPrice={bars[0]?.close ?? null}
            layout={minuteLayout}
            onHover={setAuctionHover}
          />
        ) : null}
        <div
          className={`relative min-h-0 min-w-0 flex-1 ${period === "minute" ? "" : "p-1"}`}
        >
          {period === "minute" && minuteLayout ? (
            <svg className="pointer-events-none absolute inset-0 z-[6] h-full w-full">
              <MinuteLimitLines
                layout={minuteLayout}
                limitUp={minuteCache.limitUp ?? null}
                limitDown={minuteCache.limitDown ?? null}
              />
              {minuteLayout.openX != null &&
              minuteLayout.openY != null &&
              minuteLayout.openX > 0.5 ? (
                <>
                  {minuteLayout.zeroY != null ? (
                    <line
                      x1={0}
                      x2={minuteLayout.openX}
                      y1={minuteLayout.zeroY}
                      y2={minuteLayout.zeroY}
                      stroke="var(--ink)"
                      strokeOpacity="0.72"
                      strokeDasharray="4 3"
                    />
                  ) : null}
                  <line
                    x1={0}
                    y1={minuteLayout.openY}
                    x2={minuteLayout.openX}
                    y2={minuteLayout.openY}
                    stroke="var(--primary)"
                    strokeWidth="1.8"
                  />
                </>
              ) : null}
            </svg>
          ) : null}
          {loadingMinute ? (
            <div className="flex h-full items-center justify-center caption text-ink-muted-48">
              正在加载{PERIOD_LABEL[period]}…
            </div>
          ) : failedMinute ? (
            <div className="flex h-full items-center justify-center caption text-ink-muted-48">
              {PERIOD_LABEL[period]}暂时无法加载，请稍后重试。
            </div>
          ) : period === "minute" && bars.length === 0 ? (
            <div className="flex h-full items-center justify-center caption text-ink-muted-48">
              连续竞价开始后显示分时。
            </div>
          ) : (
            <KlineChart
              key={`${quote.stock.symbol}-${period}-${subIndicators.join("-")}-${mainOverlay}-${hideRightScale ? "side" : "full"}-${showChips ? "chips" : "plain"}`}
              bars={bars}
              period={period}
              mainOverlay={mainOverlay}
              subIndicators={subIndicators}
              hideRightScale={hideRightScale}
              showChips={klinePeriod && showChips}
              chipBars={dailyBars}
              auctionBars={period === "minute" ? auctionRangeBars : undefined}
              onMinuteLayout={period === "minute" ? handleMinuteLayout : undefined}
              onHover={handleHover}
              onMainOverlayChange={(next) =>
                savePrefs({ mainOverlay: next, subIndicators, showChips })
              }
              onSubIndicatorChange={changeSubIndicator}
            />
          )}
        </div>
        {showMinuteSide ? <MinuteSidePanel book={orderBook} ticks={ticks} /> : null}
      </div>
    </section>
  );
}

function sessionQuote(bars: KlineBar[], point: KlineBar | null): KlineBar | null {
  if (!point || bars.length === 0) return point;
  const day = point.time.slice(0, 10);
  const dayBars = bars.filter(
    (item) =>
      item.time.startsWith(day) &&
      (isContinuousSessionMinute(item.time) || isAuctionMinute(item.time)),
  );
  if (dayBars.length === 0) return point;
  const first = dayBars[0];
  let high = first.high;
  let low = first.low;
  let volume = 0;
  let amount = 0;
  for (const item of dayBars) {
    high = Math.max(high, item.high);
    low = Math.min(low, item.low);
    volume += item.volume ?? 0;
    amount += item.amount ?? 0;
  }
  const preClose = first.preClose;
  const change = preClose == null ? point.change : point.close - preClose;
  const pctChg =
    preClose == null || preClose === 0 || change == null
      ? point.pctChg
      : (change / preClose) * 100;
  return {
    ...point,
    open: first.open,
    high,
    low,
    preClose,
    change,
    pctChg,
    volume,
    amount,
  };
}

function ChipIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="8" y="2" width="6" height="1.6" rx="0.4" fill="currentColor" />
      <rect x="5" y="5.2" width="9" height="1.6" rx="0.4" fill="currentColor" />
      <rect x="3" y="8.4" width="11" height="1.6" rx="0.4" fill="currentColor" />
      <rect x="6" y="11.6" width="8" height="1.6" rx="0.4" fill="currentColor" />
    </svg>
  );
}

function Switcher<T extends string>({
  items,
  value,
  onChange,
}: {
  items: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex shrink-0 flex-nowrap gap-1">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onChange(item.id)}
          className={`shrink-0 whitespace-nowrap rounded-[var(--radius-btn)] px-3 py-1 caption ${
            value === item.id
              ? "bg-primary text-on-primary"
              : "border border-hairline text-ink"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function Metric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-ink-muted-48">{label}</span>
      <span
        className={`truncate font-mono tabular-nums ${
          tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-ink"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

async function fetchMinuteSnapshot(symbol: string, days: 1 | 5) {
  const response = await fetch(`/api/minute?symbol=${symbol}&days=${days}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error("minute failed");
  return (await response.json()) as MinuteSnapshot;
}

function MinuteLimitLines({
  layout,
  limitUp,
  limitDown,
}: {
  layout: MinuteChartLayout;
  limitUp: number | null;
  limitDown: number | null;
}) {
  const pane = layout.panes[0];
  if (!pane) return null;
  const paneBottom = pane.top + pane.height;
  const lines = [
    limitUp == null ? null : { y: minutePriceY(layout, limitUp), color: "var(--up)" },
    limitDown == null
      ? null
      : { y: minutePriceY(layout, limitDown), color: "var(--down)" },
  ].filter(
    (item): item is { y: number; color: string } =>
      item != null && item.y >= pane.top - 1 && item.y <= paneBottom + 1,
  );
  return (
    <>
      {lines.map((line) => (
        <line
          key={line.color}
          x1={0}
          x2="100%"
          y1={line.y}
          y2={line.y}
          stroke={line.color}
          strokeOpacity="0.45"
          strokeDasharray="4 3"
        />
      ))}
    </>
  );
}

function sameMinuteLayout(
  current: MinuteChartLayout | null,
  next: MinuteChartLayout | null,
) {
  if (current === next) return true;
  if (!current || !next) return false;
  return (
    current.zeroY === next.zeroY &&
    current.openX === next.openX &&
    current.openY === next.openY &&
    current.priceMin === next.priceMin &&
    current.priceMax === next.priceMax &&
    current.yForMin === next.yForMin &&
    current.yForMax === next.yForMax &&
    current.panes.length === next.panes.length &&
    current.panes.every(
      (pane, index) =>
        pane.top === next.panes[index]?.top &&
        pane.height === next.panes[index]?.height,
    )
  );
}

function sameAuctionTicks(
  current: AuctionTick[] | undefined,
  next: AuctionTick[] | undefined,
) {
  const left = current ?? [];
  const right = next ?? [];
  if (left.length !== right.length) return false;
  const prev = left.at(-1);
  const last = right.at(-1);
  return (
    prev?.time === last?.time &&
    prev?.price === last?.price &&
    prev?.matchVolume === last?.matchVolume &&
    prev?.unmatchedVolume === last?.unmatchedVolume &&
    prev?.unmatchedSide === last?.unmatchedSide
  );
}

function sameMinuteBars(current: KlineBar[] | undefined, next: KlineBar[]) {
  if (!current || current.length !== next.length) return false;
  const prev = current.at(-1);
  const last = next.at(-1);
  return (
    prev?.time === last?.time &&
    prev?.close === last?.close &&
    prev?.high === last?.high &&
    prev?.low === last?.low &&
    prev?.volume === last?.volume &&
    prev?.avgPrice === last?.avgPrice
  );
}

function fillSubIndicators(current: SubIndicator[], count: number): SubIndicator[] {
  if (count <= current.length) return current.slice(0, count);
  const next = [...current];
  for (const item of SUB_INDICATORS) {
    if (next.length >= count) break;
    if (!next.includes(item.id)) next.push(item.id);
  }
  return next;
}

const DEFAULT_PREFS: ChartPrefs = {
  mainOverlay: "ma",
  subIndicators: DEFAULT_SUBS,
  showChips: false,
};

const prefsListeners = new Set<() => void>();

function subscribePrefs(listener: () => void) {
  prefsListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    prefsListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function getServerPrefs(): ChartPrefs {
  return DEFAULT_PREFS;
}

let cachedPrefsRaw: string | null = null;
let cachedPrefs: ChartPrefs = DEFAULT_PREFS;

function getPrefsSnapshot(): ChartPrefs {
  const raw = window.localStorage.getItem(PREFS_KEY);
  if (raw === cachedPrefsRaw) return cachedPrefs;
  cachedPrefsRaw = raw;
  cachedPrefs = parsePrefs(raw);
  return cachedPrefs;
}

function parsePrefs(raw: string | null): ChartPrefs {
  if (!raw) return DEFAULT_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<ChartPrefs>;
    const mainOverlay =
      parsed.mainOverlay === "boll" || parsed.mainOverlay === "bbi" || parsed.mainOverlay === "ma"
        ? parsed.mainOverlay
        : "ma";
    const allowed = new Set(SUB_INDICATORS.map((item) => item.id));
    const subIndicators = (parsed.subIndicators ?? [])
      .filter((item): item is SubIndicator => allowed.has(item as SubIndicator))
      .filter((item, index, list) => list.indexOf(item) === index)
      .slice(0, 4);
    return {
      mainOverlay,
      subIndicators: subIndicators.length > 0 ? subIndicators : DEFAULT_SUBS,
      showChips: Boolean(parsed.showChips),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(prefs: ChartPrefs) {
  const raw = JSON.stringify(prefs);
  try {
    window.localStorage.setItem(PREFS_KEY, raw);
  } catch {
    // ignore quota / private mode
  }
  cachedPrefsRaw = raw;
  cachedPrefs = prefs;
  prefsListeners.forEach((listener) => listener());
}
