import { getMinutes } from "@/lib/market/minute";
import { guardApiRequest } from "@/lib/http/guard";

export async function GET(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim().toLowerCase();
  const days = searchParams.get("days") === "1" ? 1 : 5;
  if (!/^(sh|sz|bj)\d{6}$/.test(symbol)) {
    return Response.json({ error: "invalid symbol" }, { status: 400 });
  }

  try {
    const snapshot = await getMinutes(symbol, days);
    return Response.json(snapshot);
  } catch {
    return Response.json({ error: "minute unavailable" }, { status: 502 });
  }
}
