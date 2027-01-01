import {
  addWatchlist,
  isWatched,
  listWatchlist,
  normalizeSymbol,
  removeWatchlist,
} from "@/lib/market/watchlist";
import { guardApiRequest } from "@/lib/http/guard";

export async function GET(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const symbolValue = searchParams.get("symbol");
  if (symbolValue) {
    const symbol = normalizeSymbol(symbolValue);
    if (!symbol) {
      return Response.json({ error: "invalid symbol" }, { status: 400 });
    }
    return Response.json(
      { symbol, watched: await isWatched(symbol) },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return Response.json(
    { items: await listWatchlist() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const denied = guardApiRequest(request, { json: true });
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as { symbol?: string } | null;
  const symbol = normalizeSymbol(body?.symbol ?? "");
  if (!symbol) {
    return Response.json({ error: "invalid symbol" }, { status: 400 });
  }
  const added = await addWatchlist(symbol);
  if (!added) {
    return Response.json({ error: "stock not found" }, { status: 404 });
  }
  return Response.json(
    { symbol, watched: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const symbol = normalizeSymbol(searchParams.get("symbol") ?? "");
  if (!symbol) {
    return Response.json({ error: "invalid symbol" }, { status: 400 });
  }
  await removeWatchlist(symbol);
  return Response.json(
    { symbol, watched: false },
    { headers: { "Cache-Control": "no-store" } },
  );
}
