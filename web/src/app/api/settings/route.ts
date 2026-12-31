import { normalizeSettings, publicSettings, readSettings, writeSettings } from "@/lib/storage/settings";
import { pingMysql } from "@/lib/db";
import { mkdir } from "node:fs/promises";

export async function GET() {
  return Response.json(publicSettings(await readSettings()), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const incoming = normalizeSettings(body);
  if (incoming.storage !== "mysql" && incoming.storage !== "folder") {
    return Response.json({ error: "请选择 MySQL 或本地文件夹" }, { status: 400 });
  }
  if (incoming.storage === "folder" && !incoming.folderPath) {
    return Response.json({ error: "请选择保存文件夹" }, { status: 400 });
  }
  const settings = await writeSettings(incoming);
  try {
    if (settings.storage === "mysql") await pingMysql(settings.mysql);
    if (settings.storage === "folder") {
      if (!settings.folderPath) {
        return Response.json({ error: "请选择保存文件夹" }, { status: 400 });
      }
      await mkdir(settings.folderPath, { recursive: true });
    }
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "存储配置不可用" },
      { status: 400 },
    );
  }
  return Response.json(publicSettings(settings), {
    headers: { "Cache-Control": "no-store" },
  });
}
