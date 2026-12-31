import { formatPct, formatPrice, marketLabel, toneClass } from "@/lib/market/format";
import type { StockListItem } from "@/types/market";

export function ProductPreview({ quote }: { quote?: StockListItem }) {
  const name = quote?.name ?? "贵州茅台";
  const code = quote?.code ?? "600519";
  const market = quote ? marketLabel(quote.market) : "沪A";

  return (
    <div className="product-shadow mx-auto mt-12 w-full max-w-[860px] overflow-hidden bg-canvas">
      <div className="flex items-center justify-between gap-4 border-b border-hairline px-6 py-4">
        <div className="min-w-0">
          <div className="truncate text-[17px] font-semibold tracking-[-0.374px]">{name}</div>
          <div className="caption truncate text-ink-muted-48">
            {code} · {market} · 前复权
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className={`quote-price text-[28px] font-semibold leading-none ${toneClass(quote?.pctChg)}`}>
            {formatPrice(quote?.close)}
          </div>
          <div className={`caption quote-price mt-1 ${toneClass(quote?.pctChg)}`}>{formatPct(quote?.pctChg)}</div>
        </div>
      </div>
      <div className="bg-canvas-parchment px-6 py-5">
        <svg viewBox="0 0 800 280" className="h-auto w-full" aria-hidden="true">
          <rect width="800" height="280" fill="var(--canvas-parchment)" />
          {[40, 90, 140, 190, 240].map((y) => (
            <line key={y} x1="24" x2="776" y1={y} y2={y} stroke="var(--hairline)" />
          ))}
          {[
            [48, 168, 132, 188, 150],
            [88, 150, 118, 176, 142],
            [128, 142, 108, 168, 156],
            [168, 156, 96, 170, 118],
            [208, 118, 86, 146, 104],
            [248, 104, 78, 132, 96],
            [288, 96, 70, 128, 112],
            [328, 112, 84, 140, 98],
            [368, 98, 72, 126, 88],
            [408, 88, 64, 118, 80],
            [448, 80, 58, 112, 92],
            [488, 92, 70, 124, 86],
            [528, 86, 62, 116, 74],
            [568, 74, 52, 108, 68],
            [608, 68, 48, 102, 78],
            [648, 78, 56, 110, 70],
            [688, 70, 50, 104, 62],
            [728, 62, 44, 98, 58],
          ].map(([x, open, high, low, close]) => {
            const up = close < open;
            const color = up ? "var(--up)" : "var(--down)";
            const top = Math.min(open, close);
            const height = Math.max(8, Math.abs(close - open));
            return (
              <g key={x}>
                <line x1={x} x2={x} y1={high} y2={low} stroke={color} strokeWidth="2" />
                <rect x={x - 8} y={top} width="16" height={height} fill={color} />
              </g>
            );
          })}
          <polyline
            fill="none"
            stroke="var(--primary)"
            strokeWidth="2"
            points="48,150 88,142 128,156 168,118 208,104 248,96 288,112 328,98 368,88 408,80 448,92 488,86 528,74 568,68 608,78 648,70 688,62 728,58"
          />
        </svg>
      </div>
      <div className="flex flex-wrap gap-3 px-6 py-4">
        {["分时", "5日", "日K", "周K", "月K"].map((label, index) => (
          <span
            key={label}
            className={`whitespace-nowrap rounded-[var(--radius-btn)] px-4 py-2 text-[14px] ${
              index === 2 ? "bg-primary text-on-primary" : "border border-hairline text-ink"
            }`}
          >
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}
