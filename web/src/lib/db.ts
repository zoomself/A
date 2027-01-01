import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import mysql, {
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";

import { readSettings } from "@/lib/storage/settings";
import type { MysqlSettings } from "@/lib/storage/types";

declare global {
  var mysqlPools: Map<string, Pool> | undefined;
}

const mysqlConfigContext = new AsyncLocalStorage<MysqlSettings>();

function required(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

function envMysql(): MysqlSettings {
  return {
    host: required("MYSQL_HOST", "127.0.0.1"),
    port: Number(required("MYSQL_PORT", "3306")),
    user: required("MYSQL_USER", "root"),
    password: required("MYSQL_PASSWORD"),
    database: required("MYSQL_DATABASE", "a_share"),
  };
}

function poolKey(config: MysqlSettings): string {
  return JSON.stringify([
    config.host,
    config.port,
    config.user,
    config.database,
    config.password,
  ]);
}

export function withMysqlConfig<T>(
  config: MysqlSettings,
  work: () => Promise<T> | T,
): Promise<T> {
  return Promise.resolve(mysqlConfigContext.run(config, work));
}

export async function resolveMysqlConfig(): Promise<MysqlSettings> {
  const pinned = mysqlConfigContext.getStore();
  if (pinned) return pinned;
  const settings = await readSettings();
  if (settings.storage === "mysql") return settings.mysql;
  return envMysql();
}

export async function getPool(): Promise<Pool> {
  const config = await resolveMysqlConfig();
  const key = poolKey(config);
  const pools = (global.mysqlPools ??= new Map<string, Pool>());
  let pool = pools.get(key);
  if (!pool) {
    pool = mysql.createPool({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      waitForConnections: true,
      connectionLimit: 8,
      charset: "utf8mb4",
      dateStrings: true,
    });
    pools.set(key, pool);
  }
  return pool;
}

export async function queryRows<T extends RowDataPacket>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const pool = await getPool();
  const [rows] = await pool.query<T[]>(sql, params);
  return rows;
}

export async function executeSql(sql: string, params: unknown[] = []): Promise<void> {
  const pool = await getPool();
  await pool.query(sql, params);
}

export async function executeResult(sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
  const pool = await getPool();
  const [result] = await pool.query<ResultSetHeader>(sql, params);
  return result;
}

export async function queryConn<T extends RowDataPacket>(
  conn: PoolConnection,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const [rows] = await conn.query<T[]>(sql, params);
  return rows;
}

export async function executeConn(
  conn: PoolConnection,
  sql: string,
  params: unknown[] = [],
): Promise<void> {
  await conn.query(sql, params);
}

export async function withMysqlTransaction<T>(
  work: (conn: PoolConnection) => Promise<T>,
): Promise<T> {
  const pool = await getPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function pingMysql(config: MysqlSettings): Promise<void> {
  const conn = await mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    charset: "utf8mb4",
  });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${config.database.replace(/`/g, "")}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await conn.end();
  }
}
