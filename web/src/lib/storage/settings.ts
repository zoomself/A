import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { writeTextAtomic } from "@/lib/storage/atomic-file";
import {
  DEFAULT_MYSQL,
  DEFAULT_SETTINGS,
  type AppSettings,
  type MysqlSettings,
  type StorageMode,
} from "@/lib/storage/types";

const DATA_DIR = path.join(process.cwd(), ".data");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

function asMode(value: unknown): StorageMode {
  return value === "mysql" || value === "folder" ? value : null;
}

function asMysql(value: unknown): MysqlSettings {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const port = Number(row.port);
  return {
    host: String(row.host ?? DEFAULT_MYSQL.host).trim() || DEFAULT_MYSQL.host,
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : DEFAULT_MYSQL.port,
    user: String(row.user ?? DEFAULT_MYSQL.user).trim() || DEFAULT_MYSQL.user,
    password: String(row.password ?? ""),
    database: String(row.database ?? DEFAULT_MYSQL.database).trim() || DEFAULT_MYSQL.database,
  };
}

export function normalizeSettings(value: unknown): AppSettings {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    storage: asMode(row.storage),
    mysql: asMysql(row.mysql),
    folderPath: String(row.folderPath ?? "").trim(),
  };
}

export async function readSettings(): Promise<AppSettings> {
  try {
    const text = await readFile(SETTINGS_FILE, "utf8");
    return normalizeSettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_SETTINGS, mysql: { ...DEFAULT_MYSQL } };
  }
}

export async function writeSettings(next: AppSettings): Promise<AppSettings> {
  const settings = normalizeSettings(next);
  await writeTextAtomic(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`);
  return settings;
}

export function dataDir(): string {
  return DATA_DIR;
}

export function publicSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    mysql: { ...settings.mysql, password: "" },
  };
}

export function sameMysqlTarget(left: MysqlSettings, right: MysqlSettings): boolean {
  return (
    left.host === right.host &&
    left.port === right.port &&
    left.user === right.user &&
    left.database === right.database
  );
}
