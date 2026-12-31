import "server-only";

import { mkdir } from "node:fs/promises";

import {
  FULL_KLINE_BARS,
  fetchRemoteKlines,
  fetchRemoteStocks,
  isRateLimited,
} from "@/lib/market/remote";
import { latestCompletedSessionDate } from "@/lib/market/session-date";
import {
  readFolderKlines,
  readFolderStocks,
  writeFolderKlines,
  writeFolderStocks,
} from "@/lib/storage/folder-store";
import {
  readKlineStarts,
  readSyncState,
  writeKlineStarts,
  writeSyncState,
} from "@/lib/storage/local-files";
import {
  initMysql,
  mysqlCloses,
  mysqlCoverageReady,
  mysqlHasStaleData,
  mysqlKlineStats,
  mysqlLatestDate,
  mysqlListStocks,
  mysqlReadCoverage,
  mysqlRebuildCoverage,
  upsertMysqlKlines,
  upsertMysqlStocks,
  type MysqlKlineStats,
} from "@/lib/storage/mysql-store";
import { readSettings } from "@/lib/storage/settings";
import { hasStorage, type AppSettings, type SyncState } from "@/lib/storage/types";
import {
  datasetLabel,
  normalizeSyncDatasets,
  requireSyncDatasets,
  type SyncDatasetId,
} from "@/lib/sync/datasets";
import type { KlineBar, StockListItem } from "@/types/market";

const FULL_DAYS = FULL_KLINE_BARS;
const INCREMENTAL_OVERLAP_BARS = 8;
const REQUEST_GAP_MS = 800;
const RATE_LIMIT_GAP_MS = 2500;
const DATASET_ORIGIN = "2003-06-30";
const CUTOFF_CLUSTER = 50;
const HOLE_RATIO = 0.68;

let neededInflight: Promise<boolean> | null = null;

type LocalKlineStats = MysqlKlineStats;

declare global {
  var syncRunner: Promise<void> | undefined;
  var syncStop: boolean | undefined;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function closesChanged(oldClose: number | undefined, newClose: number): boolean {
  if (oldClose == null) return false;
  return Math.abs(newClose - oldClose) > 0.011;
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

async function saveKlines(settings: AppSettings, symbol: string, bars: KlineBar[]) {
  if (settings.storage === "mysql") await upsertMysqlKlines(symbol, bars);
  if (settings.storage === "folder" && settings.folderPath) {
    await writeFolderKlines(settings.folderPath, symbol, bars);
  }
}

async function persistBars(settings: AppSettings, symbol: string, bars: KlineBar[]) {
  if (settings.storage === "mysql") {
    await saveKlines(settings, symbol, bars);
    return;
  }
  if (settings.storage === "folder" && settings.folderPath) {
    const existing = await readFolderKlines(settings.folderPath, symbol);
    const merged = new Map(existing.map((bar) => [bar.time, bar]));
    for (const bar of bars) merged.set(bar.time, bar);
    await saveKlines(
      settings,
      symbol,
      [...merged.values()].sort((left, right) => left.time.localeCompare(right.time)),
    );
  }
}

async function saveStocks(settings: AppSettings, stocks: StockListItem[]) {
  if (settings.storage === "mysql") await upsertMysqlStocks(stocks);
  if (settings.storage === "folder" && settings.folderPath) {
    await writeFolderStocks(settings.folderPath, stocks);
  }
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
        for (const stock of stocks) {
          const stats = statsMap.get(stock.symbol) ?? emptyStats();
          if (
            !stats.maxDate ||
            stats.maxDate < latestSession ||
            needsFullHistory(stats, cutoffs, starts[stock.symbol])
          ) {
            value = true;
            break;
          }
        }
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
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const bars = await fetchRemoteKlines(symbol, days);
      if (bars.length === 0) throw new Error("empty kline");
      return bars;
    } catch (error) {
      lastError = error;
      if (respectStop && global.syncStop) {
        throw error instanceof Error ? error : new Error("同步已暂停");
      }
      if (isRateLimited(error)) {
        await sleep(Math.min(30000, 10000 * attempt));
        continue;
      }
      if (attempt === 5) break;
      await sleep(800 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("kline request failed");
}

async function syncOneSymbol(
  settings: AppSettings,
  stock: StockListItem,
  stats: LocalKlineStats,
  latestSession: string,
  cutoffs: Set<string>,
  verifiedMin?: string,
  respectStop = true,
): Promise<{ mode: "skip" | "incremental" | "full"; minDate?: string }> {
  const full = needsFullHistory(stats, cutoffs, verifiedMin);
  if (!full && stats.maxDate && stats.maxDate >= latestSession) return { mode: "skip" };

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

  await persistBars(settings, stock.symbol, bars);

  const after = await localStats(settings, stock.symbol);
  const remoteLast = bars.at(-1)?.time ?? null;
  const remoteFirst = bars[0]?.time ?? null;
  const missedLatest = Boolean(remoteLast && (!after.maxDate || after.maxDate < remoteLast));
  const missedHistory = Boolean(
    replaceAll && remoteFirst && after.minDate && after.minDate > remoteFirst,
  );
  if (missedLatest || missedHistory || after.count === 0) {
    const repair = await fetchKlinesForSync(stock.symbol, FULL_DAYS, respectStop);
    await persistBars(settings, stock.symbol, repair);
    replaceAll = true;
  }

  if (replaceAll) {
    const verified = await localStats(settings, stock.symbol);
    return { mode: "full", minDate: verified.minDate ?? undefined };
  }

  return { mode: "incremental" };
}

async function pauseState(state: SyncState): Promise<void> {
  await writeSyncState({
    ...state,
    status: "paused",
    currentSymbol: null,
    message: "同步已暂停，下次会从中断处继续",
    updatedAt: new Date().toISOString(),
  });
}

async function syncStockList(settings: AppSettings, state: SyncState): Promise<{
  state: SyncState;
  stocks: StockListItem[];
}> {
  state = {
    ...state,
    message: "正在更新股票列表",
    updatedAt: new Date().toISOString(),
  };
  await writeSyncState(state);
  const stocks = await fetchRemoteStocks(true);
  if (stocks.length < 1000) throw new Error("股票列表数量过少，未写入本地");
  await saveStocks(settings, stocks);
  state = {
    ...state,
    stockTotal: stocks.length,
    stockDone: stocks.length,
    message: `股票列表已更新，共 ${stocks.length} 只`,
    updatedAt: new Date().toISOString(),
  };
  await writeSyncState(state);
  return { state, stocks };
}

async function runSync(datasets: SyncDatasetId[]) {
  const settings = await readSettings();
  if (!hasStorage(settings)) {
    throw new Error("请先选择数据库或本地文件夹");
  }
  await prepareStorage(settings);

  const previous = await readSyncState();
  const resume =
    previous.storage === settings.storage &&
    (previous.status === "paused" || previous.status === "error") &&
    sameDatasets(previous.datasets, datasets);
  let state: SyncState = {
    status: "running",
    storage: settings.storage,
    startedAt: resume && previous.startedAt ? previous.startedAt : new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    finishedAt: null,
    stockTotal: previous.stockTotal,
    stockDone: resume ? previous.stockDone : 0,
    stockFailed: resume ? previous.stockFailed : 0,
    currentSymbol: null,
    message: `准备同步${datasets.map(datasetLabel).join("、")}`,
    doneSymbols: resume ? previous.doneSymbols : [],
    failedSymbols: resume ? previous.failedSymbols : [],
    datasets,
  };
  await writeSyncState(state);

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

  if (!datasets.includes("kline")) {
    neededCache = null;
    state = {
      ...state,
      status: "done",
      currentSymbol: null,
      finishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      message: state.message || "同步完成",
    };
    await writeSyncState(state);
    return;
  }

  if (stocks.length === 0) {
    throw new Error("本地还没有股票列表，请先勾选股票列表");
  }

  const latestSession = latestCompletedSessionDate();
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
      state = {
        ...state,
        stockTotal: stocks.length,
        message: "正在核对本地K线，同时开始同步",
        updatedAt: new Date().toISOString(),
      };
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

  const done = new Set<string>(resume ? previous.doneSymbols : []);
  let skipCount = 0;
  let minGap = REQUEST_GAP_MS;
  let requestGap = REQUEST_GAP_MS;
  let lastWrite = 0;
  const writeProgress = async (force = false) => {
    const now = Date.now();
    if (!force && now - lastWrite < 400) return;
    lastWrite = now;
    await writeSyncState(state);
  };

  state = {
    ...state,
    stockTotal: stocks.length,
    stockDone: done.size,
    doneSymbols: [...done],
    message: coverageReady
      ? `开始同步到 ${latestSession}`
      : "正在核对本地K线，同时开始同步",
    updatedAt: new Date().toISOString(),
  };
  await writeSyncState(state);

  const resolveStats = async (symbol: string): Promise<LocalKlineStats> => {
    if (coverageReady) return statsMap.get(symbol) ?? emptyStats();
    const stats = await localStats(settings, symbol);
    statsMap.set(symbol, stats);
    return stats;
  };

  for (const stock of stocks) {
    if (global.syncStop) {
      if (Object.keys(pendingStarts).length > 0) await writeKlineStarts(pendingStarts);
      state = {
        ...state,
        status: "paused",
        currentSymbol: null,
        doneSymbols: [...done],
        message: "同步已暂停，下次会从中断处继续",
        updatedAt: new Date().toISOString(),
      };
      await writeSyncState(state);
      return;
    }
    if (done.has(stock.symbol)) continue;

    let stats = await resolveStats(stock.symbol);
    if (!coverageReady && !canDecideWithoutCutoff(stats, starts[stock.symbol])) {
      state = {
        ...state,
        currentSymbol: stock.symbol,
        message: "正在核对本地K线，同时开始同步",
        updatedAt: new Date().toISOString(),
      };
      await writeProgress(true);
      if (rebuild) await rebuild;
      stats = statsMap.get(stock.symbol) ?? stats;
    }

    const full = needsFullHistory(stats, cutoffs, starts[stock.symbol]);
    if (!full && stats.maxDate && stats.maxDate >= latestSession) {
      done.add(stock.symbol);
      skipCount += 1;
      state = {
        ...state,
        stockDone: done.size,
        doneSymbols: [...done],
        currentSymbol: stock.symbol,
        message: `已核对 ${done.size}/${stocks.length}，跳过 ${skipCount} 只`,
        updatedAt: new Date().toISOString(),
      };
      await writeProgress();
      continue;
    }

    state = {
      ...state,
      currentSymbol: stock.symbol,
      message: full
        ? `正在补全历史 ${stock.name} ${stock.symbol}`
        : `正在增量更新 ${stock.name} ${stock.symbol}`,
      updatedAt: new Date().toISOString(),
    };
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
      done.add(stock.symbol);
      const failed = new Set(state.failedSymbols);
      failed.delete(stock.symbol);
      requestGap = Math.max(minGap, Math.round(requestGap * 0.92));
      state = {
        ...state,
        stockDone: done.size,
        stockFailed: failed.size,
        doneSymbols: [...done],
        failedSymbols: [...failed],
        updatedAt: new Date().toISOString(),
      };
    } catch (error) {
      if (global.syncStop) {
        if (Object.keys(pendingStarts).length > 0) await writeKlineStarts(pendingStarts);
        state = {
          ...state,
          status: "paused",
          currentSymbol: null,
          doneSymbols: [...done],
          message: "同步已暂停，下次会从中断处继续",
          updatedAt: new Date().toISOString(),
        };
        await writeSyncState(state);
        return;
      }
      if (isRateLimited(error)) {
        minGap = RATE_LIMIT_GAP_MS;
        requestGap = RATE_LIMIT_GAP_MS;
      }
      const failed = new Set(state.failedSymbols);
      failed.add(stock.symbol);
      state = {
        ...state,
        stockFailed: failed.size,
        failedSymbols: [...failed],
        message: isRateLimited(error)
          ? "线上接口限流，正在放慢同步"
          : state.message,
        updatedAt: new Date().toISOString(),
      };
    }
    if (Object.keys(pendingStarts).length >= 20) {
      await writeKlineStarts(pendingStarts);
      for (const key of Object.keys(pendingStarts)) delete pendingStarts[key];
    }
    await writeProgress(true);
    await sleep(requestGap);
  }

  if (rebuild && !coverageReady) await rebuild;
  if (Object.keys(pendingStarts).length > 0) await writeKlineStarts(pendingStarts);

  neededCache = null;
  state = {
    ...state,
    status: "done",
    currentSymbol: null,
    finishedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    message: state.stockFailed > 0 ? `同步完成，失败 ${state.stockFailed} 只` : "同步完成",
  };
  await writeSyncState(state);
}

export async function startSync(datasets?: unknown): Promise<SyncState> {
  const settings = await readSettings();
  if (!hasStorage(settings)) {
    throw new Error("请先选择数据库或本地文件夹");
  }
  if (global.syncRunner) return readSyncState();
  const previous = await readSyncState();
  const selected =
    datasets === undefined
      ? normalizeSyncDatasets(previous.datasets)
      : requireSyncDatasets(datasets);
  neededCache = null;
  global.syncStop = false;
  global.syncRunner = runSync(selected)
    .catch(async (error) => {
      const state = await readSyncState();
      await writeSyncState({
        ...state,
        status: "error",
        message: error instanceof Error ? error.message : "同步失败",
        updatedAt: new Date().toISOString(),
      });
    })
    .finally(() => {
      global.syncRunner = undefined;
    });
  await sleep(50);
  return readSyncState();
}

export async function pauseSync(): Promise<SyncState> {
  global.syncStop = true;
  const state = await readSyncState();
  if (state.status === "running") {
    const paused = {
      ...state,
      status: "paused" as const,
      currentSymbol: null,
      message: "同步已暂停，下次会从中断处继续",
      updatedAt: new Date().toISOString(),
    };
    await writeSyncState(paused);
    return paused;
  }
  return state;
}

export async function syncSymbolOnDemand(
  symbol: string,
): Promise<{ updated: boolean; message: string }> {
  const unchanged = { updated: false, message: "" };
  const settings = await readSettings();
  if (!hasStorage(settings)) return unchanged;

  const latestSession = latestCompletedSessionDate();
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
  const fresh = await localStats(settings, symbol);
  const through = fresh.maxDate ?? latestSession;
  return { updated: true, message: `已更新到 ${through}` };
}

export async function readPublicSyncState(): Promise<SyncState> {
  const state = await readSyncState();
  if (state.status === "running" && !global.syncRunner) {
    const interrupted = {
      ...state,
      status: "paused" as const,
      message: "上次同步中断，可以继续",
    };
    await writeSyncState(interrupted);
    return interrupted;
  }
  return state;
}
