import Link from "next/link";

import { FeaturedQuotes } from "@/components/landing/FeaturedQuotes";
import { LandingDeepLink } from "@/components/landing/LandingDeepLink";
import { OpenQuoteButton } from "@/components/landing/OpenQuoteButton";
import { ProductPreview } from "@/components/landing/ProductPreview";
import { SiteChrome } from "@/components/site/SiteChrome";
import type { StockListItem } from "@/types/market";

export function LandingPage({
  featured,
  initialSymbol,
}: {
  featured: StockListItem[];
  initialSymbol?: string;
}) {
  const spotlight = featured[0]?.symbol ?? "sh600519";

  return (
    <SiteChrome>
      <LandingDeepLink symbol={initialSymbol} />

      <section className="bg-canvas px-6 py-20 text-center">
        <p className="caption-strong text-primary">本地行情</p>
        <h1 className="hero-display mx-auto mt-3">把每一笔行情看清楚。</h1>
        <p className="lead mx-auto mt-4 max-w-[18em] text-ink">日线、分时和技术指标，打开就能用。</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <Link href="/market" className="btn-store-hero">
            浏览全部股票
          </Link>
          <OpenQuoteButton symbol={spotlight} label="打开一只股票" variant="secondary" />
          <Link href="/settings" className="text-[17px] text-primary">
            设置
          </Link>
        </div>
        <ProductPreview quote={featured[0]} />
      </section>

      <section id="intraday" className="bg-surface-tile-1 px-6 py-20 text-center text-on-dark">
        <h2 className="display-lg">分时按交易时段铺开。</h2>
        <p className="lead mx-auto mt-4 max-w-[22em] text-body-muted">
          开盘未走完时，曲线停在当前时刻，时间轴仍覆盖全天。
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <OpenQuoteButton symbol={spotlight} label="查看分时" />
          <Link href="/market" className="text-[17px] text-primary-on-dark">
            从列表里选一只
          </Link>
        </div>
      </section>

      <section id="indicators" className="bg-canvas-parchment px-6 py-20 text-center">
        <h2 className="display-lg">主图一个指标，幅图最多四个。</h2>
        <p className="lead mx-auto mt-4 max-w-[24em]">
          MA、BOLL、BBI 放在主图，MACD、成交量等放在幅图，需要时再打开设置。
        </p>
        <div className="mt-8">
          <Link href="/market" className="btn-primary">
            去行情里试用
          </Link>
        </div>
      </section>

      <section className="bg-canvas px-6 py-20">
        <div className="mx-auto mb-12 max-w-[980px] text-center">
          <h2 className="display-lg">三件事，一次做完。</h2>
          <p className="lead mt-4">列表、详情和分时缓存，都围着同一只股票转。</p>
        </div>
        <div className="mx-auto grid max-w-[980px] gap-5 md:grid-cols-3">
          <article className="theme-card border border-hairline bg-canvas p-6">
            <h3 className="text-[17px] font-semibold leading-[1.24] tracking-[-0.374px]">全部股票</h3>
            <p className="mt-3 text-[17px] leading-[1.47] tracking-[-0.374px] text-ink-muted-80">
              本地已入库的标的按页展示，带最新价和涨跌幅，点一行就能打开详情。
            </p>
            <Link href="/market" className="mt-4 inline-block text-[17px] text-primary">
              进入列表
            </Link>
          </article>
          <article className="theme-card border border-hairline bg-canvas p-6">
            <h3 className="text-[17px] font-semibold leading-[1.24] tracking-[-0.374px]">详情弹窗</h3>
            <p className="mt-3 text-[17px] leading-[1.47] tracking-[-0.374px] text-ink-muted-80">
              首页、列表和搜索共用同一套详情窗口，看完关掉就能回到原来的位置。
            </p>
          </article>
          <article className="theme-card border border-hairline bg-canvas p-6">
            <h3 className="text-[17px] font-semibold leading-[1.24] tracking-[-0.374px]">本地分时</h3>
            <p className="mt-3 text-[17px] leading-[1.47] tracking-[-0.374px] text-ink-muted-80">
              分时数据保存在浏览器本地。再次打开同一只股票时，先用已有数据，再后台刷新。
            </p>
          </article>
        </div>
      </section>

      <section className="bg-surface-tile-2 px-6 py-20">
        <div className="mx-auto mb-12 max-w-[980px] text-center text-on-dark">
          <h2 className="display-lg">先看这几只。</h2>
          <p className="lead mt-4 text-body-muted">点开卡片，就会弹出同一套股票详情。</p>
        </div>
        <FeaturedQuotes items={featured} />
      </section>
    </SiteChrome>
  );
}
