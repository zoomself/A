import {
  beijingNow,
  isAfterClose,
  isAuctionPromptWindow,
  isClosePromptWindow,
} from "@/lib/market/session-date";
import { publicSettings, readSettings } from "@/lib/storage/settings";
import { hasStorage, storageDestination } from "@/lib/storage/types";
import {
  auctionNeeded,
  pauseSync,
  pruneAuctionIfDue,
  readPublicSyncState,
  startSync,
  syncNeeded,
} from "@/lib/sync/engine";
import {
  AUCTION_SYNC_DATASETS,
  CLOSE_SYNC_DATASETS,
  DEFAULT_SYNC_DATASETS,
  SYNC_DATASETS,
} from "@/lib/sync/datasets";
import { guardApiRequest } from "@/lib/http/guard";

export async function GET(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  const settings = publicSettings(await readSettings());
  const configured = hasStorage(settings);
  if (configured) {
    await pruneAuctionIfDue().catch(() => undefined);
  }
  const state = await readPublicSyncState();
  const needed = await syncNeeded().catch(() => false);
  const afterClose = isAfterClose();
  const idleForPrompt = state.status !== "running";
  let prompt = false;
  let promptKey: string | null = null;
  let defaultDatasets = DEFAULT_SYNC_DATASETS;

  if (configured && idleForPrompt) {
    if (isAuctionPromptWindow() && (await auctionNeeded().catch(() => false))) {
      prompt = true;
      promptKey = `${beijingNow().date}:auction`;
      defaultDatasets =
        state.status === "paused" || state.status === "error"
          ? state.datasets
          : AUCTION_SYNC_DATASETS;
    } else if (isClosePromptWindow() && needed) {
      prompt = true;
      promptKey = `${beijingNow().date}:kline`;
      defaultDatasets =
        state.status === "paused" || state.status === "error"
          ? state.datasets
          : CLOSE_SYNC_DATASETS;
    }
  }

  return Response.json(
    {
      settings: {
        storage: settings.storage,
        destination: storageDestination(settings),
        configured,
      },
      state,
      needed,
      afterClose,
      prompt,
      promptKey,
      datasets: SYNC_DATASETS,
      defaultDatasets,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const denied = guardApiRequest(request, { json: true });
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as {
    action?: string;
    datasets?: unknown;
  } | null;
  try {
    if (body?.action === "pause") {
      return Response.json({ state: await pauseSync() });
    }
    const state = await startSync(body?.datasets);
    return Response.json({ state });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "无法开始同步" },
      { status: 400 },
    );
  }
}
