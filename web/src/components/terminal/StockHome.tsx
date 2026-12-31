"use client";

import Link from "next/link";
import { useEffect } from "react";

import { SiteChrome } from "@/components/site/SiteChrome";
import { useQuoteModal } from "@/components/terminal/QuoteModalProvider";
import { SymbolSearch } from "@/components/terminal/SymbolSearch";
import {
  formatPct,
  formatPrice,
  marketLabel,
  toneClass,
} from "@/lib/market/format";
import type { StockListPage } from "@/types/market";

type Props = {
  data: StockListPage;
  initialSymbol?: string;
};

export function StockHome({ data, initialSymbol }: Props) {
  const { openQuote } = useQuoteModal();
  const pageCount = Math.max(1, Math.ceil(data.total / data.pageSize));

  useEffect(() => {
    if (initialSymbol) openQuote(initialSymbol);
  }, [initialSymbol, openQuote]);

  return (
    <SiteChrome category="全部股票" ctaHref="/" ctaLabel="返回首页">
      <div className="bg-canvas-parchment px-5 py-12">
        <div className="mx-auto max-w-[980px]">
          <div className="mb-8 flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div>
              <h1 className="display-lg">全部股票</h1>
              <p className="caption mt-3 text-ink-muted-48">
                共 {data.total} 只 · 第 {data.page}/{pageCount} 页
              </p>
            </div>
            <div className="w-full max-w-md">
              <SymbolSearch />
            </div>
          </div>

          <form className="mb-6 flex flex-wrap items-center gap-3" action="/market" method="get">
            <input
              name="q"
              defaultValue={data.q}
              placeholder="筛选代码 / 名称"
              className="search-pill max-w-xs"
            />
            <button type="submit" className="btn-pearl">
              筛选
            </button>
          </form>

          <div className="overflow-hidden theme-card border border-hairline bg-canvas">
            <table className="w-full border-collapse text-[17px] tracking-[-0.374px]">
              <thead className="bg-canvas-parchment text-[14px] font-semibold tracking-[-0.224px] text-ink-muted-48">
                <tr>
                  <th className="px-6 py-4 text-left font-semibold">代码</th>
                  <th className="px-6 py-4 text-left font-semibold">名称</th>
                  <th className="px-6 py-4 text-left font-semibold">市场</th>
                  <th className="px-6 py-4 text-right font-semibold">最新价</th>
                  <th className="px-6 py-4 text-right font-semibold">涨跌幅</th>
                  <th className="px-6 py-4 text-right font-semibold">日期</th>
                </tr>
              </thead>
              <tbody>
                {data.items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-ink-muted-48">
                      没有匹配的股票
                    </td>
                  </tr>
                ) : (
                  data.items.map((item) => (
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
                      <td className="px-6 py-4 text-right text-ink-muted-48">
                        {item.tradeDate ?? "--"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-6 flex items-center justify-end gap-3">
            <PageLink
              disabled={data.page <= 1}
              href={pageHref(data.page - 1, data.q)}
              label="上一页"
            />
            <PageLink
              disabled={data.page >= pageCount}
              href={pageHref(data.page + 1, data.q)}
              label="下一页"
            />
          </div>
        </div>
      </div>
    </SiteChrome>
  );
}

function pageHref(page: number, q: string) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (q) params.set("q", q);
  const query = params.toString();
  return query ? `/market?${query}` : "/market";
}

function PageLink({
  href,
  label,
  disabled,
}: {
  href: string;
  label: string;
  disabled: boolean;
}) {
  if (disabled) {
    return <span className="btn-pearl pointer-events-none text-ink-muted-48">{label}</span>;
  }
  return (
    <Link href={href} className="btn-pearl">
      {label}
    </Link>
  );
}
