"use client";

// Shared sync state lives in one provider so settings and the floating panel
// observe the same configured/running status.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  DEFAULT_SYNC_DATASETS,
  SYNC_DATASETS,
  type SyncDataset,
  type SyncDatasetId,
} from "@/lib/sync/datasets";
import type { SyncState, SyncTaskProgress } from "@/lib/storage/types";

type SyncPayload = {
  state: SyncState;
  needed: boolean;
  afterClose: boolean;
  prompt?: boolean;
  promptKey?: string | null;
  datasets?: SyncDataset[];
  defaultDatasets?: SyncDatasetId[];
  settings: { storage: string | null; destination?: string; configured?: boolean };
};

type SyncContextValue = {
  state: SyncState | null;
  refresh: (autoStart?: boolean) => Promise<void>;
  reveal: () => void;
};

const SyncContext = createContext<SyncContextValue | null>(null);

function syncElapsedMs(state: SyncState | null, now: number): number {
  if (!state?.startedAt) return 0;
  const start = Date.parse(state.startedAt);
  if (!Number.isFinite(start)) return 0;
  const end =
    state.status === "running"
      ? now || Date.parse(state.updatedAt || "") || start
      : Date.parse(state.finishedAt || state.updatedAt || "") || now;
  return Math.max(0, end - start);
}

function taskElapsedMs(task: SyncTaskProgress, now: number): number {
  const extra =
    task.status === "running" && task.startedAt
      ? Math.max(0, (now || Date.parse(task.startedAt)) - Date.parse(task.startedAt))
      : 0;
  return Math.max(0, task.elapsedMs + extra);
}

function formatElapsed(ms: number): string {
  if (ms <= 0) return "";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}小时${String(minutes).padStart(2, "0")}分${String(seconds).padStart(2, "0")}秒`;
  }
  if (minutes > 0) return `${minutes}分${String(seconds).padStart(2, "0")}秒`;
  return `${seconds}秒`;
}

function taskPercent(task: SyncTaskProgress): number {
  if (task.total <= 0) return task.status === "done" ? 100 : 0;
  return Math.min(100, Math.round((task.done / task.total) * 100));
}

export function useSyncState() {
  return useContext(SyncContext);
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SyncState | null>(null);
  const [configured, setConfigured] = useState(false);
  const [destination, setDestination] = useState("");
  const [dismissed, setDismissed] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [catalog, setCatalog] = useState<SyncDataset[]>(SYNC_DATASETS);
  const [selected, setSelected] = useState<SyncDatasetId[]>(DEFAULT_SYNC_DATASETS);
  const [error, setError] = useState("");
  const lastStatus = useRef<SyncState["status"] | null>(null);
  const promptedKey = useRef<string | null>(null);
  const [promptKey, setPromptKey] = useState<string | null>(null);
  const [now, setNow] = useState(0);

  const applyPayload = useCallback((payload: SyncPayload) => {
    setState(payload.state);
    setConfigured(Boolean(payload.settings.configured));
    if (payload.settings.destination) setDestination(payload.settings.destination);
    if (payload.datasets?.length) setCatalog(payload.datasets);
    const key = payload.promptKey ?? null;
    setPromptKey(key);
    if (
      payload.prompt &&
      key &&
      payload.state.status !== "running" &&
      promptedKey.current !== key &&
      window.sessionStorage.getItem(`sync-prompt:${key}`) !== "1"
    ) {
      promptedKey.current = key;
      setDismissed(false);
      setManualOpen(true);
      setError("");
      if (
        (payload.state.status === "paused" || payload.state.status === "error") &&
        payload.state.datasets.length > 0
      ) {
        setSelected(payload.state.datasets);
      } else if (payload.defaultDatasets?.length) {
        setSelected(payload.defaultDatasets);
      }
    }
  }, []);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/sync", { cache: "no-store" });
    if (!response.ok) return;
    applyPayload((await response.json()) as SyncPayload);
  }, [applyPayload]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void fetch("/api/sync", { cache: "no-store" })
        .then((response) => response.json())
        .then((payload: SyncPayload) => applyPayload(payload))
        .catch(() => undefined);
    }, 1000);
    const start = window.setTimeout(() => {
      void refresh();
    }, 0);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(start);
    };
  }, [applyPayload, refresh]);

  useEffect(() => {
    if (state?.status === "done" && lastStatus.current === "running") {
      setSelected(DEFAULT_SYNC_DATASETS);
    }
    lastStatus.current = state?.status ?? null;
  }, [state?.status]);

  useEffect(() => {
    if (state?.status !== "running") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state?.status]);

  const reveal = useCallback(() => {
    setDismissed(false);
    setManualOpen(true);
    setSelected(
      (state?.status === "paused" || state?.status === "error") && state.datasets.length > 0
        ? state.datasets
        : DEFAULT_SYNC_DATASETS,
    );
    setError("");
  }, [state]);
  const value = useMemo(() => ({ state, refresh, reveal }), [refresh, reveal, state]);
  const percent =
    state && state.stockTotal > 0 ? Math.min(100, Math.round((state.stockDone / state.stockTotal) * 100)) : 0;
  const running = state?.status === "running";
  const paused = state?.status === "paused" || state?.status === "error";
  const visible = configured && !dismissed && (Boolean(running) || manualOpen);
  const choosing = !running;
  const elapsedLabel = formatElapsed(syncElapsedMs(state, now));
  const tasks = state?.tasks ?? [];
  const showTasks = (running || paused) && tasks.length > 0;

  function toggleDataset(id: SyncDatasetId) {
    setSelected((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
    setError("");
  }

  async function startFromFloat() {
    if (selected.length === 0) {
      setError("请至少选择一项数据");
      return;
    }
    setDismissed(false);
    setManualOpen(true);
    setError("");
    const response = await fetch("/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start", datasets: selected }),
    });
    const payload = (await response.json()) as { error?: string };
    if (!response.ok) setError(payload.error || "无法开始同步");
    await refresh();
  }

  return (
    <SyncContext.Provider value={value}>
      {children}
      {visible && state ? (
        <aside className="fixed bottom-4 right-4 z-[90] w-[min(92vw,360px)] rounded-[var(--radius-card)] border border-hairline bg-canvas p-4 text-ink shadow-[var(--product-shadow)]">
          <div className="flex items-start justify-between gap-3">
            <div className="caption-strong">数据同步</div>
            <button
              type="button"
              className="btn-icon shrink-0"
              aria-label="关闭"
              onClick={() => {
                setDismissed(true);
                setManualOpen(false);
                if (promptKey) {
                  window.sessionStorage.setItem(`sync-prompt:${promptKey}`, "1");
                }
              }}
            >
              ×
            </button>
          </div>
          <p className="caption mt-2 text-ink">保存到 {destination || "本地存储"}</p>
          {choosing ? (
            <div className="mt-3 grid gap-2">
              {catalog.map((item) => (
                <label key={item.id} className="check-row">
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={() => toggleDataset(item.id)}
                  />
                  <span className="caption-strong">{item.label}</span>
                </label>
              ))}
            </div>
          ) : (
            <p className="caption mt-2 text-ink-muted-80">{state.message || "正在同步"}</p>
          )}
          {paused && state.message ? (
            <p className="caption mt-2 text-ink-muted-80">{state.message}</p>
          ) : null}
          {elapsedLabel && (running || paused || state.status === "done") ? (
            <p className="caption mt-2 text-ink-muted-48">合计已用时 {elapsedLabel}</p>
          ) : null}
          {showTasks ? (
            <div className="mt-3 grid gap-3">
              {tasks.map((task) => {
                const percentValue = taskPercent(task);
                const elapsed = formatElapsed(taskElapsedMs(task, now));
                return (
                  <div key={task.id} className="border-t border-hairline pt-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="caption-strong">{task.label}</span>
                      <span className="caption text-ink-muted-48">
                        {elapsed || (task.status === "pending" ? "等待中" : "")}
                      </span>
                    </div>
                    <p className="caption mt-1 text-ink-muted-80">{task.message || task.label}</p>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-canvas-parchment">
                      <div className="h-full bg-primary" style={{ width: `${percentValue}%` }} />
                    </div>
                    <p className="caption mt-2 text-ink-muted-48">
                      {task.done}/{task.total || "--"} · {percentValue}%
                      {task.failed > 0 ? ` · 失败 ${task.failed}` : ""}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : null}
          {running && !showTasks ? (
            <>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-canvas-parchment">
                <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
              </div>
              <p className="caption mt-2 text-ink-muted-48">
                {state.stockDone}/{state.stockTotal || "--"} · {percent}%
                {state.stockFailed > 0 ? ` · 失败 ${state.stockFailed}` : ""}
              </p>
            </>
          ) : null}
          {error ? <p className="caption mt-2 text-ink-muted-80">{error}</p> : null}
          {running ? (
            <button
              type="button"
              className="btn-pearl mt-3"
              onClick={() => {
                void fetch("/api/sync", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "pause" }),
                }).then(() => refresh());
              }}
            >
              暂停
            </button>
          ) : (
            <button type="button" className="btn-primary mt-3" onClick={() => void startFromFloat()}>
              {paused ? "继续同步" : "开始同步"}
            </button>
          )}
        </aside>
      ) : null}
    </SyncContext.Provider>
  );
}
