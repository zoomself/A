import { listStocksPage, searchStocks } from "@/lib/market/source";
import { guardApiRequest } from "@/lib/http/guard";

export async function GET(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q") ?? "";
  const pageParam = searchParams.get("page");
  if (pageParam) {
    const page = Number(pageParam);
    const pageSize = Number(searchParams.get("pageSize") ?? "50");
    const data = await listStocksPage({
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 50,
      q,
    });
    return Response.json(data);
  }

  const stocks = await searchStocks(q);
  return Response.json({ stocks });
}
