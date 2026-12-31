import { getTicks } from "@/lib/market/ticks";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") ?? "").trim().toLowerCase();
  if (!/^(sh|sz|bj)\d{6}$/.test(symbol)) {
    return Response.json({ error: "invalid symbol" }, { status: 400 });
  }

  try {
    const snapshot = await getTicks(symbol);
    return Response.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "ticks unavailable" }, { status: 502 });
  }
}
