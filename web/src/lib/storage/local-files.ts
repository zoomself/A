import "server-only";

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { dataDir } from "@/lib/storage/settings";
import { DEFAULT_SYNC_DATASETS, normalizeSyncDatasets } from "@/lib/sync/datasets";
import type { SyncState } from "@/lib/storage/types";

export const EMPTY_SYNC: SyncState = {
  status: "idle",
  storage: null,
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
  datasets: [...DEFAULT_SYNC_DATASETS],
};

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export async function readSyncState(): Promise<SyncState> {
  const file = path.join(dataDir(), "sync-state.json");
  const state = await readJson<SyncState>(file);
  if (!state) return { ...EMPTY_SYNC };
  return {
    ...EMPTY_SYNC,
    ...state,
    datasets:
      normalizeSyncDatasets(state.datasets, DEFAULT_SYNC_DATASETS).length > 0
        ? normalizeSyncDatasets(state.datasets, DEFAULT_SYNC_DATASETS)
        : [...DEFAULT_SYNC_DATASETS],
  };
}

export async function writeSyncState(state: SyncState): Promise<void> {
  await mkdir(dataDir(), { recursive: true });
  await writeFile(path.join(dataDir(), "sync-state.json"), `${JSON.stringify(state)}\n`, "utf8");
}

export async function readKlineStarts(): Promise<Record<string, string>> {
  const rows = await readJson<Record<string, string>>(path.join(dataDir(), "kline-starts.json"));
  return rows && typeof rows === "object" ? rows : {};
}

export async function writeKlineStart(symbol: string, minDate: string): Promise<void> {
  await writeKlineStarts({ [symbol]: minDate });
}

export async function writeKlineStarts(patch: Record<string, string>): Promise<void> {
  const current = await readKlineStarts();
  Object.assign(current, patch);
  await mkdir(dataDir(), { recursive: true });
  await writeFile(path.join(dataDir(), "kline-starts.json"), `${JSON.stringify(current)}\n`, "utf8");
}

export async function readLocalWatchlist(): Promise<string[]> {
  const rows = await readJson<string[]>(path.join(dataDir(), "watchlist.json"));
  return Array.isArray(rows) ? rows : [];
}

export async function writeLocalWatchlist(symbols: string[]): Promise<void> {
  await mkdir(dataDir(), { recursive: true });
  await writeFile(path.join(dataDir(), "watchlist.json"), `${JSON.stringify(symbols)}\n`, "utf8");
}
