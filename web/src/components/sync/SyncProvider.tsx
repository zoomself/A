"use client";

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
import type { SyncState } from "@/lib/storage/types";

type SyncPayload = {
  state: SyncState;
  needed: boolean;
  afterClose: boolean;
  prompt?: boolean;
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

  const applyPayload = useCallback((payload: SyncPayload) => {
    setState(payload.state);
    setConfigured(Boolean(payload.settings.configured));
    if (payload.settings.destination) setDestination(payload.settings.destination);
    if (payload.datasets?.length) setCatalog(payload.datasets);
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

  const reveal = useCallback(() => {
    setDismissed(false);
    setManualOpen(true);
    setSelected(DEFAULT_SYNC_DATASETS);
    setError("");
  }, []);
  const value = useMemo(() => ({ state, refresh, reveal }), [refresh, reveal, state]);
  const percent =
    state && state.stockTotal > 0 ? Math.min(100, Math.round((state.stockDone / state.stockTotal) * 100)) : 0;
  const running = state?.status === "running";
  const paused = state?.status === "paused" || state?.status === "error";
  const visible = configured && !dismissed && (Boolean(running) || manualOpen);
  const choosing = !running;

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
        <aside className="fixed bottom-4 right-4 z-[90] w-[min(92vw,340px)] rounded-[var(--radius-card)] border border-hairline bg-canvas p-4 text-ink shadow-[var(--product-shadow)]">
          <div className="flex items-start justify-between gap-3">
            <div className="caption-strong">数据同步</div>
            <button
              type="button"
              className="btn-icon shrink-0"
              aria-label="关闭"
              onClick={() => {
                setDismissed(true);
                setManualOpen(false);
              }}
            >
              ×
            </button>
          </div>
          <p className="caption mt-2 text-ink">保存到 {destination || "本地存储"}</p>
          {choosing ? (
            <div className="mt-3 grid gap-3">
              {catalog.map((item) => (
                <label key={item.id} className="check-row">
                  <input
                    type="checkbox"
                    checked={selected.includes(item.id)}
                    onChange={() => toggleDataset(item.id)}
                  />
                  <span>
                    <span className="caption-strong block">{item.label}</span>
                    <span className="caption mt-1 block text-ink-muted-48">{item.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="caption mt-2 text-ink-muted-80">{state.message || "正在同步"}</p>
          )}
          {paused && state.message ? (
            <p className="caption mt-2 text-ink-muted-80">{state.message}</p>
          ) : null}
          {choosing && !paused ? (
            <p className="caption mt-2 text-ink-muted-80">
              默认只同步日K线。新上市的股票需要勾选股票列表，否则本地名单不会增加。
            </p>
          ) : null}
          {running ? (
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
