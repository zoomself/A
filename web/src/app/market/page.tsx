import { Suspense } from "react";

import { StockHome } from "@/components/terminal/StockHome";
import { listStocksPage } from "@/lib/market/source";

type SearchParams = Promise<{
  symbol?: string | string[];
  page?: string | string[];
  q?: string | string[];
}>;

export default function MarketPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<MarketFallback />}>
      <MarketContent searchParams={searchParams} />
    </Suspense>
  );
}

async function MarketContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const pageValue = Array.isArray(params.page) ? params.page[0] : params.page;
  const qValue = Array.isArray(params.q) ? params.q[0] : params.q;
  const symbolValue = Array.isArray(params.symbol) ? params.symbol[0] : params.symbol;
  const page = Math.max(1, Number(pageValue) || 1);
  const data = await listStocksPage({ page, pageSize: 50, q: qValue ?? "" }).catch(() => ({
    items: [],
    total: 0,
    page: 1,
    pageSize: 50,
    q: qValue ?? "",
  }));

  return <StockHome data={data} initialSymbol={symbolValue?.toLowerCase()} />;
}

function MarketFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center caption text-ink-muted-48">
      正在载入行情
    </div>
  );
}
