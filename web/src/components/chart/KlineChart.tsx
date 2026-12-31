"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type LogicalRange,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";

import { useThemeRevision } from "@/components/theme/ThemeProvider";
import { calcChipProfile } from "@/lib/indicators/chips";
import {
  calcIndicators,
  histAt,
  sliceByTime,
  valueAt,
} from "@/lib/indicators/calc";
import { cssVar } from "@/lib/theme/apply";
import {
  formatChange,
  formatPct,
  formatPrice,
  formatVolume,
  toneClass,
} from "@/lib/market/format";
import { isMinutePeriod } from "@/lib/market/period";
import {
  beijingMinuteTs,
  buildIntradayTimeline,
  hasAuctionBars,
  isAuctionMinute,
  type SessionSlot,
} from "@/lib/market/session";
import type { ChartPeriod, KlineBar } from "@/types/market";

export type MainOverlay = "ma" | "boll" | "bbi";
export type SubIndicator = "vol" | "macd" | "kdj" | "rsi" | "wr" | "bias";
export type MinuteChartLayout = {
  panes: Array<{ top: number; height: number }>;
  zeroY: number | null;
  openX: number | null;
  openY: number | null;
  priceMin: number;
  priceMax: number;
  yForMin: number;
  yForMax: number;
  volumeBarWidth: number;
};

export function minutePriceY(layout: MinuteChartLayout, price: number): number {
  const span = layout.priceMax - layout.priceMin || 1;
  return (
    layout.yForMax +
    ((layout.priceMax - price) / span) * (layout.yForMin - layout.yForMax)
  );
}

type Props = {
  bars: KlineBar[];
  period: ChartPeriod;
  mainOverlay: MainOverlay;
  subIndicators: SubIndicator[];
  hideRightScale?: boolean;
  showChips?: boolean;
  chipBars?: KlineBar[];
  auctionBars?: KlineBar[];
  onHover?: (bar: KlineBar | null) => void;
  onMainOverlayChange?: (value: MainOverlay) => void;
  onSubIndicatorChange?: (index: number, value: SubIndicator) => void;
  onMinuteLayout?: (layout: MinuteChartLayout | null) => void;
};

type OverlaySeries = ISeriesApi<"Line">[];
type SubSeries = Array<ISeriesApi<"Line"> | ISeriesApi<"Histogram">>;
type PaneBox = { top: number; height: number };
type PickerTarget = { kind: "main" } | { kind: "sub"; index: number };

function chartPalette() {
  return {
    up: cssVar("--up", "#d70015"),
    down: cssVar("--down", "#248a3d"),
    canvas: cssVar("--canvas", "#ffffff"),
    ink: cssVar("--ink", "#1d1d1f"),
    muted: cssVar("--ink-muted-48", "#7a7a7a"),
    hairline: cssVar("--hairline", "#e0e0e0"),
    primary: cssVar("--primary", "#0066cc"),
  };
}
const INITIAL_BARS = 160;
const LOAD_BATCH = 160;
const LOAD_THRESHOLD = 12;
const DEFAULT_VIEW_BARS: Record<ChartPeriod, number> = {
  minute: 0,
  "5d": 0,
  day: 90,
  week: 72,
  month: 48,
};
const CHIP_PANE_WIDTH = 156;

function chipRightOffset(
  hideRightScale: boolean,
  isIntraday: boolean,
): number {
  if (isIntraday) return 0;
  return hideRightScale ? 6 : 4;
}

export const MAIN_OVERLAYS: { id: MainOverlay; label: string }[] = [
  { id: "ma", label: "MA" },
  { id: "boll", label: "BOLL" },
  { id: "bbi", label: "BBI" },
];

export const SUB_INDICATORS: { id: SubIndicator; label: string }[] = [
  { id: "vol", label: "成交量" },
  { id: "macd", label: "MACD" },
  { id: "kdj", label: "KDJ" },
  { id: "rsi", label: "RSI" },
  { id: "wr", label: "WR" },
  { id: "bias", label: "BIAS" },
];

const SUB_TITLES: Record<SubIndicator, string> = {
  vol: "VOL",
  macd: "MACD",
  kdj: "KDJ",
  rsi: "RSI",
  wr: "WR",
  bias: "BIAS",
};

const MAIN_TITLES: Record<MainOverlay, string> = {
  ma: "MA",
  boll: "BOLL",
  bbi: "BBI",
};

export function KlineChart({
  bars,
  period,
  mainOverlay,
  subIndicators,
  hideRightScale = false,
  showChips = false,
  chipBars,
  auctionBars = [],
  onHover,
  onMainOverlayChange,
  onSubIndicatorChange,
  onMinuteLayout,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dayMarksRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const priceRef = useRef<ISeriesApi<"Area"> | null>(null);
  const avgRef = useRef<ISeriesApi<"Line"> | null>(null);
  const pctRef = useRef<ISeriesApi<"Line"> | null>(null);
  const overlayRef = useRef<OverlaySeries>([]);
  const subRef = useRef<SubSeries[]>([]);
  const loadedCountRef = useRef(0);
  const pendingRangeRef = useRef<LogicalRange | null>(null);
  const loadingMoreRef = useRef(false);
  const rangeReadyRef = useRef(false);
  const userMovedRef = useRef(false);
  const onHoverRef = useRef(onHover);
  const loadedBarsRef = useRef<KlineBar[]>([]);
  const barsRef = useRef(bars);
  const auctionBarsRef = useRef(auctionBars);
  const rangeBarsRef = useRef(bars);
  const onMinuteLayoutRef = useRef(onMinuteLayout);
  const paintRef = useRef<() => void>(() => {});
  const fittingRef = useRef(false);
  const timelineLengthRef = useRef(0);

  const isIntraday = isMinutePeriod(period);
  const showDayMarks = period === "5d";
  const themeKey = useThemeRevision();
  const [loadedCount, setLoadedCount] = useState(() =>
    isIntraday ? bars.length : Math.min(INITIAL_BARS, bars.length),
  );
  const [hoverTime, setHoverTime] = useState<string | undefined>(undefined);
  const [paneBoxes, setPaneBoxes] = useState<PaneBox[]>([]);
  const [scaleTick, setScaleTick] = useState(0);
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const [chipRange, setChipRange] = useState<{ from: number; to: number } | null>(
    null,
  );

  const indicators = useMemo(() => calcIndicators(bars), [bars]);
  const loadedBars = useMemo(() => {
    if (isIntraday || loadedCount >= bars.length) return bars;
    return bars.slice(-loadedCount);
  }, [bars, isIntraday, loadedCount]);

  useEffect(() => {
    onHoverRef.current = onHover;
    auctionBarsRef.current = auctionBars;
    onMinuteLayoutRef.current = onMinuteLayout;
  }, [auctionBars, onHover, onMinuteLayout]);

  const hasBars = bars.length > 0;

  useEffect(() => {
    barsRef.current = bars;
    loadedBarsRef.current = loadedBars;
  }, [bars, loadedBars]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !hasBars) return;

    const palette = chartPalette();
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: palette.canvas },
        textColor: palette.muted,
        fontFamily: "var(--font-body), sans-serif",
        fontSize: 12,
        attributionLogo: false,
        panes: {
          separatorColor: palette.hairline,
          separatorHoverColor: palette.primary,
        },
      },
      localization: {
        locale: "zh-CN",
        timeFormatter: (time: Time) => formatChartTime(time, isIntraday),
      },
      grid: {
        vertLines: { color: palette.hairline },
        horzLines: { color: palette.hairline },
      },
      leftPriceScale: {
        visible: false,
        borderColor: palette.hairline,
        minimumWidth: 0,
        ticksVisible: false,
        tickMarkDensity: isIntraday ? 1.4 : 2.5,
      },
      rightPriceScale: {
        visible: period === "minute" ? false : !hideRightScale,
        borderColor: palette.hairline,
        minimumWidth: period === "minute" || hideRightScale ? 0 : 78,
        ticksVisible: period === "minute" ? false : !hideRightScale,
        tickMarkDensity: isIntraday ? 1.4 : 2.5,
        ensureEdgeTickMarksVisible: isIntraday,
      },
      timeScale: {
        borderColor: palette.hairline,
        timeVisible: isIntraday,
        secondsVisible: false,
        rightOffset: chipRightOffset(hideRightScale, isIntraday),
        barSpacing: period === "5d" ? 3 : isIntraday ? 5 : 8,
        minBarSpacing: isIntraday ? 0.15 : 0.5,
        shiftVisibleRangeOnNewBar: false,
        fixLeftEdge: isIntraday,
        // Keep the right edge free on 分时/5日 so trailing session whitespace
        // through 15:00 stays visible while the day is still in progress.
        fixRightEdge: !isIntraday,
        lockVisibleTimeRangeOnResize: isIntraday,
        tickMarkFormatter: isIntraday ? formatIntradayTick : undefined,
      },
      handleScroll: {
        mouseWheel: !isIntraday,
        pressedMouseMove: !isIntraday,
        horzTouchDrag: !isIntraday,
        vertTouchDrag: false,
      },
      handleScale: isIntraday
        ? false
        : {
            axisPressedMouseMove: true,
            mouseWheel: true,
            pinch: true,
          },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: palette.primary, labelBackgroundColor: palette.primary },
        horzLine: { color: palette.primary, labelBackgroundColor: palette.primary },
      },
    });

    let candle: ISeriesApi<"Candlestick"> | null = null;
    let price: ISeriesApi<"Area"> | null = null;
    let avg: ISeriesApi<"Line"> | null = null;
    let pct: ISeriesApi<"Line"> | null = null;
    let overlays: OverlaySeries = [];
    const basePrice = sessionBasePrice(barsRef.current);

    if (isIntraday) {
      const priceScaleId = hideRightScale ? "intraday" : "right";
      price = chart.addSeries(AreaSeries, {
        priceScaleId,
        lineColor: palette.primary,
        topColor: `${palette.primary}2e`,
        bottomColor: `${palette.primary}05`,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        autoscaleInfoProvider: () =>
          symmetricRange(rangeBarsRef.current, sessionBasePrice(barsRef.current)),
      });
      avg = chart.addSeries(LineSeries, {
        priceScaleId,
        ...lineStyle(palette.muted, 2),
        lastValueVisible: false,
        autoscaleInfoProvider: () =>
          symmetricRange(rangeBarsRef.current, sessionBasePrice(barsRef.current)),
      });
      pct = chart.addSeries(LineSeries, {
        color: "rgba(0,0,0,0)",
        lineWidth: 1,
        priceScaleId: "left",
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: {
          type: "custom",
          formatter: (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(2)}%`,
        },
        autoscaleInfoProvider: () =>
          symmetricPercentRange(
            rangeBarsRef.current,
            sessionBasePrice(barsRef.current),
          ),
      });
      if (basePrice != null) {
        price.createPriceLine({
          price: basePrice,
          color: zeroAxisColor(palette.ink),
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: !hideRightScale,
          title: hideRightScale ? "" : "0",
        });
        pct.createPriceLine({
          price: 0,
          color: zeroAxisColor(palette.ink),
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: "",
        });
      }
      if (hideRightScale) {
        chart.priceScale("intraday").applyOptions({
          autoScale: true,
          scaleMargins: { top: 0.08, bottom: 0.08 },
        });
      }
    } else {
      const priceScaleId = hideRightScale ? "kline" : "right";
      candle = chart.addSeries(CandlestickSeries, {
        priceScaleId,
        upColor: palette.up,
        downColor: palette.down,
        wickUpColor: palette.up,
        wickDownColor: palette.down,
        borderVisible: false,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      overlays = createOverlaySeries(chart, mainOverlay, priceScaleId);
      if (hideRightScale) {
        chart.priceScale("kline").applyOptions({
          autoScale: true,
          scaleMargins: { top: 0.08, bottom: 0.08 },
        });
      }
    }

    const subs = subIndicators.map((indicator, index) =>
      createSubSeries(chart, indicator, index + 1),
    );
    if (period === "minute") {
      subs[0]?.[0]?.priceScale().applyOptions({
        autoScale: true,
        scaleMargins: { top: 0.16, bottom: 0 },
      });
    }

    const applyDefaultRange = () => {
      if (isIntraday || userMovedRef.current) return;
      const count = loadedCountRef.current;
      if (count <= 0) return;
      const offset = chipRightOffset(hideRightScale, isIntraday);
      chart.timeScale().applyOptions({ rightOffset: offset });
      const to = count - 1 + offset;
      const from = Math.max(0, count - DEFAULT_VIEW_BARS[period]);
      chart.timeScale().setVisibleLogicalRange({ from, to });
    };
    const paintOverlays = () => {
      paintSessionMarks(
        chart,
        loadedBarsRef.current,
        dayMarksRef.current,
        showDayMarks,
        false,
      );
      setPaneBoxes(readPaneBoxes(chart));
      setScaleTick((current) => current + 1);
      onMinuteLayoutRef.current?.(
        isIntraday && period === "minute"
          ? readMinuteLayout(
              chart,
              price,
              loadedBarsRef.current,
              rangeBarsRef.current,
            )
          : null,
      );
    };
    paintRef.current = paintOverlays;

    let layoutTries = 0;
    let layoutFrame = 0;
    let layoutTimer = 0;
    const layoutPanes = () => {
      layoutChartPanes(chart, container.clientHeight, subIndicators.length);
      paintOverlays();
      const subPane = chart.panes()[1];
      if (
        subIndicators.length > 0 &&
        (!subPane || subPane.getHeight() < 30) &&
        layoutTries < 50
      ) {
        layoutTries += 1;
        layoutTimer = window.setTimeout(layoutPanes, 50);
      }
    };
    layoutPanes();
    layoutFrame = requestAnimationFrame(layoutPanes);
    applyDefaultRange();
    const observer = new ResizeObserver(layoutPanes);
    observer.observe(container);
    const markMoved = () => {
      userMovedRef.current = true;
    };
    container.addEventListener("pointerdown", markMoved);
    container.addEventListener("wheel", markMoved, { passive: true });

    chartRef.current = chart;
    candleRef.current = candle;
    priceRef.current = price;
    avgRef.current = avg;
    pctRef.current = pct;
    overlayRef.current = overlays;
    subRef.current = subs;
    loadedCountRef.current = 0;
    rangeReadyRef.current = false;
    userMovedRef.current = false;

    const handleCrosshair = (param: MouseEventParams<Time>) => {
      const nextBar = param.time
        ? findBar(barsRef.current, param.time) ?? null
        : null;
      setHoverTime((current) =>
        current === nextBar?.time ? current : nextBar?.time,
      );
      onHoverRef.current?.(nextBar);
    };

    const handleRange = (range: LogicalRange | null) => {
      paintOverlays();
      if (!isIntraday && range) {
        setChipRange((current) =>
          current &&
          Math.abs(current.from - range.from) < 0.01 &&
          Math.abs(current.to - range.to) < 0.01
            ? current
            : { from: range.from, to: range.to },
        );
      }
      if (isIntraday) {
        if (fittingRef.current) return;
        fittingRef.current = true;
        showFullSession(chart, timelineLengthRef.current);
        fittingRef.current = false;
        return;
      }
      if (
        !rangeReadyRef.current ||
        !userMovedRef.current ||
        !range ||
        loadingMoreRef.current
      ) {
        return;
      }
      if (range.from > LOAD_THRESHOLD) return;
      if (loadedCountRef.current >= barsRef.current.length) return;
      loadingMoreRef.current = true;
      pendingRangeRef.current = range;
      setLoadedCount((current) =>
        Math.min(barsRef.current.length, current + LOAD_BATCH),
      );
    };

    chart.subscribeCrosshairMove(handleCrosshair);
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRange);

    return () => {
      cancelAnimationFrame(layoutFrame);
      window.clearTimeout(layoutTimer);
      observer.disconnect();
      container.removeEventListener("pointerdown", markMoved);
      container.removeEventListener("wheel", markMoved);
      const currentRange = chart.timeScale().getVisibleLogicalRange();
      if (currentRange) pendingRangeRef.current = currentRange;
      chart.unsubscribeCrosshairMove(handleCrosshair);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRange);
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      priceRef.current = null;
      avgRef.current = null;
      pctRef.current = null;
      overlayRef.current = [];
      subRef.current = [];
      paintRef.current = () => {};
    };
  }, [hasBars, hideRightScale, isIntraday, mainOverlay, period, showChips, showDayMarks, subIndicators, themeKey]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || loadedBars.length === 0) return;
    barsRef.current = bars;
    auctionBarsRef.current = auctionBars;
    rangeBarsRef.current =
      auctionBars.length > 0 ? [...auctionBars, ...bars] : bars;

    const previousCount = loadedCountRef.current;
    const added = Math.max(0, loadedBars.length - previousCount);
    const visibleTimes = new Set(loadedBars.map((bar) => bar.time));
    const includeAuction = false;
    const timeline = isIntraday
      ? buildIntradayTimeline(loadedBars, includeAuction)
      : [];
    timelineLengthRef.current = timeline.length;
    const chartBars = isIntraday ? barsForIntradayChart(loadedBars) : loadedBars;
    const barsByTime = new Map(chartBars.map((bar) => [bar.time, bar]));

    if (isIntraday) {
      priceRef.current?.setData(
        timeline.map((slot) => {
          const bar = barsByTime.get(slot.time);
          return bar
            ? { time: slot.ts as UTCTimestamp, value: bar.close }
            : { time: slot.ts as UTCTimestamp };
        }),
      );
      avgRef.current?.setData(
        timeline.map((slot) => {
          const bar = barsByTime.get(slot.time);
          return bar?.avgPrice != null
            ? { time: slot.ts as UTCTimestamp, value: bar.avgPrice }
            : { time: slot.ts as UTCTimestamp };
        }),
      );
      const basePrice = sessionBasePrice(loadedBars);
      pctRef.current?.setData(
        timeline.map((slot) => {
          const bar = barsByTime.get(slot.time);
          if (!bar || basePrice == null || basePrice === 0) {
            return { time: slot.ts as UTCTimestamp };
          }
          return {
            time: slot.ts as UTCTimestamp,
            value: ((bar.close - basePrice) / basePrice) * 100,
          };
        }),
      );
    } else {
      candleRef.current?.setData(
        loadedBars.map((bar) => ({
          time: bar.time,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
        })),
      );
      applyOverlayData(overlayRef.current, indicators, visibleTimes, mainOverlay);
    }

    subIndicators.forEach((indicator, index) => {
      applySubData(
        subRef.current[index] ?? [],
        indicators,
        visibleTimes,
        indicator,
        timeline,
        chartBars,
        isIntraday,
      );
    });

    const pending = pendingRangeRef.current;
    if (isIntraday) {
      showFullSession(chart, timeline.length);
    } else if (previousCount === 0) {
      const offset = chipRightOffset(hideRightScale, isIntraday);
      chart.timeScale().applyOptions({ rightOffset: offset });
      const to = loadedBars.length - 1 + offset;
      const from = Math.max(0, loadedBars.length - DEFAULT_VIEW_BARS[period]);
      chart.timeScale().setVisibleLogicalRange({ from, to });
    } else if (pending && added > 0) {
      chart.timeScale().setVisibleLogicalRange({
        from: pending.from + added,
        to: pending.to + added,
      });
    } else if (pending) {
      chart.timeScale().setVisibleLogicalRange(pending);
    }

    loadedCountRef.current = loadedBars.length;
    pendingRangeRef.current = null;
    loadingMoreRef.current = false;
    rangeReadyRef.current = true;
    paintRef.current();
  }, [
    bars,
    loadedBars,
    indicators,
    mainOverlay,
    subIndicators,
    hideRightScale,
    isIntraday,
    period,
    showChips,
    themeKey,
    auctionBars,
  ]);

  const chipSource = useMemo(
    () => visibleChipBars(loadedBars, chipBars ?? bars, period, chipRange),
    [bars, chipBars, chipRange, loadedBars, period],
  );

  if (bars.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        该周期暂无行情数据。
      </div>
    );
  }

  const stamp = hoverTime ?? loadedBars.at(-1)?.time;
  const hoverBar = stamp
    ? loadedBars.find((item) => item.time === stamp)
    : loadedBars.at(-1);
  const quoteBar = hoverBar ?? loadedBars.at(-1) ?? null;
  const quoteChange =
    quoteBar?.change ??
    (quoteBar?.preClose != null ? quoteBar.close - quoteBar.preClose : null);
  const quotePct =
    quoteBar?.pctChg ??
    (quoteBar?.preClose && quoteChange != null
      ? (quoteChange / quoteBar.preClose) * 100
      : null);
  const pickerBox =
    picker?.kind === "main"
      ? paneBoxes[0]
      : picker?.kind === "sub"
        ? paneBoxes[picker.index + 1]
        : undefined;
  const chipPrice = hoverBar?.close ?? loadedBars.at(-1)?.close ?? null;
  const chips =
    showChips && !isIntraday ? calcChipProfile(chipSource, chipPrice) : null;

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      <div
        ref={containerRef}
        data-kline-chart
        tabIndex={0}
        role="application"
        aria-label="K线图区域"
        className={`h-full w-full outline-none ${
          isIntraday ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"
        }`}
      />
      <div
        ref={dayMarksRef}
        className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
      />
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {paneBoxes[0] && isIntraday ? (
          <div
            className="pointer-events-none absolute left-2 flex max-w-[calc(100%-8px)] items-center gap-2 overflow-hidden whitespace-nowrap bg-canvas/80 px-1.5 py-0.5 font-mono text-[11px] leading-4"
            style={{ top: paneBoxes[0].top + 4 }}
          >
            <span className="text-ink-muted-48">
              均价：{formatPrice(quoteBar?.avgPrice)}
            </span>
            <span className={toneClass(quotePct)}>
              最新：{formatPrice(quoteBar?.close)}
            </span>
            <span className={toneClass(quoteChange)}>{formatChange(quoteChange)}</span>
            <span className={toneClass(quotePct)}>{formatPct(quotePct)}</span>
          </div>
        ) : null}
        {paneBoxes[0] && !isIntraday ? (
          <LegendBox top={paneBoxes[0].top}>
            <PickerButton
              label={MAIN_TITLES[mainOverlay]}
              onClick={() =>
                setPicker((current) =>
                  current?.kind === "main" ? null : { kind: "main" },
                )
              }
            />
            <MainValues
              mainOverlay={mainOverlay}
              indicators={indicators}
              time={stamp}
            />
          </LegendBox>
        ) : null}
        {subIndicators.map((indicator, index) => {
          const box = paneBoxes[index + 1];
          if (!box) return null;
          return (
            <LegendBox key={`${indicator}-${index}`} top={box.top}>
              <PickerButton
                label={SUB_TITLES[indicator]}
                onClick={() =>
                  setPicker((current) =>
                    current?.kind === "sub" && current.index === index
                      ? null
                      : { kind: "sub", index },
                  )
                }
              />
              <SubValues
                indicator={indicator}
                indicators={indicators}
                time={stamp}
                volume={hoverBar?.volume}
              />
            </LegendBox>
          );
        })}
      </div>
      {picker && pickerBox ? (
        <>
          <button
            type="button"
            aria-label="关闭指标选择"
            className="absolute inset-0 z-20 cursor-default bg-transparent"
            onClick={() => setPicker(null)}
          />
          <div
            className="theme-card absolute z-30 min-w-[108px] border border-hairline bg-canvas py-1"
            style={{ top: pickerBox.top + 24, left: 8 }}
          >
            {(picker.kind === "main" ? MAIN_OVERLAYS : SUB_INDICATORS).map((item) => {
              const active =
                picker.kind === "main"
                  ? item.id === mainOverlay
                  : item.id === subIndicators[picker.index];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (picker.kind === "main") {
                      onMainOverlayChange?.(item.id as MainOverlay);
                    } else {
                      onSubIndicatorChange?.(picker.index, item.id as SubIndicator);
                    }
                    setPicker(null);
                  }}
                  className={`block w-full px-3 py-1.5 text-left text-xs ${
                    active ? "bg-primary text-on-primary" : "text-ink-muted-48 hover:bg-canvas-parchment hover:text-ink"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      </div>
      {chips ? (
        <aside
          className="flex shrink-0 flex-col border-l border-hairline bg-canvas"
          style={{ width: CHIP_PANE_WIDTH }}
        >
          {paneBoxes[0] ? (
            <ChipOverlay
              profile={chips}
              pane={paneBoxes[0]}
              seriesRef={candleRef}
              currentPrice={chipPrice}
              scaleTick={scaleTick}
            />
          ) : (
            <div className="min-h-0 flex-1" />
          )}
          <ChipStats profile={chips} />
        </aside>
      ) : null}
    </div>
  );
}

function LegendBox({
  top,
  children,
}: {
  top: number;
  children: ReactNode;
}) {
  return (
    <div
      className="pointer-events-auto absolute left-2 flex max-w-[calc(100%-8px)] items-center gap-2 overflow-hidden whitespace-nowrap bg-canvas/80 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-ink"
      style={{ top: top + 4 }}
    >
      {children}
    </div>
  );
}

function PickerButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="rounded-full border border-hairline px-1.5 py-0.5 text-[11px] text-ink hover:border-primary hover:text-primary"
    >
      {label} ▾
    </button>
  );
}

function MainValues({
  mainOverlay,
  indicators,
  time,
}: {
  mainOverlay: MainOverlay;
  indicators: ReturnType<typeof calcIndicators>;
  time: string | undefined;
}) {
  if (mainOverlay === "bbi") {
    return <span className="text-primary">BBI {formatPrice(valueAt(indicators.bbi, time))}</span>;
  }
  if (mainOverlay === "boll") {
    return (
      <>
        <span className="text-primary">UP {formatPrice(valueAt(indicators.bollUpper, time))}</span>
        <span className="text-ink">MID {formatPrice(valueAt(indicators.bollMid, time))}</span>
        <span className="text-ink-muted-48">LOW {formatPrice(valueAt(indicators.bollLower, time))}</span>
      </>
    );
  }
  return (
    <>
      <span className="text-primary">MA5 {formatPrice(valueAt(indicators.ma5, time))}</span>
      <span className="text-ink">MA10 {formatPrice(valueAt(indicators.ma10, time))}</span>
      <span className="text-ink-muted-48">MA20 {formatPrice(valueAt(indicators.ma20, time))}</span>
    </>
  );
}

function SubValues({
  indicator,
  indicators,
  time,
  volume,
}: {
  indicator: SubIndicator;
  indicators: ReturnType<typeof calcIndicators>;
  time: string | undefined;
  volume: number | null | undefined;
}) {
  if (indicator === "vol") {
    return <span>{formatVolume(volume)}</span>;
  }
  if (indicator === "macd") {
    const macd = histAt(indicators.macd, time);
    return (
      <>
        <span>DIF {formatPrice(valueAt(indicators.dif, time), 3)}</span>
        <span className="text-primary">DEA {formatPrice(valueAt(indicators.dea, time), 3)}</span>
        <span className={macd !== null && macd >= 0 ? "text-up" : "text-down"}>
          MACD {formatPrice(macd, 3)}
        </span>
      </>
    );
  }
  if (indicator === "kdj") {
    return (
      <>
        <span>K {formatPrice(valueAt(indicators.k, time))}</span>
        <span className="text-primary">D {formatPrice(valueAt(indicators.d, time))}</span>
        <span className="text-ink-muted-48">J {formatPrice(valueAt(indicators.j, time))}</span>
      </>
    );
  }
  if (indicator === "rsi") {
    return (
      <>
        <span>RSI6 {formatPrice(valueAt(indicators.rsi6, time))}</span>
        <span className="text-primary">RSI12 {formatPrice(valueAt(indicators.rsi12, time))}</span>
        <span className="text-ink-muted-48">RSI24 {formatPrice(valueAt(indicators.rsi24, time))}</span>
      </>
    );
  }
  if (indicator === "wr") {
    return <span className="text-primary">WR10 {formatPrice(valueAt(indicators.wr10, time))}</span>;
  }
  return (
    <>
      <span>BIAS6 {formatPrice(valueAt(indicators.bias6, time))}</span>
      <span className="text-primary">BIAS12 {formatPrice(valueAt(indicators.bias12, time))}</span>
      <span className="text-ink-muted-48">BIAS24 {formatPrice(valueAt(indicators.bias24, time))}</span>
    </>
  );
}

function zeroAxisColor(ink: string): string {
  if (ink.startsWith("#") && (ink.length === 7 || ink.length === 4)) {
    const hex =
      ink.length === 4
        ? `#${ink[1]}${ink[1]}${ink[2]}${ink[2]}${ink[3]}${ink[3]}`
        : ink;
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},0.72)`;
  }
  return ink;
}

function readMinuteLayout(
  chart: IChartApi,
  price: ISeriesApi<"Area"> | null,
  bars: KlineBar[],
  rangeBars: KlineBar[],
): MinuteChartLayout | null {
  if (!price || bars.length === 0) return null;
  const basePrice = sessionBasePrice(bars);
  const range = symmetricRange(rangeBars, basePrice);
  if (!range) return null;
  const yForMin = price.priceToCoordinate(range.priceRange.minValue);
  const yForMax = price.priceToCoordinate(range.priceRange.maxValue);
  if (yForMin == null || yForMax == null) return null;
  const first = bars[0];
  const openX =
    first?.ts != null ? chart.timeScale().timeToCoordinate(first.ts as Time) : null;
  const openY = first ? price.priceToCoordinate(first.close) : null;
  return {
    panes: readPaneBoxes(chart),
    zeroY: basePrice == null ? null : price.priceToCoordinate(basePrice),
    openX: openX == null ? null : Number(openX),
    openY: openY == null ? null : Number(openY),
    priceMin: range.priceRange.minValue,
    priceMax: range.priceRange.maxValue,
    yForMin: Number(yForMin),
    yForMax: Number(yForMax),
    volumeBarWidth: volumeBarWidth(chart, bars),
  };
}

function volumeBarWidth(chart: IChartApi, bars: KlineBar[]): number {
  const measured = measureHistogramWidth(chart);
  if (measured != null) return measured;

  const pixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  let spacing = 0;
  for (let index = 1; index < bars.length; index += 1) {
    const previous = bars[index - 1]?.ts;
    const current = bars[index]?.ts;
    if (previous == null || current == null) continue;
    const left = chart.timeScale().timeToCoordinate(previous as Time);
    const right = chart.timeScale().timeToCoordinate(current as Time);
    if (left == null || right == null) continue;
    spacing = Math.abs(Number(right) - Number(left));
    if (spacing > 0) break;
  }
  if (spacing <= 0) {
    const range = chart.timeScale().getVisibleLogicalRange();
    const width = chart.timeScale().width();
    if (!range || width <= 0) return 1.2;
    spacing = width / Math.max(1, range.to - range.from);
  }
  const raw = Math.round(spacing * pixelRatio);
  const gap = Math.ceil(spacing * pixelRatio) <= 1 ? 0 : Math.max(1, Math.floor(pixelRatio));
  return Math.max(0.4, (raw - gap) / pixelRatio);
}

function measureHistogramWidth(chart: IChartApi): number | null {
  const canvas = [...chart.chartElement().querySelectorAll("canvas")].find(
    (item) => item.clientHeight >= 80 && item.clientHeight <= 180,
  );
  if (!canvas || canvas.clientWidth <= 0) return null;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const pixelRatio = canvas.width / canvas.clientWidth;
  const image = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const widths: number[] = [];
  let start = -1;
  for (let x = 0; x <= canvas.width; x += 1) {
    let hit = false;
    if (x < canvas.width) {
      for (let y = 0; y < canvas.height; y += 1) {
        const index = (y * canvas.width + x) * 4;
        const red = image[index];
        const green = image[index + 1];
        const blue = image[index + 2];
        const alpha = image[index + 3];
        if (alpha > 30 && ((red > 150 && green < 140 && blue < 140) || (green > 110 && red < 140 && blue < 140))) {
          hit = true;
          break;
        }
      }
    }
    if (hit && start < 0) start = x;
    if (!hit && start >= 0) {
      const css = (x - start) / pixelRatio;
      if (css > 0 && css < 6) widths.push(css);
      start = -1;
    }
  }
  if (widths.length === 0) return null;
  widths.sort((left, right) => left - right);
  return Math.max(0.4, widths[Math.floor(widths.length / 2)] ?? 1.2);
}

function readPaneBoxes(chart: IChartApi): PaneBox[] {
  const boxes: PaneBox[] = [];
  let top = 0;
  for (const pane of chart.panes()) {
    const height = pane.getHeight();
    boxes.push({ top, height });
    top += height + 1;
  }
  return boxes;
}

function showFullSession(chart: IChartApi, slotCount: number) {
  if (slotCount <= 0) return;
  chart.timeScale().setVisibleLogicalRange({ from: 0, to: slotCount - 1 });
}

function chartTime(bar: KlineBar): Time {
  return (bar.ts ?? bar.time) as Time;
}

function findBar(bars: KlineBar[], time: Time): KlineBar | undefined {
  if (typeof time === "number") {
    return bars.find((bar) => bar.ts === time);
  }
  const key = String(time);
  return bars.find((bar) => bar.time === key);
}

function formatChartTime(time: Time, isIntraday: boolean): string {
  if (typeof time === "number") {
    const date = new Date(time * 1000);
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  }
  return isIntraday ? String(time) : String(time);
}

function formatIntradayTick(time: Time, tickMarkType: TickMarkType): string | null {
  if (typeof time !== "number") return String(time);
  const parts = shanghaiParts(time);
  if (
    tickMarkType === TickMarkType.Year ||
    tickMarkType === TickMarkType.Month ||
    tickMarkType === TickMarkType.DayOfMonth
  ) {
    return `${parts.month}-${parts.day}`;
  }
  return `${parts.hour}:${parts.minute}`;
}

function shanghaiParts(unix: number) {
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(unix * 1000));
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
  };
}

function ChipOverlay({
  profile,
  pane,
  seriesRef,
  currentPrice,
  scaleTick,
}: {
  profile: ReturnType<typeof calcChipProfile>;
  pane: PaneBox;
  seriesRef: { current: ISeriesApi<"Candlestick"> | null };
  currentPrice: number | null;
  scaleTick: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeKey = useThemeRevision();

  useEffect(() => {
    const canvas = canvasRef.current;
    const series = seriesRef.current;
    if (!canvas || !series) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const visible = profile.bins
      .flatMap((bin) => {
        const y = series.priceToCoordinate(bin.price);
        if (y == null || y < 0 || y > height) return [];
        return [{ bin, y: Number(y) }];
      })
      .sort((left, right) => left.y - right.y);
    const maxVolume = Math.max(...visible.map((item) => item.bin.volume), 1);
    const up = cssVar("--up", "#d70015");
    const down = cssVar("--down", "#248a3d");
    for (let index = 0; index < visible.length; index += 1) {
      const item = visible[index];
      const next = visible[index + 1];
      const prev = visible[index - 1];
      const topGap = prev ? (item.y - prev.y) / 2 : next ? (next.y - item.y) / 2 : 1;
      const bottomGap = next ? (next.y - item.y) / 2 : prev ? (item.y - prev.y) / 2 : 1;
      const barTop = item.y - Math.max(0.6, topGap);
      const barHeight = Math.max(1.2, topGap + bottomGap);
      const barWidth = Math.max(1, (item.bin.volume / maxVolume) * (width - 2));
      ctx.globalAlpha = 0.88;
      ctx.fillStyle =
        currentPrice != null && item.bin.price <= currentPrice ? up : down;
      ctx.fillRect(width - barWidth, barTop, barWidth, barHeight);
    }
  }, [profile, seriesRef, currentPrice, pane.height, pane.top, themeKey, scaleTick]);

  return (
    <div
      className="pointer-events-none relative shrink-0 bg-canvas"
      style={{ height: pane.height, marginTop: pane.top }}
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  );
}

function ChipStats({
  profile,
}: {
  profile: ReturnType<typeof calcChipProfile>;
}) {
  const [range, setRange] = useState<"70" | "90">("90");
  const selectedRange = range === "70" ? profile.range70 : profile.range90;
  const selectedConcentration =
    range === "70" ? profile.concentration70 : profile.concentration90;

  return (
    <div className="min-h-0 flex-1 overflow-auto border-t border-hairline bg-canvas px-2 py-1.5">
      <Stat label="获利比例" value={formatRatio(profile.profitRatio)} />
      <Stat label="平均成本" value={formatChipPrice(profile.avgCost)} />
      <div className="mb-1 flex items-center gap-1">
        {(["70", "90"] as const).map((item) => {
          const active = range === item;
          return (
            <button
              key={item}
              type="button"
              aria-pressed={active}
              onClick={() => setRange(item)}
              className={`h-5 min-w-8 rounded-[var(--radius-btn)] px-1.5 text-[11px] ${
                active
                  ? "bg-primary text-on-primary"
                  : "bg-canvas-parchment text-ink-muted-48 hover:text-ink"
              }`}
            >
              {item}%
            </button>
          );
        })}
      </div>
      <Stat label="集中度" value={formatRatio(selectedConcentration)} />
      <Stat label="价格区间" value={formatRange(selectedRange)} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-2 text-[11px] leading-4">
      <span className="shrink-0 text-ink-muted-48">{label}：</span>
      <span className="min-w-0 truncate text-right font-mono tabular-nums text-ink">{value}</span>
    </div>
  );
}

function formatRatio(value: number | null): string {
  if (value == null) return "--";
  return `${(value * 100).toFixed(1)}%`;
}

function formatChipPrice(value: number | null): string {
  if (value == null) return "--";
  return value >= 100 ? value.toFixed(0) : value.toFixed(2);
}

function formatRange(value: [number, number] | null): string {
  if (!value) return "--";
  const digits = value[1] >= 100 ? 0 : 2;
  return `${value[0].toFixed(digits)}-${value[1].toFixed(digits)}`;
}

function lineStyle(color: string, width: 1 | 2 = 1) {
  return {
    color,
    lineWidth: width,
    priceLineVisible: false,
    lastValueVisible: false,
  };
}

function createOverlaySeries(
  chart: IChartApi,
  mainOverlay: MainOverlay,
  priceScaleId: string,
): OverlaySeries {
  const palette = chartPalette();
  if (mainOverlay === "bbi") {
    return [
      chart.addSeries(LineSeries, { ...lineStyle(palette.primary, 2), priceScaleId }),
    ];
  }
  return [
    chart.addSeries(LineSeries, { ...lineStyle(palette.primary, 2), priceScaleId }),
    chart.addSeries(LineSeries, { ...lineStyle(palette.ink, 2), priceScaleId }),
    chart.addSeries(LineSeries, { ...lineStyle(palette.muted, 2), priceScaleId }),
  ];
}

function createSubSeries(
  chart: IChartApi,
  subIndicator: SubIndicator,
  paneIndex: number,
): SubSeries {
  if (subIndicator === "vol") {
    return [
      chart.addSeries(
        HistogramSeries,
        {
          priceFormat: { type: "volume" },
          lastValueVisible: false,
          priceLineVisible: false,
        },
        paneIndex,
      ),
    ];
  }
  const palette = chartPalette();
  if (subIndicator === "macd") {
    return [
      chart.addSeries(
        HistogramSeries,
        { lastValueVisible: false, priceLineVisible: false },
        paneIndex,
      ),
      chart.addSeries(
        LineSeries,
        { ...lineStyle(palette.ink, 2), lastValueVisible: true },
        paneIndex,
      ),
      chart.addSeries(
        LineSeries,
        { ...lineStyle(palette.primary, 2), lastValueVisible: true },
        paneIndex,
      ),
    ];
  }
  if (subIndicator === "kdj" || subIndicator === "rsi" || subIndicator === "bias") {
    return [
      chart.addSeries(
        LineSeries,
        { ...lineStyle(palette.ink, 2), lastValueVisible: true },
        paneIndex,
      ),
      chart.addSeries(
        LineSeries,
        { ...lineStyle(palette.primary, 2), lastValueVisible: true },
        paneIndex,
      ),
      chart.addSeries(
        LineSeries,
        { ...lineStyle(palette.muted, 2), lastValueVisible: true },
        paneIndex,
      ),
    ];
  }
  return [
    chart.addSeries(
      LineSeries,
      { ...lineStyle(palette.primary, 2), lastValueVisible: true },
      paneIndex,
    ),
  ];
}

function applyOverlayData(
  series: OverlaySeries,
  indicators: ReturnType<typeof calcIndicators>,
  visibleTimes: Set<string>,
  mainOverlay: MainOverlay,
) {
  if (mainOverlay === "bbi") {
    series[0]?.setData(sliceByTime(indicators.bbi, visibleTimes));
    return;
  }
  if (series.length < 3) return;
  if (mainOverlay === "ma") {
    series[0].setData(sliceByTime(indicators.ma5, visibleTimes));
    series[1].setData(sliceByTime(indicators.ma10, visibleTimes));
    series[2].setData(sliceByTime(indicators.ma20, visibleTimes));
    return;
  }
  series[0].setData(sliceByTime(indicators.bollUpper, visibleTimes));
  series[1].setData(sliceByTime(indicators.bollMid, visibleTimes));
  series[2].setData(sliceByTime(indicators.bollLower, visibleTimes));
}

function applySubData(
  series: SubSeries,
  indicators: ReturnType<typeof calcIndicators>,
  visibleTimes: Set<string>,
  subIndicator: SubIndicator,
  timeline: SessionSlot[] = [],
  bars: KlineBar[] = [],
  isIntraday = false,
) {
  const timed = <T extends { time: string }>(points: T[]) => {
    if (timeline.length > 0) {
      const byTime = new Map(points.map((point) => [point.time, point]));
      return timeline.map((slot) => {
        const point = byTime.get(slot.time);
        return point
          ? { ...point, time: slot.ts as UTCTimestamp }
          : { time: slot.ts as UTCTimestamp };
      });
    }
    return sliceByTime(points, visibleTimes).map((point) => ({
      ...point,
      time: point.time.includes(" ")
        ? (Math.floor(
            Date.parse(
              `${(point.time.length === 16 ? `${point.time}:00` : point.time).replace(" ", "T")}+08:00`,
            ) / 1000,
          ) as UTCTimestamp)
        : point.time,
    }));
  };

  if (subIndicator === "vol" && series.length >= 1) {
    series[0].setData(volumeHistogram(bars, timeline, isIntraday));
    return;
  }
  if (subIndicator === "macd" && series.length >= 3) {
    series[0].setData(timed(indicators.macd));
    series[1].setData(timed(indicators.dif));
    series[2].setData(timed(indicators.dea));
    return;
  }
  if (subIndicator === "kdj" && series.length >= 3) {
    series[0].setData(timed(indicators.k));
    series[1].setData(timed(indicators.d));
    series[2].setData(timed(indicators.j));
    return;
  }
  if (subIndicator === "rsi" && series.length >= 3) {
    series[0].setData(timed(indicators.rsi6));
    series[1].setData(timed(indicators.rsi12));
    series[2].setData(timed(indicators.rsi24));
    return;
  }
  if (subIndicator === "bias" && series.length >= 3) {
    series[0].setData(timed(indicators.bias6));
    series[1].setData(timed(indicators.bias12));
    series[2].setData(timed(indicators.bias24));
    return;
  }
  if (subIndicator === "wr" && series.length >= 1) {
    series[0].setData(timed(indicators.wr10));
  }
}

function layoutChartPanes(chart: IChartApi, height: number, subCount: number) {
  if (height <= 0) return;
  const panes = chart.panes();
  if (panes.length === 0) return;
  const mainStretch = subCount >= 4 ? 1.15 : subCount >= 2 ? 1.55 : 2.1;
  const subStretch = subCount >= 4 ? 0.5 : subCount >= 2 ? 0.56 : 0.62;
  panes[0]?.setVisible(true);
  panes[0]?.setStretchFactor(mainStretch);
  for (let i = 1; i < panes.length; i += 1) {
    panes[i]?.setVisible(true);
    panes[i]?.setStretchFactor(i <= subCount ? subStretch : 0.01);
  }
}

function sessionBasePrice(bars: KlineBar[]): number | null {
  const first = bars.find((bar) => bar.preClose != null && bar.preClose > 0);
  return first?.preClose ?? bars[0]?.close ?? null;
}

function symmetricRange(bars: KlineBar[], basePrice: number | null) {
  if (basePrice == null || bars.length === 0) return null;
  let maxDev = basePrice * 0.005;
  for (const bar of bars) {
    maxDev = Math.max(
      maxDev,
      Math.abs(bar.close - basePrice),
      Math.abs((bar.avgPrice ?? bar.close) - basePrice),
      Math.abs(bar.high - basePrice),
      Math.abs(bar.low - basePrice),
    );
  }
  const pad = maxDev * 1.08;
  return {
    priceRange: {
      minValue: basePrice - pad,
      maxValue: basePrice + pad,
    },
  };
}

function symmetricPercentRange(bars: KlineBar[], basePrice: number | null) {
  const range = symmetricRange(bars, basePrice);
  if (!range || basePrice == null || basePrice === 0) return null;
  return {
    priceRange: {
      minValue: ((range.priceRange.minValue - basePrice) / basePrice) * 100,
      maxValue: ((range.priceRange.maxValue - basePrice) / basePrice) * 100,
    },
  };
}

function volumeHistogram(
  bars: KlineBar[],
  timeline: SessionSlot[],
  isIntraday: boolean,
) {
  if (timeline.length > 0) {
    const barsByTime = new Map(bars.map((bar) => [bar.time, bar]));
    return timeline.map((slot, index) => {
      const bar = barsByTime.get(slot.time);
      if (!bar) return { time: slot.ts as UTCTimestamp };
      const prevSlot = timeline[index - 1];
      const prev = prevSlot ? barsByTime.get(prevSlot.time) : undefined;
      const up = bar.close >= (prev?.close ?? bar.close);
      return {
        time: slot.ts as UTCTimestamp,
        value: bar.volume ?? 0,
        color: up ? `${chartPalette().up}8c` : `${chartPalette().down}8c`,
      };
    });
  }
  return bars.map((bar) => {
    const up = isIntraday ? true : bar.close >= bar.open;
    return {
      time: chartTime(bar),
      value: bar.volume ?? 0,
      color: up ? `${chartPalette().up}8c` : `${chartPalette().down}8c`,
    };
  });
}

function visibleChipBars(
  periodBars: KlineBar[],
  dailyBars: KlineBar[],
  period: ChartPeriod,
  range: { from: number; to: number } | null,
): KlineBar[] {
  if (periodBars.length === 0) return [];
  const fallbackCount = DEFAULT_VIEW_BARS[period] || periodBars.length;
  const from = range
    ? Math.max(0, Math.floor(range.from))
    : Math.max(0, periodBars.length - fallbackCount);
  const to = range
    ? Math.min(periodBars.length - 1, Math.ceil(range.to))
    : periodBars.length - 1;
  if (to < from) return periodBars.slice(-1);
  const visible = periodBars.slice(from, to + 1);
  if (visible.length === 0) return [];
  if (period === "day" || dailyBars.length === 0) return visible;

  const start = visible[0]?.time.slice(0, 10) ?? "";
  const end = visible.at(-1)?.time.slice(0, 10) ?? "";
  if (!start || !end) return visible;
  const windowStart = period === "week" ? mondayOf(start) : `${start.slice(0, 7)}-01`;
  const daily = dailyBars.filter(
    (bar) => bar.time >= windowStart && bar.time <= end,
  );
  return daily.length > 0 ? daily : visible;
}

function mondayOf(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1));
  const weekday = value.getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

function barsForIntradayChart(bars: KlineBar[]): KlineBar[] {
  const byTime = new Map(bars.map((bar) => [bar.time, bar]));
  const mapped: KlineBar[] = [];
  for (const bar of bars) {
    const clock = bar.time.slice(11, 16);
    if (clock >= "09:26" && clock <= "09:29") {
      const openTime = `${bar.time.slice(0, 10)} 09:30`;
      if (!byTime.has(openTime)) {
        mapped.push({ ...bar, time: openTime, ts: beijingMinuteTs(openTime) });
      }
      continue;
    }
    if (isAuctionMinute(bar.time) || clock >= "09:30") mapped.push(bar);
  }
  return mapped;
}

function paintSessionMarks(
  chart: IChartApi,
  bars: KlineBar[],
  host: HTMLDivElement | null,
  showDayMarks: boolean,
  showAuctionMark: boolean,
) {
  if (!host) return;
  host.replaceChildren();
  if (bars.length === 0) return;
  if (showAuctionMark && hasAuctionBars(bars)) {
    paintAuctionMark(chart, bars, host);
  }
  if (!showDayMarks) return;

  const scale = chart.timeScale();
  const width = host.clientWidth;
  const height = Math.max(0, host.clientHeight - 28);
  const mainHeight = chart.panes()[0]?.getHeight() ?? height;
  const starts: Array<{ day: string; ts: number }> = [];
  let prevDay = "";
  for (const bar of bars) {
    const day = bar.time.slice(0, 10);
    if (day === prevDay || bar.ts == null) continue;
    starts.push({ day, ts: bar.ts });
    prevDay = day;
  }

  const points = starts.map((start, index) => {
    const next = starts[index + 1];
    const x = coordinateForDay(scale, bars, start.day, start.ts);
    const nextX = next
      ? coordinateForDay(scale, bars, next.day, next.ts)
      : width;
    return { ...start, x, nextX, index };
  });

  for (const point of points) {
    if (point.x == null) continue;
    const left = Math.max(0, point.x);
    const right = Math.min(width, point.nextX ?? width);
    if (point.index % 2 === 1 && right > left) {
      const band = document.createElement("div");
      band.style.cssText = `position:absolute;left:${left}px;top:0;width:${right - left}px;height:${height}px;background:${chartPalette().primary}0d`;
      host.appendChild(band);
    }
    if (point.x >= 0 && point.x <= width) {
      const line = document.createElement("div");
      line.style.cssText = `position:absolute;left:${point.x}px;top:0;width:1px;height:${height}px;background:${chartPalette().primary}59`;
      host.appendChild(line);
    }
    const label = document.createElement("div");
    label.textContent = point.day.slice(5);
    label.style.cssText = `position:absolute;left:${Math.max(4, point.x + 6)}px;top:${Math.max(22, mainHeight - 20)}px;padding:0 4px;font:11px var(--font-body),sans-serif;color:${chartPalette().primary};background:${chartPalette().canvas}e0`;
    host.appendChild(label);
  }
}

function paintAuctionMark(
  chart: IChartApi,
  bars: KlineBar[],
  host: HTMLDivElement,
) {
  const day = bars[0]?.time.slice(0, 10);
  if (!day) return;
  const scale = chart.timeScale();
  const width = host.clientWidth;
  const height = Math.max(0, host.clientHeight - 28);
  const mainHeight = chart.panes()[0]?.getHeight() ?? height;
  const auctionTs = beijingMinuteTs(`${day} 09:15`);
  const openTs = beijingMinuteTs(`${day} 09:30`);
  const auctionX = scale.timeToCoordinate(auctionTs as UTCTimestamp);
  const openX = scale.timeToCoordinate(openTs as UTCTimestamp);
  if (openX != null && openX >= 0 && openX <= width) {
    const line = document.createElement("div");
    line.style.cssText = `position:absolute;left:${openX}px;top:0;width:1px;height:${height}px;background:${chartPalette().primary}59`;
    host.appendChild(line);
  }
  const labelX = auctionX ?? 4;
  if (labelX >= -20 && labelX <= width) {
    const label = document.createElement("div");
    label.textContent = "竞价";
    label.style.cssText = `position:absolute;left:${Math.max(4, labelX + 4)}px;top:${Math.max(22, mainHeight - 20)}px;padding:0 4px;font:11px var(--font-body),sans-serif;color:${chartPalette().primary};background:${chartPalette().canvas}e0`;
    host.appendChild(label);
  }
}

function coordinateForDay(
  scale: ReturnType<IChartApi["timeScale"]>,
  bars: KlineBar[],
  day: string,
  startTs: number,
): number | null {
  const start = scale.timeToCoordinate(startTs as UTCTimestamp);
  if (start != null) return start;
  for (const bar of bars) {
    if (!bar.time.startsWith(day) || bar.ts == null) continue;
    const x = scale.timeToCoordinate(bar.ts as UTCTimestamp);
    if (x != null) return x;
  }
  return null;
}
