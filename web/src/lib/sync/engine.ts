import "server-only";

import { mkdir } from "node:fs/promises";
import path from "node:path";

import { withMysqlConfig } from "@/lib/db";
import {
  FULL_KLINE_BARS,
  fetchRemoteKlines,
  fetchRemoteStocks,
  isRateLimited,
} from "@/lib/market/remote";
import { fetchRemoteAuctionTicks } from "@/lib/market/auction";
import {
  auctionKeepFrom,
  auctionSessionDate,
  beijingNow,
  latestCompletedSessionDate,
} from "@/lib/market/session-date";
import {
  folderAuctionReady,
  pruneFolderAuction,
  readFolderAuction,
  readFolderKlines,
  readFolderStocks,
  writeFolderAuction,
  writeFolderKlines,
  writeFolderStocks,
} from "@/lib/storage/folder-store";
import {
  readKlineStarts,
  readPublicSyncStateFile,
  readSyncState,
  writeKlineStarts,
  writeSyncProgress,
  writeSyncPublic,
  writeSyncState,
} from "@/lib/storage/local-files";
import {
  initMysql,
  mysqlAuctionCoverage,
  mysqlAuctionReady,
  mysqlCloses,
  mysqlCoverageReady,
  mysqlHasStaleData,
  mysqlKlineStats,
  mysqlLatestDate,
  mysqlListStocks,
  mysqlReadAuction,
  mysqlReadCoverage,
  mysqlRebuildCoverage,
  pruneMysqlAuction,
  upsertMysqlAuction,
  upsertMysqlKlines,
  upsertMysqlStocks,
  type MysqlKlineStats,
} from "@/lib/storage/mysql-store";
import { readSettings } from "@/lib/storage/settings";
import { withFileLock } from "@/lib/storage/atomic-file";
import {
  hasStorage,
  type AppSettings,
  type SyncState,
  type SyncTaskProgress,
} from "@/lib/storage/types";
import {
  datasetLabel,
  normalizeSyncDatasets,
  requireSyncDatasets,
  type SyncDatasetId,
} from "@/lib/sync/datasets";
import type { KlineBar, StockListItem } from "@/types/market";

const FULL_DAYS = FULL_KLINE_BARS;
const INCREMENTAL_OVERLAP_BARS = 8;
const DATASET_ORIGIN = "2003-06-30";
const CUTOFF_CLUSTER = 50;
const HOLE_RATIO = 0.68;
const DATASET_ORDER: SyncDatasetId[] = ["stocks", "auction", "kline"];

let neededInflight: Promise<boolean> | null = null;
let auctionNeededInflight: Promise<boolean> | null = null;
let auctionPrunedKey: string | null = null;
const onDemandChecked = new Map<string, string>();

type LocalKlineStats = MysqlKlineStats;

declare global {
  var syncRunner: Promise<void> | undefined;
  var syncStarting: boolean | undefined;
  var syncDemandGates:
    | Set<{ done: Promise<void>; release: () => void }>
    | undefined;
  var syncStop: boolean | undefined;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nowIso() {
  return new Date().toISOString();
}

function storageIdentity(settings: AppSettings): string {
  if (settings.storage === "mysql") {
    return `mysql:${JSON.stringify([
      settings.mysql.host,
      settings.mysql.port,
      settings.mysql.user,
      settings.mysql.database,
    ])}`;
  }
  if (settings.storage === "folder") {
    const resolved = path.resolve(settings.folderPath);
    return `folder:${process.platform === "win32" ? resolved.toLowerCase() : resolved}`;
  }
  return "none";
}

function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00+08:00`);
  const end = Date.parse(`${to}T00:00:00+08:00`);
  return Math.max(0, Math.round((end - start) / 86400000));
}

function emptyStats(): LocalKlineStats {
  return { count: 0, minDate: null, maxDate: null };
}

function statsFromBars(bars: KlineBar[]): LocalKlineStats {
  return {
    count: bars.length,
    minDate: bars[0]?.time ?? null,
    maxDate: bars.at(-1)?.time ?? null,
  };
}

function hasHoles(stats: LocalKlineStats): boolean {
  if (stats.count === 0 || !stats.minDate || !stats.maxDate) return true;
  const span = daysBetween(stats.minDate, stats.maxDate) + 1;
  return stats.count < Math.max(1, Math.floor(span * HOLE_RATIO * 0.66));
}

function cutoffDates(statsMap: Map<string, LocalKlineStats>): Set<string> {
  const counts = new Map<string, number>();
  for (const stats of statsMap.values()) {
    if (!stats.minDate || stats.minDate <= DATASET_ORIGIN) continue;
    counts.set(stats.minDate, (counts.get(stats.minDate) ?? 0) + 1);
  }
  return new Set(
    [...counts.entries()].filter(([, count]) => count >= CUTOFF_CLUSTER).map(([date]) => date),
  );
}

function needsFullHistory(
  stats: LocalKlineStats,
  cutoffs: Set<string>,
  verifiedMin?: string,
): boolean {
  if (stats.count === 0 || !stats.maxDate || !stats.minDate) return true;
  if (hasHoles(stats)) return true;
  if (verifiedMin && verifiedMin === stats.minDate) return false;
  return cutoffs.has(stats.minDate);
}

function canDecideWithoutCutoff(stats: LocalKlineStats, verifiedMin?: string): boolean {
  if (stats.count === 0 || !stats.maxDate || !stats.minDate) return true;
  if (hasHoles(stats)) return true;
  if (verifiedMin && verifiedMin === stats.minDate) return true;
  return stats.minDate <= DATASET_ORIGIN;
}

function incrementalBars(maxDate: string | null, latestSession: string): number {
  if (!maxDate) return FULL_DAYS;
  const calendarGap = daysBetween(maxDate, latestSession);
  const tradingGuess = Math.max(1, Math.ceil(calendarGap * 0.75));
  return Math.min(FULL_DAYS, Math.max(12, tradingGuess + INCREMENTAL_OVERLAP_BARS));
}

function sameDatasets(left: SyncDatasetId[] | undefined, right: SyncDatasetId[]): boolean {
  if (!left || left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((item, index) => item === b[index]);
}

function orderedDatasets(datasets: SyncDatasetId[]): SyncDatasetId[] {
  return DATASET_ORDER.filter((id) => datasets.includes(id));
}

function closesChanged(oldClose: number | undefined, newClose: number): boolean {
  if (oldClose == null) return false;
  return Math.abs(newClose - oldClose) > 0.011;
}

function blankTask(id: SyncDatasetId): SyncTaskProgress {
  return {
    id,
    label: datasetLabel(id),
    status: "pending",
    total: 0,
    done: 0,
    failed: 0,
    startedAt: null,
    finishedAt: null,
    elapsedMs: 0,
    message: "",
  };
}

function freezeTask(
  task: SyncTaskProgress,
  status: SyncTaskProgress["status"],
  message?: string,
): SyncTaskProgress {
  const extra =
    task.status === "running" && task.startedAt
      ? Math.max(0, Date.now() - Date.parse(task.startedAt))
      : 0;
  return {
    ...task,
    status,
    startedAt: null,
    finishedAt: status === "done" || status === "error" ? nowIso() : task.finishedAt,
    elapsedMs: task.elapsedMs + extra,
    message: message ?? task.message,
  };
}

function startTask(task: SyncTaskProgress, message: string): SyncTaskProgress {
  const base = task.status === "running" ? freezeTask(task, "paused") : task;
  return {
    ...base,
    status: "running",
    startedAt: nowIso(),
    finishedAt: null,
    message,
  };
}

function ensureTasks(
  datasets: SyncDatasetId[],
  previous: SyncTaskProgress[] | undefined,
  resume: boolean,
): SyncTaskProgress[] {
  return orderedDatasets(datasets).map((id) => {
    const found = resume ? previous?.find((task) => task.id === id) : undefined;
    if (!found) return blankTask(id);
    if (found.status === "done") return { ...found, label: datasetLabel(id) };
    return {
      ...found,
      label: datasetLabel(id),
      status: found.status === "running" ? "paused" : found.status,
      startedAt: null,
    };
  });
}

function withTask(
  state: SyncState,
  id: SyncDatasetId,
  update: (task: SyncTaskProgress) => SyncTaskProgress,
): SyncState {
  const tasks = (state.tasks.length > 0 ? state.tasks : orderedDatasets(state.datasets).map(blankTask)).map(
    (task) => (task.id === id ? update(task) : task),
  );
  return { ...state, tasks };
}

function freezeRunningTasks(state: SyncState, status: "paused" | "error", message?: string): SyncState {
  return {
    ...state,
    tasks: state.tasks.map((task) =>
      task.status === "running" ? freezeTask(task, status, message ?? task.message) : task,
    ),
  };
}

async function loadAllStats(settings: AppSettings, stocks: StockListItem[]) {
  const statsMap = new Map<string, LocalKlineStats>();
  if (settings.storage === "mysql") {
    const ready = await mysqlCoverageReady(stocks.length);
    const mysqlStats = ready ? await mysqlReadCoverage() : await mysqlRebuildCoverage();
    for (const stock of stocks) statsMap.set(stock.symbol, mysqlStats.get(stock.symbol) ?? emptyStats());
    return statsMap;
  }
  if (settings.storage === "folder" && settings.folderPath) {
    for (const stock of stocks) {
      const bars = await readFolderKlines(settings.folderPath, stock.symbol);
      statsMap.set(stock.symbol, statsFromBars(bars));
    }
  }
  return statsMap;
}

async function localStats(settings: AppSettings, symbol: string): Promise<LocalKlineStats> {
  if (settings.storage === "mysql") return mysqlKlineStats(symbol);
  if (settings.storage === "folder" && settings.folderPath) {
    return statsFromBars(await readFolderKlines(settings.folderPath, symbol));
  }
  return emptyStats();
}

async function localCloses(settings: AppSettings, symbol: string, dates: string[]) {
  if (settings.storage === "mysql") return mysqlCloses(symbol, dates);
  const closes = new Map<string, number>();
  if (settings.storage === "folder" && settings.folderPath) {
    const bars = await readFolderKlines(settings.folderPath, symbol);
    const wanted = new Set(dates);
    for (const bar of bars) {
      if (wanted.has(bar.time)) closes.set(bar.time, bar.close);
    }
  }
  return closes;
}

async function persistBars(
  settings: AppSettings,
  symbol: string,
  bars: KlineBar[],
): Promise<LocalKlineStats> {
  if (settings.storage === "mysql") return upsertMysqlKlines(symbol, bars);
  if (settings.storage === "folder" && settings.folderPath) {
    return withFileLock(
      `kline:${path.resolve(settings.folderPath)}:${symbol}`,
      async () => {
        const existing = await readFolderKlines(settings.folderPath, symbol);
        const merged = new Map(existing.map((bar) => [bar.time, bar]));
        for (const bar of bars) merged.set(bar.time, bar);
        const next = [...merged.values()].sort((left, right) =>
          left.time.localeCompare(right.time),
        );
        await writeFolderKlines(settings.folderPath, symbol, next);
        return statsFromBars(next);
      },
    );
  }
  return emptyStats();
}

async function saveStocks(settings: AppSettings, stocks: StockListItem[]) {
  if (settings.storage === "mysql") await upsertMysqlStocks(stocks);
  if (settings.storage === "folder" && settings.folderPath) {
    await writeFolderStocks(settings.folderPath, stocks);
    const saved = await readFolderStocks(settings.folderPath);
    if (saved.length !== stocks.length) {
      throw new Error("股票列表写入数量与下载结果不一致");
    }
  }
}

async function persistAuction(
  settings: AppSettings,
  date: string,
  symbol: string,
  ticks: Awaited<ReturnType<typeof fetchRemoteAuctionTicks>>,
) {
  if (settings.storage === "mysql") {
    await upsertMysqlAuction(symbol, date, ticks);
    const saved = await mysqlReadAuction(symbol, date);
    if (saved.length !== ticks.length) {
      throw new Error(`${symbol} 集合竞价写入后校验失败`);
    }
    return;
  }
  if (settings.storage === "folder" && settings.folderPath) {
    await writeFolderAuction(settings.folderPath, date, symbol, ticks);
    const saved = await readFolderAuction(settings.folderPath, date, symbol);
    if (!saved || saved.length !== ticks.length) {
      throw new Error(`${symbol} 集合竞价写入后校验失败`);
    }
  }
}

async function auctionAlreadySaved(
  settings: AppSettings,
  date: string,
  symbol: string,
  covered: Set<string> | null,
): Promise<boolean> {
  if (covered) return covered.has(symbol);
  if (settings.storage === "mysql") return mysqlAuctionReady(symbol, date);
  if (settings.storage === "folder" && settings.folderPath) {
    return folderAuctionReady(settings.folderPath, date, symbol);
  }
  return false;
}

async function prepareStorage(settings: AppSettings) {
  if (settings.storage === "mysql") await initMysql(settings.mysql);
  if (settings.storage === "folder") {
    if (!settings.folderPath) throw new Error("请先选择保存文件夹");
    await mkdir(settings.folderPath, { recursive: true });
  }
}

export async function localLatestDate(): Promise<string | null> {
  const settings = await readSettings();
  if (settings.storage === "mysql") return mysqlLatestDate();
  if (settings.storage === "folder" && settings.folderPath) {
    const stocks = await readFolderStocks(settings.folderPath);
    let latest: string | null = null;
    for (const stock of stocks.slice(0, 30)) {
      const bars = await readFolderKlines(settings.folderPath, stock.symbol);
      const date = bars.at(-1)?.time ?? null;
      if (date && (!latest || date > latest)) latest = date;
    }
    return latest;
  }
  return null;
}

let neededCache: { at: number; value: boolean } | null = null;
let auctionNeededCache: { at: number; value: boolean } | null = null;

function incompleteHistory(
  statsMap: Map<string, LocalKlineStats>,
  starts: Record<string, string>,
): boolean {
  const cutoffs = cutoffDates(statsMap);
  for (const [symbol, stats] of statsMap.entries()) {
    if (needsFullHistory(stats, cutoffs, starts[symbol])) return true;
  }
  return statsMap.size === 0;
}

export async function syncNeeded(): Promise<boolean> {
  if (neededCache && Date.now() - neededCache.at < 60000) return neededCache.value;
  if (neededInflight) return neededInflight;
  neededInflight = computeSyncNeeded().finally(() => {
    neededInflight = null;
  });
  return neededInflight;
}

export async function pruneAuctionIfDue(): Promise<void> {
  const key = `${beijingNow().date}:${auctionKeepFrom()}`;
  if (auctionPrunedKey === key) return;
  const settings = await readSettings();
  if (!hasStorage(settings)) return;
  await pruneStoredAuction(settings);
  auctionPrunedKey = key;
}

async function pruneStoredAuction(settings: AppSettings): Promise<void> {
  const keepFrom = auctionKeepFrom();
  if (settings.storage === "mysql") await pruneMysqlAuction(keepFrom);
  if (settings.storage === "folder" && settings.folderPath) {
    await pruneFolderAuction(settings.folderPath, keepFrom);
  }
}

export async function auctionNeeded(): Promise<boolean> {
  if (auctionNeededCache && Date.now() - auctionNeededCache.at < 60000) {
    return auctionNeededCache.value;
  }
  if (auctionNeededInflight) return auctionNeededInflight;
  auctionNeededInflight = computeAuctionNeeded().finally(() => {
    auctionNeededInflight = null;
  });
  return auctionNeededInflight;
}

async function computeAuctionNeeded(): Promise<boolean> {
  const settings = await readSettings();
  let value = false;
  if (hasStorage(settings)) {
    const date = auctionSessionDate();
    const stocks = await loadLocalStocks(settings);
    if (stocks.length === 0) {
      value = true;
    } else if (settings.storage === "mysql") {
      const covered = await mysqlAuctionCoverage(date);
      value = stocks.some((stock) => !covered.has(stock.symbol));
    } else if (settings.storage === "folder" && settings.folderPath) {
      for (const stock of stocks) {
        if (!(await folderAuctionReady(settings.folderPath, date, stock.symbol))) {
          value = true;
          break;
        }
      }
    }
  }
  auctionNeededCache = { at: Date.now(), value };
  return value;
}

async function loadLocalStocks(settings: AppSettings): Promise<StockListItem[]> {
  if (settings.storage === "mysql") return mysqlListStocks();
  if (settings.storage === "folder" && settings.folderPath) {
    return readFolderStocks(settings.folderPath);
  }
  return [];
}

async function computeSyncNeeded(): Promise<boolean> {
  const settings = await readSettings();
  let value = false;
  if (hasStorage(settings)) {
    const latestSession = latestCompletedSessionDate();
    if (settings.storage === "mysql") {
      const stocks = await mysqlListStocks();
      value = stocks.length === 0 || (await mysqlHasStaleData(latestSession));
      if (!value) {
        if (await mysqlCoverageReady(stocks.length)) {
          value = incompleteHistory(await loadAllStats(settings, stocks), await readKlineStarts());
        } else {
          value = true;
        }
      }
    } else if (settings.storage === "folder" && settings.folderPath) {
      const stocks = await readFolderStocks(settings.folderPath);
      value = stocks.length === 0;
      if (!value) {
        const statsMap = await loadAllStats(settings, stocks);
        const cutoffs = cutoffDates(statsMap);
        const starts = await readKlineStarts();
        let behind = 0;
        for (const stock of stocks) {
          const stats = statsMap.get(stock.symbol) ?? emptyStats();
          if (!stats.maxDate || stats.maxDate < latestSession) {
            behind += 1;
            continue;
          }
          if (needsFullHistory(stats, cutoffs, starts[stock.symbol])) {
            value = true;
            break;
          }
        }
        if (!value) value = behind > Math.max(1, Math.floor(stocks.length * 0.02));
      }
    }
  }
  neededCache = { at: Date.now(), value };
  return value;
}

async function fetchKlinesForSync(
  symbol: string,
  days: number,
  respectStop = true,
): Promise<KlineBar[]> {
  if (respectStop && global.syncStop) throw new Error("同步已暂停");
  const bars = await fetchRemoteKlines(symbol, days);
  if (respectStop && global.syncStop) throw new Error("同步已暂停");
  if (bars.length === 0) throw new Error("empty kline");
  return bars;
}

async function syncOneSymbol(
  settings: AppSettings,
  stock: StockListItem,
  stats: LocalKlineStats,
  latestSession: string,
  cutoffs: Set<string>,
  verifiedMin?: string,
  respectStop = true,
): Promise<{ mode: "skip" | "incremental" | "full"; minDate?: string; maxDate?: string; stats: LocalKlineStats }> {
  const full = needsFullHistory(stats, cutoffs, verifiedMin);
  if (!full && stats.maxDate && stats.maxDate >= latestSession) {
    return { mode: "skip", stats };
  }

  const days = full ? FULL_DAYS : incrementalBars(stats.maxDate, latestSession);
  let bars = await fetchKlinesForSync(stock.symbol, days, respectStop);

  let replaceAll = full;
  if (!full && stats.maxDate) {
    const overlap = bars.filter((bar) => bar.time <= stats.maxDate!).slice(-3);
    const existing = await localCloses(
      settings,
      stock.symbol,
      overlap.map((bar) => bar.time),
    );
    const drifted = overlap.some((bar) => closesChanged(existing.get(bar.time), bar.close));
    const overlapped = bars.some((bar) => bar.time <= stats.maxDate!);
    if (drifted || !overlapped) {
      bars = await fetchKlinesForSync(stock.symbol, FULL_DAYS, respectStop);
      replaceAll = true;
    }
  }

  let after = await persistBars(settings, stock.symbol, bars);
  const remoteLast = bars.at(-1)?.time ?? null;
  const remoteFirst = bars[0]?.time ?? null;
  const missedLatest = Boolean(remoteLast && (!after.maxDate || after.maxDate < remoteLast));
  const missedHistory = Boolean(
    replaceAll && remoteFirst && after.minDate && after.minDate > remoteFirst,
  );
  if (missedLatest || missedHistory || after.count === 0) {
    const repair = await fetchKlinesForSync(stock.symbol, FULL_DAYS, respectStop);
    after = await persistBars(settings, stock.symbol, repair);
    replaceAll = true;
    const stillMissedLatest = Boolean(repair.at(-1)?.time && (!after.maxDate || after.maxDate < repair.at(-1)!.time));
    const stillMissedHistory = Boolean(
      repair[0]?.time && after.minDate && after.minDate > repair[0].time,
    );
    if (stillMissedLatest || stillMissedHistory || after.count === 0) {
      throw new Error(`${stock.symbol} 写入后校验失败`);
    }
  }

  if (replaceAll) {
    return {
      mode: "full",
      minDate: after.minDate ?? undefined,
      maxDate: after.maxDate ?? undefined,
      stats: after,
    };
  }

  return { mode: "incremental", maxDate: after.maxDate ?? undefined, stats: after };
}

async function syncAuction(
  settings: AppSettings,
  state: SyncState,
  stocks: StockListItem[],
  date: string,
): Promise<SyncState> {
  await pruneStoredAuction(settings);
  const resumeSameDate = state.auctionDate === date;
  const done = new Set<string>(resumeSameDate ? state.auctionDoneSymbols : []);
  const failed = new Set<string>(resumeSameDate ? state.auctionFailedSymbols : []);
  const activeSymbols = new Set(stocks.map((stock) => stock.symbol));
  for (const symbol of [...done]) {
    if (!activeSymbols.has(symbol)) done.delete(symbol);
  }
  for (const symbol of [...failed]) {
    if (!activeSymbols.has(symbol)) failed.delete(symbol);
  }
  let covered: Set<string> | null = null;
  if (settings.storage === "mysql") {
    covered = await mysqlAuctionCoverage(date);
  }

  const startMessage = `开始同步 ${date} 集合竞价`;
  state = withTask(
    {
      ...state,
      auctionDate: date,
      auctionDoneSymbols: [...done],
      auctionFailedSymbols: [...failed],
      stockTotal: datasetsHasKline(state) ? state.stockTotal : stocks.length,
      stockDone: datasetsHasKline(state) ? state.stockDone : done.size,
      message: startMessage,
      updatedAt: nowIso(),
    },
    "auction",
    (task) =>
      startTask(
        {
          ...task,
          total: stocks.length,
          done: done.size,
          failed: failed.size,
        },
        startMessage,
      ),
  );
  await writeSyncState(state);

  let lastWrite = 0;
  const writeProgress = async (force = false) => {
    const now = Date.now();
    await writeSyncProgress(
      state.doneSymbols,
      state.failedSymbols,
      state.auctionDate,
      state.auctionDoneSymbols,
      state.auctionFailedSymbols,
    );
    if (!force && now - lastWrite < 400) return;
    lastWrite = now;
    await writeSyncPublic(state);
  };

  const patchAuction = (message: string) => {
    state = withTask(
      {
        ...state,
        auctionDate: date,
        auctionDoneSymbols: [...done],
        auctionFailedSymbols: [...failed],
        stockDone: datasetsHasKline(state) ? state.stockDone : done.size,
        stockFailed: datasetsHasKline(state) ? state.stockFailed : failed.size,
        message,
        updatedAt: nowIso(),
      },
      "auction",
      (task) => ({
        ...task,
        total: stocks.length,
        done: done.size,
        failed: failed.size,
        message,
      }),
    );
  };

  for (const stock of stocks) {
    if (global.syncStop) {
      await pauseState({
        ...state,
        auctionDoneSymbols: [...done],
        auctionFailedSymbols: [...failed],
      });
      return { ...state, status: "paused" };
    }
    if (done.has(stock.symbol)) continue;
    if (await auctionAlreadySaved(settings, date, stock.symbol, covered)) {
      done.add(stock.symbol);
      failed.delete(stock.symbol);
      patchAuction(`已核对 ${done.size}/${stocks.length}`);
      state = { ...state, currentSymbol: stock.symbol };
      await writeProgress();
      continue;
    }

    const working = `正在同步 ${stock.name} ${stock.symbol} 集合竞价`;
    patchAuction(working);
    state = { ...state, currentSymbol: stock.symbol };
    await writeProgress(true);

    try {
      if (global.syncStop) throw new Error("同步已暂停");
      const ticks = await fetchRemoteAuctionTicks(stock.symbol, date);
      if (global.syncStop) throw new Error("同步已暂停");
      await persistAuction(settings, date, stock.symbol, ticks);
      done.add(stock.symbol);
      failed.delete(stock.symbol);
      covered?.add(stock.symbol);
      patchAuction(working);
    } catch {
      if (global.syncStop) {
        await pauseState({
          ...state,
          auctionDoneSymbols: [...done],
          auctionFailedSymbols: [...failed],
        });
        return { ...state, status: "paused" };
      }
      failed.add(stock.symbol);
      patchAuction(`集合竞价同步失败 ${stock.symbol}`);
    }
    await writeProgress(true);
  }

  const doneMessage =
    failed.size > 0 ? `集合竞价完成，失败 ${failed.size} 只` : `集合竞价已保存 ${date}`;
  state = withTask(
    {
      ...state,
      auctionDate: date,
      auctionDoneSymbols: [...done],
      auctionFailedSymbols: [...failed],
      currentSymbol: null,
      message: doneMessage,
      updatedAt: nowIso(),
    },
    "auction",
    (task) =>
      freezeTask(
        {
          ...task,
          total: stocks.length,
          done: done.size,
          failed: failed.size,
        },
        failed.size > 0 ? "error" : "done",
        doneMessage,
      ),
  );
  await writeSyncState(state);
  return state;
}

async function pauseState(state: SyncState): Promise<void> {
  await writeSyncState(
    freezeRunningTasks(
      {
        ...state,
        status: "paused",
        currentSymbol: null,
        message: "同步已暂停，下次会从中断处继续",
        updatedAt: nowIso(),
      },
      "paused",
      "同步已暂停，下次会从中断处继续",
    ),
  );
}

async function syncStockList(settings: AppSettings, state: SyncState): Promise<{
  state: SyncState;
  stocks: StockListItem[];
}> {
  state = withTask(
    {
      ...state,
      message: "正在更新股票列表",
      updatedAt: nowIso(),
    },
    "stocks",
    (task) => startTask(task, "正在更新股票列表"),
  );
  await writeSyncState(state);
  const previousCount = (await loadLocalStocks(settings)).length;
  const stocks = await fetchRemoteStocks(true, async (progress) => {
    if (global.syncStop) throw new Error("同步已暂停");
    state = withTask(
      {
        ...state,
        message: progress.message,
        updatedAt: nowIso(),
      },
      "stocks",
      (task) => ({
        ...task,
        total: progress.total,
        done: progress.loaded,
        message: progress.message,
      }),
    );
    await writeSyncPublic(state);
  });
  const minimum = Math.max(3000, Math.ceil(previousCount * 0.95));
  if (stocks.length < minimum) {
    throw new Error(
      `股票列表数量异常（${stocks.length}，本地原有 ${previousCount}），未写入本地`,
    );
  }
  await saveStocks(settings, stocks);
  state = withTask(
    {
      ...state,
      stockTotal: datasetsHasKline(state) ? state.stockTotal : stocks.length,
      stockDone: datasetsHasKline(state) ? state.stockDone : stocks.length,
      message: `股票列表已更新，共 ${stocks.length} 只`,
      updatedAt: nowIso(),
    },
    "stocks",
    (task) =>
      freezeTask(
        {
          ...task,
          total: stocks.length,
          done: stocks.length,
        },
        "done",
        `股票列表已更新，共 ${stocks.length} 只`,
      ),
  );
  await writeSyncState(state);
  return { state, stocks };
}

function datasetsHasKline(state: SyncState): boolean {
  return state.datasets.includes("kline");
}

async function runSync(datasets: SyncDatasetId[]) {
  const settings = await readSettings();
  if (!hasStorage(settings)) {
    throw new Error("请先选择数据库或本地文件夹");
  }
  if (settings.storage === "mysql") {
    return withMysqlConfig(settings.mysql, () => runSyncWithSettings(settings, datasets));
  }
  return runSyncWithSettings(settings, datasets);
}

async function runSyncWithSettings(settings: AppSettings, datasets: SyncDatasetId[]) {
  const previous = await readSyncState();
  let targetSession = latestCompletedSessionDate();
  let resume =
    previous.storage === settings.storage &&
    previous.storageKey === storageIdentity(settings) &&
    previous.targetSession === targetSession &&
    (previous.status === "paused" ||
      previous.status === "error" ||
      previous.status === "done") &&
    sameDatasets(previous.datasets, datasets);
  const auctionDate = auctionSessionDate();
  let state: SyncState = {
    status: "running",
    storage: settings.storage,
    storageKey: storageIdentity(settings),
    targetSession,
    startedAt:
      resume && previous.status !== "done" && previous.startedAt
        ? new Date(
            Date.now() -
              Math.max(
                0,
                Date.parse(previous.updatedAt || previous.startedAt) - Date.parse(previous.startedAt),
              ),
          ).toISOString()
        : nowIso(),
    updatedAt: nowIso(),
    finishedAt: null,
    stockTotal: previous.stockTotal,
    stockDone: resume ? previous.stockDone : 0,
    stockFailed: resume ? previous.stockFailed : 0,
    currentSymbol: null,
    message: `准备同步${datasets.map(datasetLabel).join("、")}`,
    doneSymbols: resume ? previous.doneSymbols : [],
    failedSymbols: resume ? previous.failedSymbols : [],
    auctionDate,
    auctionDoneSymbols:
      resume && previous.auctionDate === auctionDate ? previous.auctionDoneSymbols : [],
    auctionFailedSymbols:
      resume && previous.auctionDate === auctionDate ? previous.auctionFailedSymbols : [],
    datasets: orderedDatasets(datasets),
    tasks: ensureTasks(datasets, previous.tasks, resume),
  };
  await writeSyncState(state);
  await prepareStorage(settings);

  let stocks: StockListItem[] = [];
  if (datasets.includes("stocks")) {
    const synced = await syncStockList(settings, state);
    state = synced.state;
    stocks = synced.stocks;
    if (global.syncStop) {
      await pauseState(state);
      return;
    }
  } else {
    stocks = await loadLocalStocks(settings);
  }

  if (datasets.includes("auction") || datasets.includes("kline")) {
    if (stocks.length === 0) {
      throw new Error("本地还没有股票列表，请先勾选股票列表");
    }
  }

  if (datasets.includes("auction")) {
    state = await syncAuction(settings, state, stocks, auctionDate);
    if (global.syncStop || state.status === "paused") return;
  }

  if (!datasets.includes("kline")) {
    neededCache = null;
    auctionNeededCache = null;
    const failed = state.tasks.some((task) => task.status === "error");
    state = {
      ...state,
      status: failed ? "error" : "done",
      currentSymbol: null,
      finishedAt: nowIso(),
      updatedAt: nowIso(),
      message: state.message || (failed ? "同步完成，有失败项" : "同步完成"),
    };
    await writeSyncState(state);
    return;
  }

  const refreshedTarget = latestCompletedSessionDate();
  if (refreshedTarget !== targetSession) {
    targetSession = refreshedTarget;
    resume = false;
    state = {
      ...state,
      targetSession,
      doneSymbols: [],
      failedSymbols: [],
      stockDone: 0,
      stockFailed: 0,
    };
  }
  const latestSession = targetSession;
  const starts = await readKlineStarts();
  const pendingStarts: Record<string, string> = {};
  const statsMap = new Map<string, LocalKlineStats>();
  let cutoffs = new Set<string>();
  let coverageReady = settings.storage !== "mysql";
  let rebuild: Promise<void> | null = null;

  if (settings.storage === "mysql") {
    const ready = await mysqlCoverageReady(stocks.length);
    if (ready) {
      const cached = await mysqlReadCoverage();
      for (const stock of stocks) statsMap.set(stock.symbol, cached.get(stock.symbol) ?? emptyStats());
      cutoffs = cutoffDates(statsMap);
      coverageReady = true;
    } else {
      state = withTask(
        {
          ...state,
          stockTotal: stocks.length,
          message: "正在核对本地K线，同时开始同步",
          updatedAt: nowIso(),
        },
        "kline",
        (task) => startTask({ ...task, total: stocks.length }, "正在核对本地K线，同时开始同步"),
      );
      await writeSyncState(state);
      rebuild = mysqlRebuildCoverage().then((cached) => {
        statsMap.clear();
        for (const stock of stocks) statsMap.set(stock.symbol, cached.get(stock.symbol) ?? emptyStats());
        cutoffs = cutoffDates(statsMap);
        coverageReady = true;
      });
    }
  } else {
    const loaded = await loadAllStats(settings, stocks);
    for (const [symbol, stats] of loaded) statsMap.set(symbol, stats);
    cutoffs = cutoffDates(statsMap);
  }

  const activeSymbols = new Set(stocks.map((stock) => stock.symbol));
  const done = new Set<string>(
    (resume ? previous.doneSymbols : []).filter((symbol) => activeSymbols.has(symbol)),
  );
  const retainedFailed = (resume ? previous.failedSymbols : []).filter((symbol) =>
    activeSymbols.has(symbol),
  );
  state = {
    ...state,
    doneSymbols: [...done],
    failedSymbols: retainedFailed,
    stockDone: done.size,
    stockFailed: retainedFailed.length,
  };
  let skipCount = 0;
  let lastWrite = 0;
  const writeProgress = async (force = false) => {
    const now = Date.now();
    await writeSyncProgress(
      state.doneSymbols,
      state.failedSymbols,
      state.auctionDate,
      state.auctionDoneSymbols,
      state.auctionFailedSymbols,
    );
    if (!force && now - lastWrite < 400) return;
    lastWrite = now;
    await writeSyncPublic(state);
  };

  const klineMessage = coverageReady
    ? `开始同步到 ${latestSession}`
    : "正在核对本地K线，同时开始同步";
  state = withTask(
    {
      ...state,
      stockTotal: stocks.length,
      stockDone: done.size,
      doneSymbols: [...done],
      message: klineMessage,
      updatedAt: nowIso(),
    },
    "kline",
    (task) =>
      startTask(
        {
          ...task,
          total: stocks.length,
          done: done.size,
          failed: state.failedSymbols.length,
        },
        klineMessage,
      ),
  );
  await writeSyncState(state);

  const resolveStats = async (symbol: string): Promise<LocalKlineStats> => {
    if (coverageReady) return statsMap.get(symbol) ?? emptyStats();
    const stats = await localStats(settings, symbol);
    statsMap.set(symbol, stats);
    return stats;
  };

  const patchKline = (message: string) => {
    state = withTask(
      {
        ...state,
        stockDone: done.size,
        stockFailed: state.failedSymbols.length,
        doneSymbols: [...done],
        message,
        updatedAt: nowIso(),
      },
      "kline",
      (task) => ({
        ...task,
        total: stocks.length,
        done: done.size,
        failed: state.failedSymbols.length,
        message,
      }),
    );
  };

  for (const stock of stocks) {
    if (global.syncStop) {
      if (Object.keys(pendingStarts).length > 0) await writeKlineStarts(pendingStarts);
      await pauseState({
        ...state,
        doneSymbols: [...done],
      });
      return;
    }
    if (done.has(stock.symbol)) continue;

    let stats = await resolveStats(stock.symbol);
    if (!coverageReady && !canDecideWithoutCutoff(stats, starts[stock.symbol])) {
      state = {
        ...state,
        currentSymbol: stock.symbol,
        message: "正在核对本地K线，同时开始同步",
        updatedAt: nowIso(),
      };
      await writeProgress(true);
      if (rebuild) await rebuild;
      stats = statsMap.get(stock.symbol) ?? stats;
    }

    const full = needsFullHistory(stats, cutoffs, starts[stock.symbol]);
    if (!full && stats.maxDate && stats.maxDate >= latestSession) {
      done.add(stock.symbol);
      skipCount += 1;
      statsMap.set(stock.symbol, stats);
      patchKline(`已核对 ${done.size}/${stocks.length}，跳过 ${skipCount} 只`);
      state = { ...state, currentSymbol: stock.symbol };
      await writeProgress();
      continue;
    }

    const working = full
      ? `正在补全历史 ${stock.name} ${stock.symbol}`
      : `正在增量更新 ${stock.name} ${stock.symbol}`;
    patchKline(working);
    state = { ...state, currentSymbol: stock.symbol };
    await writeProgress(true);

    try {
      const result = await syncOneSymbol(
        settings,
        stock,
        stats,
        latestSession,
        cutoffs,
        starts[stock.symbol],
      );
      if (result.minDate) {
        pendingStarts[stock.symbol] = result.minDate;
        starts[stock.symbol] = result.minDate;
      }
      statsMap.set(stock.symbol, result.stats);
      done.add(stock.symbol);
      const failed = new Set(state.failedSymbols);
      failed.delete(stock.symbol);
      state = {
        ...state,
        failedSymbols: [...failed],
      };
      patchKline(working);
    } catch (error) {
      if (global.syncStop) {
        if (Object.keys(pendingStarts).length > 0) await writeKlineStarts(pendingStarts);
        await pauseState({
          ...state,
          doneSymbols: [...done],
        });
        return;
      }
      const failed = new Set(state.failedSymbols);
      failed.add(stock.symbol);
      state = {
        ...state,
        failedSymbols: [...failed],
      };
      patchKline(
        isRateLimited(error) ? "线上接口限流，正在放慢同步" : `同步失败 ${stock.symbol}`,
      );
    }
    if (Object.keys(pendingStarts).length >= 20) {
      await writeKlineStarts(pendingStarts);
      for (const key of Object.keys(pendingStarts)) delete pendingStarts[key];
    }
    await writeProgress(true);
  }

  if (rebuild && !coverageReady) await rebuild;
  if (Object.keys(pendingStarts).length > 0) await writeKlineStarts(pendingStarts);

  neededCache = null;
  auctionNeededCache = null;
  const failedParts: string[] = [];
  if (state.failedSymbols.length > 0) failedParts.push(`日K失败 ${state.failedSymbols.length} 只`);
  if (state.auctionFailedSymbols.length > 0) {
    failedParts.push(`集合竞价失败 ${state.auctionFailedSymbols.length} 只`);
  }
  const hasFailures = failedParts.length > 0;
  const doneMessage =
    failedParts.length > 0 ? `同步完成，${failedParts.join("，")}` : "同步完成";
  state = withTask(
    {
      ...state,
      status: hasFailures ? "error" : "done",
      currentSymbol: null,
      finishedAt: nowIso(),
      updatedAt: nowIso(),
      message: doneMessage,
    },
    "kline",
    (task) =>
      freezeTask(
        {
          ...task,
          total: stocks.length,
          done: done.size,
          failed: state.failedSymbols.length,
        },
        state.failedSymbols.length > 0 ? "error" : "done",
        doneMessage,
      ),
  );
  await writeSyncState(state);
}

export async function startSync(datasets?: unknown): Promise<SyncState> {
  if (global.syncRunner || global.syncStarting) return readPublicSyncState();
  global.syncStarting = true;
  global.syncStop = false;
  try {
    const settings = await readSettings();
    if (!hasStorage(settings)) {
      throw new Error("请先选择数据库或本地文件夹");
    }
    const gates = [...(global.syncDemandGates ?? [])];
    if (gates.length > 0) await Promise.all(gates.map((gate) => gate.done));
    const previous = await readSyncState();
    const selected =
      datasets === undefined
        ? normalizeSyncDatasets(previous.datasets)
        : requireSyncDatasets(datasets);
    neededCache = null;
    auctionNeededCache = null;
    global.syncRunner = runSync(selected)
      .catch(async (error) => {
        const state = await readSyncState();
        await writeSyncState(
          freezeRunningTasks(
            {
              ...state,
              status: "error",
              message: error instanceof Error ? error.message : "同步失败",
              updatedAt: nowIso(),
            },
            "error",
            error instanceof Error ? error.message : "同步失败",
          ),
        );
      })
      .finally(() => {
        global.syncRunner = undefined;
      });
    await sleep(50);
    return readPublicSyncState();
  } finally {
    global.syncStarting = false;
  }
}

export async function pauseSync(): Promise<SyncState> {
  global.syncStop = true;
  const state = await readSyncState();
  if (state.status === "running") {
    const paused = freezeRunningTasks(
      {
        ...state,
        status: "paused" as const,
        currentSymbol: null,
        message: "同步已暂停，下次会从中断处继续",
        updatedAt: nowIso(),
      },
      "paused",
      "同步已暂停，下次会从中断处继续",
    );
    await writeSyncState(paused);
    return publicSyncState(paused);
  }
  return publicSyncState(state);
}

function publicSyncState(state: SyncState): SyncState {
  return {
    ...state,
    storageKey: "",
    doneSymbols: [],
    failedSymbols: [],
    auctionDoneSymbols: [],
    auctionFailedSymbols: [],
  };
}

export async function syncSymbolOnDemand(
  symbol: string,
): Promise<{ updated: boolean; message: string }> {
  const unchanged = { updated: false, message: "" };
  if (global.syncRunner || global.syncStarting) return unchanged;
  let release!: () => void;
  const gate = {
    done: new Promise<void>((resolve) => {
      release = resolve;
    }),
    release: () => release(),
  };
  const gates = (global.syncDemandGates ??= new Set());
  gates.add(gate);
  try {
    const settings = await readSettings();
    if (!hasStorage(settings)) return unchanged;
    if (global.syncRunner) return unchanged;
    if (settings.storage === "mysql") {
      return await withMysqlConfig(settings.mysql, () =>
        syncSymbolOnDemandWithSettings(settings, symbol),
      );
    }
    return await syncSymbolOnDemandWithSettings(settings, symbol);
  } finally {
    gates.delete(gate);
    gate.release();
  }
}

async function syncSymbolOnDemandWithSettings(
  settings: AppSettings,
  symbol: string,
): Promise<{ updated: boolean; message: string }> {
  const unchanged = { updated: false, message: "" };
  const latestSession = latestCompletedSessionDate();
  const checkKey = `${storageIdentity(settings)}:${symbol}`;
  if (onDemandChecked.get(checkKey) === latestSession) return unchanged;
  const stats = await localStats(settings, symbol);
  if (stats.count > 0 && stats.maxDate && stats.maxDate >= latestSession) return unchanged;

  await prepareStorage(settings);
  const starts = await readKlineStarts();
  let cutoffs = new Set<string>();
  if (settings.storage === "mysql" && (await mysqlCoverageReady(1))) {
    cutoffs = cutoffDates(await mysqlReadCoverage());
  } else if (
    stats.minDate &&
    stats.minDate > DATASET_ORIGIN &&
    starts[symbol] !== stats.minDate
  ) {
    cutoffs = new Set([stats.minDate]);
  }

  const result = await syncOneSymbol(
    settings,
    {
      symbol,
      code: symbol.slice(2),
      name: symbol,
      market: symbol.startsWith("sh") ? "sh" : symbol.startsWith("bj") ? "bj" : "sz",
      close: null,
      pctChg: null,
      tradeDate: null,
    },
    stats,
    latestSession,
    cutoffs,
    starts[symbol],
    false,
  );
  if (result.mode === "skip") return unchanged;
  if (result.minDate) await writeKlineStarts({ [symbol]: result.minDate });
  neededCache = null;
  const through = result.maxDate ?? result.stats.maxDate ?? latestSession;
  const advanced =
    result.stats.count > stats.count ||
    (result.stats.maxDate ?? "") > (stats.maxDate ?? "");
  if (!advanced && through < latestSession) {
    onDemandChecked.set(checkKey, latestSession);
    return { updated: false, message: `暂无新数据，最新到 ${through}` };
  }
  return { updated: true, message: `已更新到 ${through}` };
}

export async function readPublicSyncState(): Promise<SyncState> {
  const disk = await readSyncState();
  const state = await readPublicSyncStateFile();
  if (disk.status === "running" && !global.syncRunner) {
    const interrupted = freezeRunningTasks(
      {
        ...disk,
        status: "paused" as const,
        message: "上次同步中断，可以继续",
        updatedAt: nowIso(),
      },
      "paused",
      "上次同步中断，可以继续",
    );
    await writeSyncState(interrupted);
    return publicSyncState(interrupted);
  }
  return {
    ...publicSyncState(state),
    tasks: state.tasks.length > 0 ? state.tasks : disk.tasks,
  };
}
