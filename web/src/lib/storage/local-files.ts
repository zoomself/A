import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { withFileLock, writeTextAtomic } from "@/lib/storage/atomic-file";
import { dataDir } from "@/lib/storage/settings";
import { DEFAULT_SYNC_DATASETS, datasetLabel, normalizeSyncDatasets } from "@/lib/sync/datasets";
import type { SyncState, SyncTaskProgress } from "@/lib/storage/types";
import type { SyncDatasetId } from "@/lib/sync/datasets";

export const EMPTY_SYNC: SyncState = {
  status: "idle",
  storage: null,
  storageKey: "",
  targetSession: null,
  startedAt: null,
  updatedAt: null,
  finishedAt: null,
  stockTotal: 0,
  stockDone: 0,
  stockFailed: 0,
  currentSymbol: null,
  message: "",
  doneSymbols: [],
  failedSymbols: [],
  auctionDate: null,
  auctionDoneSymbols: [],
  auctionFailedSymbols: [],
  datasets: [...DEFAULT_SYNC_DATASETS],
  tasks: [],
};

type SyncProgressFile = {
  doneSymbols: string[];
  failedSymbols: string[];
  auctionDate?: string | null;
  auctionDoneSymbols?: string[];
  auctionFailedSymbols?: string[];
};

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function syncStateFile() {
  return path.join(dataDir(), "sync-state.json");
}

function syncProgressFile() {
  return path.join(dataDir(), "sync-progress.json");
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function normalizeTasks(value: unknown, datasets: SyncDatasetId[]): SyncTaskProgress[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set(datasets);
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Partial<SyncTaskProgress>;
    if (!row.id || !allowed.has(row.id)) return [];
    return [
      {
        id: row.id,
        label: String(row.label || datasetLabel(row.id)),
        status:
          row.status === "running" ||
          row.status === "paused" ||
          row.status === "done" ||
          row.status === "error"
            ? row.status
            : "pending",
        total: Number(row.total) || 0,
        done: Number(row.done) || 0,
        failed: Number(row.failed) || 0,
        startedAt: row.startedAt ? String(row.startedAt) : null,
        finishedAt: row.finishedAt ? String(row.finishedAt) : null,
        elapsedMs: Math.max(0, Number(row.elapsedMs) || 0),
        message: String(row.message ?? ""),
      },
    ];
  });
}

function normalizeState(state: Partial<SyncState> | null, progress?: SyncProgressFile | null): SyncState {
  const datasets =
    normalizeSyncDatasets(state?.datasets, DEFAULT_SYNC_DATASETS).length > 0
      ? normalizeSyncDatasets(state?.datasets, DEFAULT_SYNC_DATASETS)
      : [...DEFAULT_SYNC_DATASETS];
  return {
    ...EMPTY_SYNC,
    ...state,
    datasets,
    doneSymbols: asStringList(progress?.doneSymbols ?? state?.doneSymbols),
    failedSymbols: asStringList(progress?.failedSymbols ?? state?.failedSymbols),
    auctionDate: progress?.auctionDate ?? state?.auctionDate ?? null,
    auctionDoneSymbols: asStringList(progress?.auctionDoneSymbols ?? state?.auctionDoneSymbols),
    auctionFailedSymbols: asStringList(progress?.auctionFailedSymbols ?? state?.auctionFailedSymbols),
    tasks: normalizeTasks(state?.tasks, datasets),
  };
}

function publicState(state: SyncState): SyncState {
  return {
    ...state,
    doneSymbols: [],
    failedSymbols: [],
    auctionDoneSymbols: [],
    auctionFailedSymbols: [],
  };
}

export async function readSyncState(): Promise<SyncState> {
  const state = await readJson<SyncState>(syncStateFile());
  const progress = await readJson<SyncProgressFile>(syncProgressFile());
  if (!state && !progress) return { ...EMPTY_SYNC };
  return normalizeState(state, progress);
}

export async function readPublicSyncStateFile(): Promise<SyncState> {
  const state = await readJson<SyncState>(syncStateFile());
  if (!state) return { ...EMPTY_SYNC };
  return publicState(
    normalizeState(state, {
      doneSymbols: [],
      failedSymbols: [],
      auctionDoneSymbols: [],
      auctionFailedSymbols: [],
    }),
  );
}

export async function writeSyncProgress(
  doneSymbols: string[],
  failedSymbols: string[],
  auctionDate: string | null = null,
  auctionDoneSymbols: string[] = [],
  auctionFailedSymbols: string[] = [],
): Promise<void> {
  await writeTextAtomic(
    syncProgressFile(),
    `${JSON.stringify({
      doneSymbols,
      failedSymbols,
      auctionDate,
      auctionDoneSymbols,
      auctionFailedSymbols,
    })}\n`,
  );
}

export async function writeSyncPublic(state: SyncState): Promise<void> {
  await writeTextAtomic(syncStateFile(), `${JSON.stringify(publicState(state))}\n`);
}

export async function writeSyncState(state: SyncState): Promise<void> {
  await writeSyncProgress(
    state.doneSymbols,
    state.failedSymbols,
    state.auctionDate,
    state.auctionDoneSymbols,
    state.auctionFailedSymbols,
  );
  await writeSyncPublic(state);
}

export async function readKlineStarts(): Promise<Record<string, string>> {
  const rows = await readJson<Record<string, string>>(path.join(dataDir(), "kline-starts.json"));
  return rows && typeof rows === "object" ? rows : {};
}

export async function writeKlineStart(symbol: string, minDate: string): Promise<void> {
  await writeKlineStarts({ [symbol]: minDate });
}

export async function writeKlineStarts(patch: Record<string, string>): Promise<void> {
  await withFileLock("kline-starts", async () => {
    const current = await readKlineStarts();
    Object.assign(current, patch);
    await writeTextAtomic(
      path.join(dataDir(), "kline-starts.json"),
      `${JSON.stringify(current)}\n`,
    );
  });
}

export async function readLocalWatchlist(): Promise<string[]> {
  const rows = await readJson<string[]>(path.join(dataDir(), "watchlist.json"));
  return Array.isArray(rows) ? rows : [];
}

export async function writeLocalWatchlist(symbols: string[]): Promise<void> {
  await writeTextAtomic(path.join(dataDir(), "watchlist.json"), `${JSON.stringify(symbols)}\n`);
}
