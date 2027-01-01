import Link from "next/link";
import type { ReactNode } from "react";


export function SiteChrome({
  children,
  category = "澄市",
  ctaHref = "/market",
  ctaLabel = "浏览行情",
}: {
  children: ReactNode;
  category?: string;
  ctaHref?: string;
  ctaLabel?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <header className="sticky top-0 z-40">
        <div className="flex h-11 items-center justify-between bg-[var(--nav-bg)] px-5 text-[var(--nav-ink)]">
          <Link href="/" className="nav-link text-[var(--nav-ink)]">
            澄市
          </Link>
          <nav className="hidden items-center gap-5 md:flex">
            <Link href="/" className="nav-link text-[var(--nav-ink)]">
              首页
            </Link>
            <Link href="/market" className="nav-link text-[var(--nav-ink)]">
              全部股票
            </Link>
            <Link href="/watchlist" className="nav-link text-[var(--nav-ink)]">
              自选
            </Link>
            <Link href="/settings" className="nav-link text-[var(--nav-ink)]">
              设置
            </Link>
            <Link href="/docs" className="nav-link text-[var(--nav-ink)]">
              接口
            </Link>
            <Link href="/#intraday" className="nav-link text-[var(--nav-ink)]">
              分时
            </Link>
            <Link href="/#indicators" className="nav-link text-[var(--nav-ink)]">
              指标
            </Link>
          </nav>
          <div className="flex min-w-0 items-center gap-3 overflow-x-auto md:hidden">
            <Link href="/watchlist" className="nav-link text-[var(--nav-ink)]">
              自选
            </Link>
            <Link href="/market" className="nav-link text-[var(--nav-ink)]">
              行情
            </Link>
            <Link href="/settings" className="nav-link text-[var(--nav-ink)]">
              设置
            </Link>
            <Link href="/docs" className="nav-link text-[var(--nav-ink)]">
              接口
            </Link>
          </div>
        </div>
        <div className="frosted flex min-h-[52px] items-center justify-between gap-3 border-b border-hairline px-5">
          <div className="tagline">{category}</div>
          <div className="flex items-center gap-3">
            <Link href="/settings" className="btn-pearl">
              设置
            </Link>
            <Link href={ctaHref} className="btn-primary shrink-0">
              {ctaLabel}
            </Link>
          </div>
        </div>
      </header>
      <main className="min-w-0 flex-1">{children}</main>
      <footer className="bg-canvas-parchment px-6 py-16 text-ink-muted-80">
        <div className="mx-auto grid max-w-[980px] gap-8 md:grid-cols-3">
          <div>
            <div className="caption-strong mb-3">产品</div>
            <div className="text-[17px] leading-[2.41]">
              <Link href="/" className="block text-ink-muted-80">
                首页
              </Link>
              <Link href="/market" className="block text-ink-muted-80">
                全部股票
              </Link>
              <Link href="/watchlist" className="block text-ink-muted-80">
                自选
              </Link>
              <Link href="/settings" className="block text-ink-muted-80">
                设置
              </Link>
              <Link href="/docs" className="block text-ink-muted-80">
                接口文档
              </Link>
            </div>
          </div>
          <div>
            <div className="caption-strong mb-3">能力</div>
            <div className="text-[17px] leading-[2.41]">
              <div>日K / 周K / 月K</div>
              <div>分时与 5 日</div>
              <div>本地前复权数据</div>
            </div>
          </div>
          <div>
            <div className="caption-strong mb-3">说明</div>
            <p className="caption text-ink-muted-48">
              未配置存储时使用线上行情；配置后优先使用本地数据。仅供研究与查看，不构成投资建议。
            </p>
          </div>
        </div>
        <div className="fine-print mx-auto mt-12 max-w-[980px] text-ink-muted-48">
          澄市 · 本地 A 股行情
        </div>
      </footer>
    </div>
  );
}
