import { Suspense } from "react";

import { WatchlistHome } from "@/components/terminal/WatchlistHome";
import { listWatchlist } from "@/lib/market/watchlist";

type SearchParams = Promise<{
  symbol?: string | string[];
}>;

export default function WatchlistPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<WatchlistFallback />}>
      <WatchlistContent searchParams={searchParams} />
    </Suspense>
  );
}

async function WatchlistContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const symbolValue = Array.isArray(params.symbol) ? params.symbol[0] : params.symbol;
  const items = await listWatchlist().catch(() => []);
  return <WatchlistHome items={items} initialSymbol={symbolValue?.toLowerCase()} />;
}

function WatchlistFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center caption text-ink-muted-48">
      正在载入自选
    </div>
  );
}
