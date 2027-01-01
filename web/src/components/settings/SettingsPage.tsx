"use client";

import { useEffect, useState } from "react";

import { ThemeSettings } from "@/components/settings/ThemeSettings";
import { SiteChrome } from "@/components/site/SiteChrome";
import { useSyncState } from "@/components/sync/SyncProvider";
import {
  DEFAULT_SETTINGS,
  hasStorage,
  sameStorageConfig,
  storageDestination,
  storageModeLabel,
  type AppSettings,
  type StorageMode,
} from "@/lib/storage/types";

export function SettingsPage() {
  const sync = useSyncState();
  const [saved, setSaved] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [passwordDirty, setPasswordDirty] = useState(false);
  const unchanged = loaded && !passwordDirty && sameStorageConfig(settings, saved);
  const canSync = unchanged && hasStorage(saved);

  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then((response) => response.json())
      .then((payload: AppSettings) => {
        setSaved(payload);
        setSettings(payload);
        setPasswordDirty(false);
        setLoaded(true);
      })
      .catch(() => setMessage("设置读取失败"));
  }, []);

  async function save(next: AppSettings) {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...next,
          keepPassword: !passwordDirty && next.storage === "mysql",
        }),
      });
      const payload = (await response.json()) as AppSettings & { error?: string };
      if (!response.ok) throw new Error(payload.error || "保存失败");
      setSaved(payload);
      setSettings(payload);
      setPasswordDirty(false);
      setMessage("设置已保存");
      await sync?.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function pickFolder() {
    setMessage("");
    const response = await fetch("/api/storage/pick-folder", { method: "POST" });
    const payload = (await response.json()) as { folderPath?: string; cancelled?: boolean; error?: string };
    if (payload.cancelled) return;
    if (!response.ok || !payload.folderPath) {
      setMessage(payload.error || "没有选到文件夹");
      return;
    }
    setSettings((current) => ({ ...current, storage: "folder", folderPath: payload.folderPath ?? "" }));
  }

  function openSync() {
    setMessage("请在右下角选择要同步的数据，可勾选股票列表、日K线和集合竞价");
    sync?.reveal();
  }

  function setStorage(storage: StorageMode) {
    setSettings((current) => ({ ...current, storage }));
    setMessage("");
  }

  return (
    <SiteChrome category="设置" ctaHref="/" ctaLabel="返回首页">
      <div className="bg-canvas-parchment px-5 py-12">
        <div className="mx-auto flex max-w-[980px] flex-col gap-6">
          <div>
            <h1 className="display-lg">设置</h1>
            <p className="caption mt-3 text-ink-muted-48">
              本地没有存储设置，或已经配置但还没有数据时，行情走线上。选好存储后，可在这里手动同步；平时点开哪只股票，就会自动更新那一只。
            </p>
          </div>

          <ThemeSettings />

          <section className="theme-card border border-hairline bg-canvas p-6">
            <h2 className="text-[21px] font-semibold tracking-[-0.374px]">存储</h2>
            <p className="caption mt-3 text-ink">
              当前存储：{loaded ? storageModeLabel(saved.storage) : "读取中"}
            </p>
            <p className="caption mt-1 text-ink-muted-48">
              {loaded ? storageDestination(saved) : "正在读取已保存的存储方式"}
            </p>
            {loaded && !unchanged && settings.storage ? (
              <p className="caption mt-2 text-ink-muted-80">
                已切换到{storageModeLabel(settings.storage)}，保存后才会生效。
              </p>
            ) : null}
            <div className="mt-4 grid gap-2 md:grid-cols-2">
              {(
                [
                  ["mysql", "MySQL"],
                  ["folder", "本地文件夹"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setStorage(mode)}
                  className={`h-[var(--control-height)] rounded-[var(--radius-btn)] px-3 caption ${
                    settings.storage === mode ? "bg-primary text-on-primary" : "border border-hairline"
                  }`}
                >
                  {label}
                  {loaded && saved.storage === mode ? " · 当前" : ""}
                </button>
              ))}
            </div>

            {settings.storage === "mysql" ? (
              <div className="mt-5 grid gap-3 md:grid-cols-2">
                <label className="caption text-ink-muted-48">
                  主机
                  <input
                    className="search-pill mt-1"
                    value={settings.mysql.host}
                    onChange={(event) =>
                      setSettings((current) => ({
                        ...current,
                        mysql: { ...current.mysql, host: event.target.value },
                      }))
                    }
                  />
                </label>
                <label className="caption text-ink-muted-48">
                  端口
                  <input
                    className="search-pill mt-1"
                    value={settings.mysql.port}
                    onChange={(event) =>
                      setSettings((current) => ({
                        ...current,
                        mysql: { ...current.mysql, port: Number(event.target.value) || 3306 },
                      }))
                    }
                  />
                </label>
                <label className="caption text-ink-muted-48">
                  用户
                  <input
                    className="search-pill mt-1"
                    value={settings.mysql.user}
                    onChange={(event) =>
                      setSettings((current) => ({
                        ...current,
                        mysql: { ...current.mysql, user: event.target.value },
                      }))
                    }
                  />
                </label>
                <label className="caption text-ink-muted-48">
                  密码
                  <input
                    type="password"
                    className="search-pill mt-1"
                    placeholder="未修改连接信息时可留空沿用"
                    value={settings.mysql.password}
                    onChange={(event) => {
                      setPasswordDirty(true);
                      setSettings((current) => ({
                        ...current,
                        mysql: { ...current.mysql, password: event.target.value },
                      }));
                    }}
                  />
                  <button
                    type="button"
                    className="mt-1 text-left text-[12px] text-primary"
                    onClick={() => {
                      setPasswordDirty(true);
                      setSettings((current) => ({
                        ...current,
                        mysql: { ...current.mysql, password: "" },
                      }));
                    }}
                  >
                    使用空密码并清除已保存密码
                  </button>
                </label>
                <label className="caption text-ink-muted-48 md:col-span-2">
                  数据库名
                  <input
                    className="search-pill mt-1"
                    value={settings.mysql.database}
                    onChange={(event) =>
                      setSettings((current) => ({
                        ...current,
                        mysql: { ...current.mysql, database: event.target.value },
                      }))
                    }
                  />
                </label>
              </div>
            ) : null}

            {settings.storage === "folder" ? (
              <div className="mt-5 flex flex-col gap-3">
                <label className="caption text-ink-muted-48">
                  文件夹路径
                  <input
                    className="search-pill mt-1"
                    value={settings.folderPath}
                    onChange={(event) =>
                      setSettings((current) => ({ ...current, folderPath: event.target.value }))
                    }
                    placeholder="例如 D:\\AShareData"
                  />
                </label>
                <button type="button" className="btn-pearl self-start" onClick={() => void pickFolder()}>
                  选择文件夹
                </button>
                <p className="caption text-ink-muted-48">数据会按 JSON 保存，包含股票列表、日K和集合竞价。</p>
              </div>
            ) : null}

            {loaded && (!unchanged || canSync) ? (
              <div className="mt-6 flex flex-wrap gap-3">
                {!unchanged ? (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={saving || !settings.storage}
                    onClick={() => void save(settings)}
                  >
                    保存设置
                  </button>
                ) : null}
                {canSync ? (
                  <button type="button" className="btn-primary" onClick={openSync}>
                    同步数据
                  </button>
                ) : null}
              </div>
            ) : null}
            {message ? <p className="caption mt-3 text-ink-muted-80">{message}</p> : null}
          </section>
        </div>
      </div>
    </SiteChrome>
  );
}
