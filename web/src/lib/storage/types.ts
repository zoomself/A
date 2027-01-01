import type { SyncDatasetId } from "@/lib/sync/datasets";

export type { SyncDatasetId };

export type StorageMode = "mysql" | "folder" | null;

export type MysqlSettings = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
};

export type AppSettings = {
  storage: StorageMode;
  mysql: MysqlSettings;
  folderPath: string;
};

export const DEFAULT_MYSQL: MysqlSettings = {
  host: "127.0.0.1",
  port: 3306,
  user: "root",
  password: "",
  database: "a_share",
};

export const DEFAULT_SETTINGS: AppSettings = {
  storage: null,
  mysql: DEFAULT_MYSQL,
  folderPath: "",
};

export function hasStorage(settings: Pick<AppSettings, "storage">): boolean {
  return settings.storage === "mysql" || settings.storage === "folder";
}

export function storageModeLabel(mode: StorageMode): string {
  if (mode === "mysql") return "MySQL";
  if (mode === "folder") return "本地文件夹";
  return "未设置";
}

export function storageDestination(settings: AppSettings): string {
  if (settings.storage === "mysql") {
    return `MySQL · ${settings.mysql.host}:${settings.mysql.port} / ${settings.mysql.database}`;
  }
  if (settings.storage === "folder") {
    return settings.folderPath ? `本地文件夹 · ${settings.folderPath}` : "本地文件夹";
  }
  return "未配置本地存储，行情走线上";
}

export function sameStorageConfig(left: AppSettings, right: AppSettings): boolean {
  if (left.storage !== right.storage) return false;
  if (left.storage === "mysql") {
    return (
      left.mysql.host === right.mysql.host &&
      left.mysql.port === right.mysql.port &&
      left.mysql.user === right.mysql.user &&
      left.mysql.database === right.mysql.database &&
      (left.mysql.password === "" || left.mysql.password === right.mysql.password)
    );
  }
  if (left.storage === "folder") return left.folderPath === right.folderPath;
  return true;
}

export type SyncStatus = "idle" | "running" | "paused" | "done" | "error";

export type SyncTaskStatus = "pending" | "running" | "paused" | "done" | "error";

export type SyncTaskProgress = {
  id: SyncDatasetId;
  label: string;
  status: SyncTaskStatus;
  total: number;
  done: number;
  failed: number;
  startedAt: string | null;
  finishedAt: string | null;
  elapsedMs: number;
  message: string;
};

export type SyncState = {
  status: SyncStatus;
  storage: StorageMode;
  storageKey: string;
  targetSession: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  finishedAt: string | null;
  stockTotal: number;
  stockDone: number;
  stockFailed: number;
  currentSymbol: string | null;
  message: string;
  doneSymbols: string[];
  failedSymbols: string[];
  auctionDate: string | null;
  auctionDoneSymbols: string[];
  auctionFailedSymbols: string[];
  datasets: SyncDatasetId[];
  tasks: SyncTaskProgress[];
};
