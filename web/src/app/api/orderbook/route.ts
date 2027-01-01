import { getOrderBook } from "@/lib/market/orderbook";
import { guardApiRequest } from "@/lib/http/guard";

export async function GET(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim().toLowerCase();
  if (!/^(sh|sz|bj)\d{6}$/.test(symbol)) {
    return Response.json({ error: "invalid symbol" }, { status: 400 });
  }

  try {
    const book = await getOrderBook(symbol);
    return Response.json(book, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "orderbook unavailable" }, { status: 502 });
  }
}
