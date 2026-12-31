import { Suspense } from "react";
import { redirect } from "next/navigation";

import { LandingPage } from "@/components/landing/LandingPage";
import { listFeaturedQuotes } from "@/lib/market/source";

type SearchParams = Promise<{
  symbol?: string | string[];
  page?: string | string[];
  q?: string | string[];
}>;

export default function Home({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<HomeFallback />}>
      <HomeContent searchParams={searchParams} />
    </Suspense>
  );
}

async function HomeContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const pageValue = Array.isArray(params.page) ? params.page[0] : params.page;
  const qValue = Array.isArray(params.q) ? params.q[0] : params.q;
  const symbolValue = Array.isArray(params.symbol) ? params.symbol[0] : params.symbol;

  if (pageValue || qValue) {
    const next = new URLSearchParams();
    if (pageValue) next.set("page", pageValue);
    if (qValue) next.set("q", qValue);
    if (symbolValue) next.set("symbol", symbolValue);
    redirect(`/market?${next.toString()}`);
  }

  const featured = await listFeaturedQuotes().catch(() => []);
  return <LandingPage featured={featured} initialSymbol={symbolValue?.toLowerCase()} />;
}

function HomeFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center caption text-ink-muted-48">
      正在载入
    </div>
  );
}
