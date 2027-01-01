import {
  normalizeSettings,
  publicSettings,
  readSettings,
  sameMysqlTarget,
  writeSettings,
} from "@/lib/storage/settings";
import { initMysql } from "@/lib/storage/mysql-store";
import { guardApiRequest } from "@/lib/http/guard";
import { mkdir } from "node:fs/promises";

export async function GET(request: Request) {
  const denied = guardApiRequest(request);
  if (denied) return denied;
  return Response.json(publicSettings(await readSettings()), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const denied = guardApiRequest(request, { json: true });
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const incoming = normalizeSettings(body);
  const previous = await readSettings();
  if (incoming.storage !== "mysql" && incoming.storage !== "folder") {
    return Response.json({ error: "请选择 MySQL 或本地文件夹" }, { status: 400 });
  }
  if (incoming.storage === "folder" && !incoming.folderPath) {
    return Response.json({ error: "请选择保存文件夹" }, { status: 400 });
  }
  const keepPassword =
    body && typeof body === "object" && (body as { keepPassword?: unknown }).keepPassword === true;
  if (incoming.storage === "mysql" && keepPassword) {
    if (!sameMysqlTarget(incoming.mysql, previous.mysql) && previous.mysql.password !== "") {
      return Response.json(
        { error: "MySQL 连接信息已变化，请重新输入密码；无密码请清空密码后保存" },
        { status: 400 },
      );
    }
    incoming.mysql.password = sameMysqlTarget(incoming.mysql, previous.mysql)
      ? previous.mysql.password
      : "";
  } else if (incoming.storage !== "mysql") {
    // Switching to folder storage must not erase the saved MySQL credentials.
    incoming.mysql.password = previous.mysql.password;
  }
  try {
    if (incoming.storage === "mysql") await initMysql(incoming.mysql);
    if (incoming.storage === "folder") await mkdir(incoming.folderPath, { recursive: true });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "存储配置不可用" },
      { status: 400 },
    );
  }
  const settings = await writeSettings(incoming);
  return Response.json(publicSettings(settings), {
    headers: { "Cache-Control": "no-store" },
  });
}
