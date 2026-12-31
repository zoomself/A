import { isAfterClose } from "@/lib/market/session-date";
import { publicSettings, readSettings } from "@/lib/storage/settings";
import { hasStorage, storageDestination } from "@/lib/storage/types";
import {
  pauseSync,
  readPublicSyncState,
  startSync,
  syncNeeded,
} from "@/lib/sync/engine";
import { DEFAULT_SYNC_DATASETS, SYNC_DATASETS } from "@/lib/sync/datasets";

export async function GET() {
  const settings = publicSettings(await readSettings());
  const state = await readPublicSyncState();
  const needed = await syncNeeded();
  const afterClose = isAfterClose();
  return Response.json(
    {
      settings: {
        storage: settings.storage,
        destination: storageDestination(settings),
        configured: hasStorage(settings),
      },
      state,
      needed,
      afterClose,
      prompt: false,
      datasets: SYNC_DATASETS,
      defaultDatasets: DEFAULT_SYNC_DATASETS,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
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
