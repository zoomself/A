import { getQuoteSnapshot } from "@/lib/market/source";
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
    const quote = await getQuoteSnapshot(symbol);
    if (!quote) {
      return Response.json({ error: "stock not found" }, { status: 404 });
    }
    return Response.json(quote);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "kline unavailable" },
      { status: 502 },
    );
  }
}
