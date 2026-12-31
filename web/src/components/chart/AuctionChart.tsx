"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

import { formatPrice } from "@/lib/market/format";
import {
  minutePriceY,
  type MinuteChartLayout,
} from "@/components/chart/KlineChart";
import type { AuctionTick, KlineBar } from "@/types/market";

export function AuctionChart({
  bars,
  ticks,
  preClose,
  limitUp,
  limitDown,
  openPrice,
  layout,
  onHover,
}: {
  bars: KlineBar[];
  ticks: AuctionTick[];
  preClose: number | null;
  limitUp: number | null;
  limitDown: number | null;
  openPrice: number | null;
  layout: MinuteChartLayout | null;
  onHover?: (tick: AuctionTick | null) => void;
}) {
  const rawPoints = ticks.length > 0 ? ticks : ticksFromBars(bars);
  const points = rawPoints;
  const pricePane = layout?.panes[0];
  const volumePane = layout?.panes[1];
  const rootRef = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(148);
  const [hover, setHover] = useState<AuctionTick | null>(null);
  const volumePoints = rawPoints;

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const update = () => setWidth(Math.max(1, node.clientWidth));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const left = 4;
  const plotW = Math.max(8, width - left - 2);

  function pickTick(event: PointerEvent<HTMLElement>) {
    if (!layout || points.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    let nearest = points[0];
    let best = Number.POSITIVE_INFINITY;
    for (const point of points) {
      const distance = Math.abs(xOf(point.time, left, plotW) - x);
      if (distance < best) {
        best = distance;
        nearest = point;
      }
    }
    setHover(nearest);
    onHover?.(nearest);
  }

  function clearHover() {
    setHover(null);
    onHover?.(null);
  }

  const hoverX = hover ? xOf(hover.time, left, plotW) : null;
  const hoverY = hover && layout ? minutePriceY(layout, hover.price) : null;

  return (
    <aside
      ref={rootRef}
      className="relative h-full w-[112px] shrink-0 cursor-crosshair border-r border-hairline bg-canvas md:w-[140px]"
      onPointerMove={pickTick}
      onPointerLeave={clearHover}
    >
      {layout && pricePane && points.length > 0 ? (
        <svg className="absolute inset-0 h-full w-full" aria-label="集合竞价走势">
          <line
            x1={xOfTime("09:20:00", left, plotW)}
            x2={xOfTime("09:20:00", left, plotW)}
            y1={pricePane.top}
            y2={
              volumePane
                ? volumePane.top + volumePane.height
                : pricePane.top + pricePane.height
            }
            stroke="var(--ink)"
            strokeOpacity="0.55"
            strokeDasharray="3 3"
          />
          <AuctionPrice
            points={points}
            layout={layout}
            pane={pricePane}
            openPrice={openPrice}
            preClose={preClose}
            limitUp={limitUp}
            limitDown={limitDown}
            width={width}
            left={left}
            plotW={plotW}
          />
          {volumePane ? (
            <AuctionVolume
              points={volumePoints}
              pane={volumePane}
              width={width}
              left={left}
              plotW={plotW}
              barWidth={layout.volumeBarWidth}
            />
          ) : null}
          {hoverX != null ? (
            <line
              x1={hoverX}
              x2={hoverX}
              y1={pricePane.top}
              y2={
                volumePane
                  ? volumePane.top + volumePane.height
                  : pricePane.top + pricePane.height
              }
              stroke="var(--ink-muted-48)"
              strokeDasharray="2 2"
            />
          ) : null}
          {hoverY != null ? (
            <line
              x1={0}
              x2={width}
              y1={hoverY}
              y2={hoverY}
              stroke="var(--ink-muted-48)"
              strokeDasharray="2 2"
            />
          ) : null}
        </svg>
      ) : (
        <div className="flex h-full items-center justify-center caption text-ink-muted-48">
          {points.length === 0 ? "暂无竞价" : ""}
        </div>
      )}
    </aside>
  );
}

function AuctionPrice({
  points,
  layout,
  pane,
  openPrice,
  preClose,
  limitUp,
  limitDown,
  width,
  left,
  plotW,
}: {
  points: AuctionTick[];
  layout: MinuteChartLayout;
  pane: { top: number; height: number };
  openPrice: number | null;
  preClose: number | null;
  limitUp: number | null;
  limitDown: number | null;
  width: number;
  left: number;
  plotW: number;
}) {
  const yOf = (price: number) => minutePriceY(layout, price);
  const linePoints = points.map((point) => ({
    x: xOf(point.time, left, plotW),
    y: yOf(point.price),
  }));
  const lastPoint = linePoints.at(-1);
  const openY = openPrice == null ? lastPoint?.y : yOf(openPrice);
  const line = linePoints.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`);
  if (lastPoint && openY != null) {
    line.push(`${width.toFixed(1)},${openY.toFixed(1)}`);
  }
  const paneBottom = pane.top + pane.height;
  const labels = [
    limitUp == null ? null : { price: limitUp, y: yOf(limitUp), color: "var(--up)" },
    preClose == null || layout.zeroY == null
      ? null
      : { price: preClose, y: layout.zeroY, color: "var(--ink)" },
    limitDown == null
      ? null
      : { price: limitDown, y: yOf(limitDown), color: "var(--down)" },
  ].filter(
    (item): item is { price: number; y: number; color: string } =>
      item != null && item.y >= pane.top - 1 && item.y <= paneBottom + 1,
  );

  return (
    <g>
      {labels.map((label) => (
        <line
          key={`line-${label.price}`}
          x1={0}
          x2={width}
          y1={label.y}
          y2={label.y}
          stroke={label.color}
          strokeOpacity={label.color === "var(--ink)" ? 0.72 : 0.45}
          strokeDasharray="4 3"
        />
      ))}
      {labels.map((label) => {
        const textY = Math.min(paneBottom - 3, Math.max(pane.top + 10, label.y + 3));
        return (
          <rect
            key={`bg-${label.price}`}
            x={2}
            y={textY - 9}
            width={46}
            height={12}
            fill="var(--canvas)"
            opacity="0.9"
          />
        );
      })}
      <polyline
        fill="none"
        stroke="var(--primary)"
        strokeWidth="1.8"
        points={line.join(" ")}
      />
      {labels.map((label) => {
        const textY = Math.min(paneBottom - 3, Math.max(pane.top + 10, label.y + 3));
        return (
          <text
            key={label.price}
            x={3}
            y={textY}
            fill={label.color}
            fontSize="10"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          >
            {formatPrice(label.price)}
          </text>
        );
      })}
    </g>
  );
}

function AuctionVolume({
  points,
  pane,
  width,
  left,
  plotW,
  barWidth,
}: {
  points: AuctionTick[];
  pane: { top: number; height: number };
  width: number;
  left: number;
  plotW: number;
  barWidth: number;
}) {
  const top = pane.top;
  const bottom = pane.top + pane.height;
  const mid = pane.top + pane.height * 0.5;
  const upperH = Math.max(8, mid - top);
  const lowerH = Math.max(8, bottom - mid);
  const volumeMax = Math.max(
    1,
    ...points.map((point) =>
      Math.max(point.matchVolume ?? 0, point.unmatchedVolume ?? 0),
    ),
  );
  const barW = Math.max(0.4, barWidth || 1.2);

  return (
    <g>
      <line x1={0} x2={width} y1={mid} y2={mid} stroke="var(--hairline)" />
      {points.map((point) => {
        const x = xOf(point.time, left, plotW);
        const unmatched = Math.round(point.unmatchedVolume ?? 0);
        const matched = point.matchVolume ?? 0;
        const unmatchedH =
          unmatched > 0 ? Math.max(1.25, (unmatched / volumeMax) * upperH) : 0;
        const matchedH =
          matched > 0 ? Math.max(1.25, (matched / volumeMax) * lowerH) : 0;
        const sideColor = auctionSideColor(point.unmatchedSide);
        return (
          <g key={point.time}>
            {unmatched > 0 ? (
              <rect
                x={x - barW / 2}
                y={top}
                width={barW}
                height={unmatchedH}
                fill={sideColor}
              />
            ) : null}
            {matched > 0 ? (
              <rect
                x={x - barW / 2}
                y={bottom - matchedH}
                width={barW}
                height={matchedH}
                fill={sideColor}
                opacity="0.88"
              />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

function auctionSideColor(side: AuctionTick["unmatchedSide"]) {
  if (side === "sell") return "var(--down)";
  if (side === "buy") return "var(--up)";
  return "var(--ink-muted-48)";
}

function ticksFromBars(bars: KlineBar[]): AuctionTick[] {
  return bars.map((bar) => ({
    time: bar.time.length === 16 ? `${bar.time}:00` : bar.time,
    price: bar.close,
    matchVolume: bar.matchVolume ?? null,
    unmatchedVolume: bar.unmatchedVolume ?? null,
    unmatchedSide: bar.unmatchedSide ?? null,
  }));
}

function xOf(time: string, left: number, plotW: number): number {
  return xOfTime(time.slice(11), left, plotW);
}

function xOfTime(clock: string, left: number, plotW: number): number {
  const [hour, minute, second] = clock.split(":").map(Number);
  const seconds = hour * 3600 + minute * 60 + (second || 0);
  const start = 9 * 3600 + 15 * 60;
  const end = 9 * 3600 + 25 * 60;
  const ratio = Math.min(1, Math.max(0, (seconds - start) / (end - start)));
  return left + ratio * plotW;
}
